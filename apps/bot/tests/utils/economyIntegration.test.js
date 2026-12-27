// Tests de concurrence sur un vrai MongoDB (base jetable, supprimée à la fin) :
//   MONGO_TEST_URI=mongodb://127.0.0.1:27017/sparcky_test npm test
const test = require("node:test");
const assert = require("node:assert/strict");

const uri = process.env.MONGO_TEST_URI;
const G = "g1";

test("économie, trivia et warns sous actions simultanées", { skip: !uri && "MONGO_TEST_URI non défini" }, async (t) => {
  const { mongoose } = require("@sparcky/database");
  const User = require("../../src/models/User");
  const Warn = require("../../src/models/Warn");
  const Shop = require("../../src/models/Shop");
  const Lottery = require("../../src/models/Lottery");
  const GuildConfiguration = require("../../src/models/GuildConfiguration");

  await mongoose.connect(uri);
  assert.match(mongoose.connection.name, /test/, "la base de test doit contenir « test » dans son nom");
  await mongoose.connection.dropDatabase();
  const realRandom = Math.random;
  t.after(async () => {
    Math.random = realRandom;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const cmd = (path) => require(`../../src/commands/${path}`);
  const player = (id) => ({ id, username: id, user: { id, username: id }, displayAvatarURL: () => "https://example.com/a.png", toString: () => `<@${id}>` });
  const interaction = (userId, options = {}, extra = {}) => {
    const get = (name) => options[name] ?? null;
    const replies = [];
    const reply = async (r) => { replies.push(r); };
    return {
      id: "i1", replies, reply, deferReply: async () => {}, editReply: reply, followUp: reply,
      inGuild: () => true, t: async (key) => key,
      guild: { id: G, name: "g", roles: { cache: new Map() }, channels: { cache: new Map() } },
      user: player(userId), member: { id: userId, roles: { cache: [] } },
      client: { user: { id: "bot" } },
      options: {
        getUser: get, getInteger: get, getString: get, getMentionable: get, getSubcommand: () => options.sub,
        get: (n) => (options[n] === undefined ? null : { value: options[n] }),
      },
      ...extra,
    };
  };
  const times = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  const setBalances = async (balances) => {
    await User.deleteMany({});
    await User.create(Object.entries(balances).map(([userId, balance]) => ({ userId, guildId: G, balance })));
  };
  const balance = async (userId) => (await User.findOne({ userId, guildId: G }))?.balance ?? 0;
  const total = async () => (await User.find({ guildId: G })).reduce((sum, u) => sum + u.balance, 0);

  await t.test("/pay ne crée ni ne perd d'argent", async () => {
    await setBalances({ a: 100, b: 0 });
    await times(10, () => cmd("economy/pay").execute(interaction("a", { utilisateur: player("b"), montant: 30 })));
    assert.deepEqual([await balance("a"), await balance("b")], [10, 90]);
  });

  await t.test("/daily et /work ne paient qu'une fois, même pour un nouveau membre", async () => {
    await User.deleteMany({});
    await times(8, () => cmd("economy/daily").execute(interaction("neuf")));
    assert.equal(await total(), 500);
    assert.equal(await User.countDocuments({ userId: "neuf" }), 1);

    await User.deleteMany({});
    await times(8, () => cmd("economy/work").execute(interaction("neuf")));
    const earned = await total();
    assert.ok(earned >= 50 && earned <= 250, `gagné ${earned}`);
  });

  await t.test("/daily est de nouveau disponible le lendemain, pas avant", async () => {
    const midnight = new Date().setHours(0, 0, 0, 0);
    await setBalances({ a: 0 });
    await User.updateOne({ userId: "a" }, { lastDaily: new Date(midnight - 1000) });
    await cmd("economy/daily").execute(interaction("a"));
    await cmd("economy/daily").execute(interaction("a"));
    assert.equal(await balance("a"), 500);
  });

  await t.test("/coinflip : un seul lancer par délai", async () => {
    await setBalances({ a: 1000 });
    Math.random = () => 0.3; // pile, gagné
    await times(8, () => cmd("economy/coinflip").execute(interaction("a", { mise: 100, choix: "pile" })));
    Math.random = realRandom;
    assert.equal(await balance("a"), 1100);
  });

  await t.test("/chifumi contre un membre conserve le total", async () => {
    const play = async (choix, response) => {
      const channel = {
        awaitMessages: async () => {
          if (!response) throw new Error("time");
          return { first: () => ({ content: response }) };
        },
      };
      await setBalances({ a: 100, b: 100 });
      await cmd("fun/chifumi").execute(interaction("a", { choix, opponent: player("b"), mise: 40 }, { channel }));
      return [await balance("a"), await balance("b")];
    };
    assert.deepEqual(await play("pierre", "pierre"), [100, 100], "égalité");
    assert.deepEqual(await play("pierre", "ciseaux"), [140, 60], "victoire");
    assert.deepEqual(await play("pierre", "feuille"), [60, 140], "défaite");
    assert.deepEqual(await play("pierre", "bonjour"), [100, 100], "réponse invalide");
    assert.deepEqual(await play("pierre", null), [100, 100], "sans réponse");
  });

  await t.test("/duel : un joueur ne mise pas deux fois le même argent", async () => {
    const duel = async (challenger, opponent) => {
      const handlers = {};
      const i = interaction(challenger, { adversaire: player(opponent), mise: 100, jeu: "dice" });
      const base = i.reply;
      i.reply = async (r) => {
        await base(r);
        return { createMessageComponentCollector: () => ({ on: (e, fn) => { handlers[e] = fn; }, stop: () => {} }) };
      };
      await cmd("economy/duel").execute(i);
      return () => handlers.end(null, "accepted");
    };
    await setBalances({ a: 100, b: 100, c: 100 });
    const first = await duel("a", "b");
    await cmd("economy/pay").execute(interaction("a", { utilisateur: player("c"), montant: 100 }));
    await first();
    assert.deepEqual([await balance("a"), await balance("b"), await balance("c")], [0, 100, 200]);

    await setBalances({ a: 100, b: 100 });
    await (await duel("a", "b"))();
    assert.equal(await total(), 190); // taxe de 5 %
  });

  await t.test("/shop buy respecte stock et solde", async () => {
    const item = { guildId: G, name: "Épée", description: "d", price: 60, type: "item" };
    await setBalances({ a: 100, b: 100, c: 100 });
    await Shop.create({ ...item, itemId: "1", stock: 2 });
    await Promise.all(["a", "b", "c"].map((u) => cmd("shop/shop").execute(interaction(u, { sub: "buy", item: "Épée" }))));
    assert.equal(await total(), 180);
    assert.equal((await Shop.findOne({ itemId: "1" })).stock, 0);

    await setBalances({ a: 100 });
    await Shop.updateOne({ itemId: "1" }, { stock: 5 });
    await times(5, () => cmd("shop/shop").execute(interaction("a", { sub: "buy", item: "Épée" })));
    const a = await User.findOne({ userId: "a" });
    assert.deepEqual([a.balance, [...a.items]], [40, ["Épée"]]);
    assert.equal((await Shop.findOne({ itemId: "1" })).stock, 4);
  });

  await t.test("un achat Minecraft échoué est entièrement remboursé", async () => {
    await setBalances({ a: 100 });
    await User.updateOne({ userId: "a" }, { minecraftUsername: "Notch" });
    // Port 1 : connexion refusée immédiatement
    await GuildConfiguration.create({ guildId: G, minecraft: { ip: "127.0.0.1", rconPort: 1, rconEnabled: true, rconPassword: "x" } });
    await Shop.create({ guildId: G, itemId: "2", name: "Diamant", description: "d", price: 60, type: "minecraft", stock: 1 });
    await cmd("shop/shop").execute(interaction("a", { sub: "buy", item: "Diamant" }));
    const a = await User.findOne({ userId: "a" });
    assert.deepEqual([a.balance, a.items.length], [100, 0]);
    assert.equal((await Shop.findOne({ itemId: "2" })).stock, 1);
    await GuildConfiguration.deleteMany({});
  });

  await t.test("loterie : tickets et jackpot exacts, un seul tirage payé", async () => {
    const { getActiveLottery, buyTickets, drawLottery } = require("../../src/utils/lotteryUtils");
    await setBalances({ a: 1000, b: 1000 });
    const lotto = await getActiveLottery(G);
    await times(10, (i) => buyTickets(i % 2 ? "a" : "b", G, 1));
    const after = await Lottery.findById(lotto._id);
    assert.equal(after.jackpot, 500);
    assert.deepEqual(after.tickets.map((x) => x.count), [5, 5]);

    const client = { guilds: { cache: new Map() } };
    const copies = await times(3, () => Lottery.findById(lotto._id));
    await Promise.all(copies.map((copy) => drawLottery(client, copy)));
    assert.equal(await total(), 2000);
    assert.equal(await Lottery.countDocuments({ isEnded: false }), 1);
  });

  await t.test("les quêtes ne sont payées qu'une fois", async () => {
    const { claimQuestRewards, incrementQuestProgress, getTodayString } = require("../../src/utils/questUtils");
    const quest = (type, completed) => ({ id: type, type, target: 5, progress: completed ? 5 : 0, completed, rewardCoins: 100, rewardXp: 0 });
    await setBalances({ a: 0 });
    await User.updateOne({ userId: "a" }, { dailyQuests: { date: getTodayString(), quests: [quest("work", true), quest("messages", false)], claimed: false } });
    await Promise.all([
      ...Array.from({ length: 5 }, () => claimQuestRewards("a", G)),
      ...Array.from({ length: 5 }, () => incrementQuestProgress("a", G, "messages", 1)),
    ]);
    await claimQuestRewards("a", G);
    assert.equal(await balance("a"), 100);
  });

  await t.test("giveaway : deux clôtures simultanées, un seul paiement", async () => {
    const Giveaway = require("../../src/models/Giveaway");
    const { finishGiveaway } = require("../../src/utils/giveawayUtils");
    await setBalances({ a: 0 });
    const g = await Giveaway.create({ guildId: G, channelId: "c", prize: "p", rewardType: "coins", rewardAmount: 100, endTime: new Date(), winnersCount: 1, participants: ["a"], hostedBy: "h" });
    const copies = await times(3, () => Giveaway.findById(g._id));
    await Promise.all(copies.map((copy) => finishGiveaway({ guilds: { cache: new Map() } }, copy)));
    assert.equal(await balance("a"), 100);
  });

  await t.test("trivia : une question n'est payée qu'une fois", async () => {
    const { postDailyTrivia, checkTriviaAnswer } = require("../../src/utils/qotdTrivia");
    await setBalances({});
    await GuildConfiguration.create({
      guildId: G,
      trivia: { channelId: "salon", rewardAmount: 25, mode: "custom", customQuestions: [{ id: "q", question: "Capitale ?", answers: ["paris"] }] },
    });
    const channel = { id: "salon", send: async () => ({ id: "m1" }) };
    const guild = { id: G, channels: { cache: new Map([["salon", channel]]) } };
    const client = { user: { displayAvatarURL: () => "https://example.com/a.png" }, guilds: { cache: new Map([[G, guild]]) } };
    const answer = (id, content = "paris") => checkTriviaAnswer({ guild, channel, content, author: player(id), react: async () => {} });

    assert.equal(await postDailyTrivia(client, G), true);
    assert.equal(await answer("a", "londres"), false);
    await times(5, (i) => answer(`u${i}`));
    await answer("a");
    assert.equal(await total(), 25);

    // Question publiée depuis le panel (écriture directe par l'API)
    await GuildConfiguration.collection.updateOne({ guildId: G }, {
      $set: { activeTrivia: { question: "Q", answers: ["paris"], reward: 25, channelId: "salon", messageId: "m2", startedAt: 1 } },
    });
    await times(5, (i) => answer(`u${i}`));
    await answer("a");
    assert.equal(await total(), 50);
  });

  await t.test("/warn : un avertissement, une sanction", async () => {
    await GuildConfiguration.deleteMany({});
    await GuildConfiguration.create({ guildId: G, autoSanction: true, autoSanctionRules: [{ warnCount: 1, action: "timeout", durationMinutes: 10 }] });
    let timeouts = 0;
    const i = interaction("modo", { membre: "cible", raison: "spam" });
    i.member.roles = { highest: { position: 5 } };
    i.guild.members = { me: { roles: { highest: { position: 9 } }, permissions: { has: () => true } } };
    i.guild.channels.fetch = async () => null;
    const target = { id: "cible", guild: i.guild, roles: { highest: { position: 1 } }, moderatable: true, timeout: async () => { timeouts++; }, send: async () => {} };
    i.guild.members.fetch = async () => target;
    await cmd("moderation/warn").execute(i);
    const docs = await Warn.find({ userId: "cible" });
    assert.deepEqual([docs.length, docs[0].warn, docs[0].history.map((h) => h.reason), timeouts], [1, 1, ["spam"], 1]);

    const { addWarn } = require("../../src/utils/warnUtils");
    await times(5, () => addWarn(target, "encore"));
    assert.equal((await Warn.findOne({ userId: "cible" })).warn, 6);
  });
});
