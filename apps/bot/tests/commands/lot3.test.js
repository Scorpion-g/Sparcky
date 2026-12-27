const test = require("node:test");
const assert = require("node:assert/strict");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const TempVoiceChannel = require("../../src/models/TempVoiceChannel");
const User = require("../../src/models/User");
const duel = require("../../src/commands/economy/duel");
const countingGame = require("../../src/events/messageCreate/countingGame");
const { cleanupTempChannels, deleteIfEmptyTempChannel } = require("../../src/utils/tempVoice");

const useConfig = (t, config) => t.mock.method(GuildConfiguration, "findOne", () => ({ lean: async () => config }));

test("/duel respecte les réglages des jeux d'argent", async (t) => {
  t.mock.method(User, "findOne", async () => ({ balance: 0 }));
  const run = async (config, bet) => {
    useConfig(t, config);
    let content;
    await duel.execute({
      inGuild: () => true, guild: { id: "g" }, user: { id: "a" },
      options: { getUser: () => ({ id: "b", username: "b" }), getInteger: () => bet, getString: () => null },
      reply: async (r) => { content = r.content; },
    });
    return content;
  };
  assert.match(await run({ gamblingEnabled: false }, 10), /désactivés/);
  assert.match(await run({ gamblingMaxBet: 250 }, 251), /mise maximale/);
  assert.match(await run({}, 501), /mise maximale/);
  assert.match(await run({ gamblingMaxBet: 250 }, 250), /pas assez d'argent/);
});

test("/duel : une réponse impossible ne bloque pas les joueurs", async (t) => {
  useConfig(t, {});
  t.mock.method(User, "findOne", async () => ({ balance: 1000 }));
  const interaction = {
    id: "i", inGuild: () => true, guild: { id: "g" }, user: { id: "x", displayAvatarURL: () => "https://a.b/c.png" },
    options: { getUser: () => ({ id: "y", username: "y" }), getInteger: () => 10, getString: () => null },
    reply: async () => { throw new Error("expirée"); },
  };
  for (let i = 0; i < 2; i++) await assert.rejects(duel.execute(interaction), /expirée/);
});

test("compteur : un salon n'est pris en charge que s'il a été choisi", async (t) => {
  const run = async (counting) => {
    useConfig(t, { counting });
    let replied = false;
    await countingGame.execute({}, {
      guild: { id: "g" }, author: { id: "u" }, content: "bonjour", channel: { id: "c", name: "compteur" },
      reply: async () => { replied = true; throw new Error("stop"); },
    });
    return replied;
  };
  assert.equal(await run({ channelId: null }), false);
  assert.equal(await run({ channelId: "autre" }), false);
  assert.equal(await run({ channelId: "c", enabled: false }), false);
  assert.equal(await run({ channelId: "c" }), true);
});

test("vocaux temporaires : seuls les salons vides créés par le bot sont supprimés", async (t) => {
  t.mock.method(TempVoiceChannel, "exists", async ({ channelId }) => channelId.startsWith("temp"));
  const forgotten = [];
  t.mock.method(TempVoiceChannel, "deleteOne", async ({ channelId }) => forgotten.push(channelId));
  const deleted = [];
  const channel = (id, size) => ({ id, name: id, members: { size }, delete: async () => deleted.push(id) });
  await deleteIfEmptyTempChannel(channel("normal", 0));
  await deleteIfEmptyTempChannel(channel("temp-occupé", 1));
  await deleteIfEmptyTempChannel(channel("temp-vide", 0));
  assert.deepEqual(deleted, ["temp-vide"]);

  // Redémarrage : vide -> supprimé, disparu -> oublié, serveur en panne -> conservé
  t.mock.method(TempVoiceChannel, "find", () => ({ lean: async () => [
    { channelId: "temp-1", guildId: "g" }, { channelId: "temp-disparu", guildId: "g" }, { channelId: "temp-2", guildId: "panne" },
  ] }));
  const guild = (available, channels) => ({ available, channels: { cache: new Map(channels.map((c) => [c.id, c])) } });
  await cleanupTempChannels({ guilds: { cache: new Map([["g", guild(true, [channel("temp-1", 0)])], ["panne", guild(false, [])]]) } });
  assert.deepEqual(deleted, ["temp-vide", "temp-1"]);
  assert.deepEqual(forgotten, ["temp-vide", "temp-1", "temp-disparu"]);
});
