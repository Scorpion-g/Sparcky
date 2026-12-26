const Lottery = require("../models/Lottery");
const User = require("../models/User");
const GuildConfiguration = require("../models/GuildConfiguration");
const { credit, debit } = require("./wallet");
const logger = require("./logger");
const { EmbedBuilder } = require("discord.js");

/**
 * Calcule la date du prochain dimanche à 20h00
 */
function getNextSunday20h() {
  const d = new Date();
  const day = d.getDay(); // 0 = dimanche
  const daysUntilSunday = (7 - day) % 7;
  const target = new Date(d);
  target.setDate(d.getDate() + (daysUntilSunday === 0 && d.getHours() >= 20 ? 7 : daysUntilSunday));
  target.setHours(20, 0, 0, 0);
  return target;
}

/**
 * Récupère ou initialise la loterie active pour une guilde
 */
async function getActiveLottery(guildId, defaultPrice = 50) {
  let lotto = await Lottery.findOne({ guildId, isEnded: false });
  if (!lotto) {
    const guildConfig = await GuildConfiguration.findOne({ guildId }).lean();
    const ticketPrice = guildConfig?.lottery?.ticketPrice || defaultPrice;
    const endTime = getNextSunday20h();

    lotto = new Lottery({
      guildId,
      ticketPrice,
      jackpot: 0,
      tickets: [],
      endTime,
      isEnded: false,
    });
    await lotto.save();
  }
  return lotto;
}

/** Ajoute des tickets et leur prix au jackpot, sauf si la loterie est déjà tirée. */
async function addTickets(_id, userId, count, cost) {
  const incrementExisting = () =>
    Lottery.findOneAndUpdate(
      { _id, isEnded: false, "tickets.userId": userId },
      { $inc: { "tickets.$.count": count, jackpot: cost } },
      { new: true },
    );

  return (
    (await incrementExisting()) ||
    (await Lottery.findOneAndUpdate(
      { _id, isEnded: false, "tickets.userId": { $ne: userId } },
      { $push: { tickets: { userId, count } }, $inc: { jackpot: cost } },
      { new: true },
    )) ||
    // Premier achat simultané du même membre : sa ligne existe désormais
    (await incrementExisting())
  );
}

/**
 * Achète un ou plusieurs tickets de loterie
 */
async function buyTickets(userId, guildId, count = 1) {
  const activeLotto = await getActiveLottery(guildId);
  const totalCost = count * activeLotto.ticketPrice;

  if (!(await debit(userId, guildId, totalCost))) {
    const user = await User.findOne({ userId, guildId });
    return {
      success: false,
      reason: "INSUFFICIENT_FUNDS",
      needed: totalCost,
      balance: user?.balance || 0,
    };
  }

  let lotto = null;
  try {
    lotto = await addTickets(activeLotto._id, userId, count, totalCost);
  } finally {
    // Tirage effectué entre-temps (ou erreur) : la mise est rendue
    if (!lotto) await credit(userId, guildId, totalCost);
  }
  if (!lotto) return { success: false, reason: "LOTTERY_ENDED" };

  const userTotalTickets = lotto.tickets.find((t) => t.userId === userId)?.count || count;
  const totalTickets = lotto.tickets.reduce((acc, t) => acc + t.count, 0);

  return {
    success: true,
    ticketsBought: count,
    userTotalTickets,
    totalTickets,
    cost: totalCost,
    jackpot: lotto.jackpot,
    endTime: lotto.endTime,
  };
}

/**
 * Effectue le tirage au sort d'une loterie
 */
async function drawLottery(client, lottoDoc) {
  try {
    let lotto = lottoDoc._id ? lottoDoc : await Lottery.findById(lottoDoc);
    if (!lotto || lotto.isEnded) return null;

    const guild = client.guilds.cache.get(lotto.guildId);
    let totalTickets = lotto.tickets.reduce((acc, t) => acc + t.count, 0);

    if (totalTickets === 0 || lotto.jackpot === 0) {
      // Aucun ticket vendu : on reporte le tirage de 3 jours
      lotto.endTime = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
      await lotto.save();
      logger.info(`[LOTTERY] Aucun participant pour ${lotto.guildId}, tirage reporté.`);
      return { success: false, reason: "NO_PARTICIPANTS" };
    }

    // Clôture d'abord, de façon atomique : un seul tirage peut verser le jackpot,
    // et les tickets achetés jusqu'à cet instant sont bien pris en compte.
    lotto = await Lottery.findOneAndUpdate(
      { _id: lotto._id, isEnded: false },
      { $set: { isEnded: true } },
      { new: true },
    );
    if (!lotto) return null;
    totalTickets = lotto.tickets.reduce((acc, t) => acc + t.count, 0);

    // Création de l'urne pondérée
    const pool = [];
    for (const t of lotto.tickets) {
      for (let i = 0; i < t.count; i++) {
        pool.push(t.userId);
      }
    }

    const randomIndex = Math.floor(Math.random() * pool.length);
    const winnerId = pool[randomIndex];
    const jackpotWon = lotto.jackpot;

    // Crédite le gagnant
    try {
      await credit(winnerId, lotto.guildId, jackpotWon);
    } catch (err) {
      await Lottery.updateOne({ _id: lotto._id }, { $set: { isEnded: false } });
      throw err;
    }

    // Enregistre le résultat
    lotto.winnerId = winnerId;
    lotto.history.push({
      winnerId,
      jackpot: jackpotWon,
      ticketCount: totalTickets,
      endedAt: new Date(),
    });
    await lotto.save();

    // Crée immédiatement la prochaine session de loterie
    const newEndTime = getNextSunday20h();
    const nextLotto = new Lottery({
      guildId: lotto.guildId,
      ticketPrice: lotto.ticketPrice,
      jackpot: 0,
      tickets: [],
      endTime: newEndTime,
      isEnded: false,
    });
    await nextLotto.save();

    // Annonce publique du vainqueur
    const guildConfig = await GuildConfiguration.findOne({ guildId: lotto.guildId }).lean();
    const announceChannelId = guildConfig?.lottery?.channelId || guildConfig?.announcementChannel;
    const channel = announceChannelId ? guild?.channels?.cache?.get(announceChannelId) : null;

    if (channel && channel.isTextBased()) {
      const winnerMember = await guild.members.fetch(winnerId).catch(() => null);
      const embed = new EmbedBuilder()
        .setColor(0xF59E0B)
        .setTitle("🎰 TIRAGE DE LA LOTERIE COMMUNAUTAIRE !")
        .setDescription(
          `Le tirage au sort vient d'avoir lieu parmi les **${totalTickets} tickets** en jeu !\n\n` +
          `👑 **Grand Vainqueur :** <@${winnerId}>\n` +
          `💰 **Jackpot Empoché :** **${jackpotWon.toLocaleString()} pièces** ! 🪙\n\n` +
          `🎉 Le pactole a été directement versé sur son solde !\n` +
          `Une nouvelle session est ouverte dès maintenant : tapez \`/loterie buy\` pour tenter votre chance au prochain tirage !`
        )
        .setThumbnail(winnerMember?.user?.displayAvatarURL() || null)
        .setTimestamp();

      await channel.send({ content: `🎉 Félicitations <@${winnerId}> !`, embeds: [embed] }).catch(() => {});
    }

    logger.info(`[LOTTERY] Vainqueur tiré pour ${lotto.guildId}: ${winnerId} remporte ${jackpotWon} coins (${totalTickets} tickets)`);
    return {
      success: true,
      winnerId,
      jackpot: jackpotWon,
      totalTickets,
    };
  } catch (err) {
    logger.error(`[LOTTERY] Erreur drawLottery: ${err.message}`);
    return null;
  }
}

/**
 * Vérifie toutes les loteries expirées et exécute les tirages
 */
async function checkActiveLotteries(client) {
  try {
    const now = new Date();
    const expired = await Lottery.find({
      isEnded: false,
      endTime: { $lte: now },
    });

    for (const lotto of expired) {
      await drawLottery(client, lotto);
    }
  } catch (err) {
    logger.error(`[LOTTERY] Erreur checkActiveLotteries: ${err.message}`);
  }
}

module.exports = {
  getNextSunday20h,
  getActiveLottery,
  buyTickets,
  drawLottery,
  checkActiveLotteries,
};
