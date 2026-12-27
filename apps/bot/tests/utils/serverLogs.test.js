const test = require("node:test");
const assert = require("node:assert/strict");
const { Client, Collection, Guild, ClientUser } = require("discord.js");
const clientOptions = require("../../src/clientOptions");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const setup = require("../../src/commands/setup/setup");

const HANDLERS = ["messageDelete", "messageDeleteBulk", "messageUpdate", "memberJoin", "memberLeave", "memberRoles"]
  .map((file) => require(`../../src/events/serverLogs/${file}`));

/** Vrai client discord.js, hors ligne : les événements passent par son propre cache. */
function createClient(t, serverLogs) {
  t.mock.method(GuildConfiguration, "findOne", () => {
    const query = { lean: async () => ({ language: "fr", serverLogs }) };
    return Object.assign(query, { select: () => query });
  });
  const client = new Client(clientOptions);
  client.user = new ClientUser(client, { id: "1", username: "bot", discriminator: "0" });
  const role = (id, name) => ({ id, name, permissions: "0", position: 0 });
  const guild = new Guild(client, {
    id: "9", name: "G", member_count: 2, emojis: [],
    roles: [role("9", "@everyone"), role("50", "VIP")],
    channels: [{ id: "10", type: 0, name: "general" }, { id: "20", type: 0, name: "logs" }],
    members: [{ user: { id: "2", username: "bob" }, roles: [], joined_at: new Date().toISOString() }],
  });
  client.guilds.cache.set(guild.id, guild);
  const sent = [];
  guild.channels.cache.get("20").send = async ({ embeds }) => { sent.push(embeds[0].toJSON()); };
  const pending = [];
  for (const { name, execute } of HANDLERS) client.on(name, (...args) => pending.push(execute(client, ...args)));
  return { client, guild, sent, settle: () => Promise.all(pending) };
}
const message = (id, extra = {}) => ({
  id, channel_id: "10", guild_id: "9", type: 0, content: "bonjour", timestamp: new Date().toISOString(),
  author: { id: "2", username: "bob" }, attachments: [], embeds: [], mentions: [], mention_roles: [], ...extra,
});
const ON = { channelId: "20" };
const values = (embed) => (embed.fields || []).map((f) => f.value);

test("message supprimé : contenu connu, puis message trop ancien", async (t) => {
  const { client, sent, settle } = createClient(t, ON);
  client.actions.MessageCreate.handle(message("100"));
  client.actions.MessageDelete.handle({ id: "100", channel_id: "10", guild_id: "9" });
  client.actions.MessageDelete.handle({ id: "101", channel_id: "10", guild_id: "9" });
  await settle();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((e) => values(e)).sort((a, b) => b.length - a.length), [["bonjour"], []]);
  assert.ok(sent.some((e) => e.description.includes("<@2>") && e.description.includes("<#10>")));
});

test("message modifié : avant et après, mais pas les aperçus de liens", async (t) => {
  const { client, sent, settle } = createClient(t, ON);
  client.actions.MessageCreate.handle(message("100"));
  const update = (data) => {
    const { old, updated } = client.actions.MessageUpdate.handle(data);
    client.emit("messageUpdate", old, updated);
  };
  update(message("100", { embeds: [{ title: "aperçu" }] }));
  update(message("100", { content: "au revoir" }));
  await settle();
  assert.deepEqual(sent.map(values), [["bonjour", "au revoir"]]);
});

test("les bots et le salon de logs lui-même sont ignorés", async (t) => {
  const { client, sent, settle } = createClient(t, ON);
  client.actions.MessageCreate.handle(message("100", { author: { id: "3", username: "b", bot: true } }));
  client.actions.MessageCreate.handle(message("200", { channel_id: "20" }));
  client.actions.MessageDelete.handle({ id: "100", channel_id: "10", guild_id: "9" });
  client.actions.MessageDelete.handle({ id: "200", channel_id: "20", guild_id: "9" });
  await settle();
  assert.equal(sent.length, 0);
});

test("suppression groupée, arrivée, départ et rôles", async (t) => {
  const { client, guild, sent, settle } = createClient(t, ON);
  const bob = guild.members.cache.get("2");
  client.emit("messageDeleteBulk", new Collection([["1", {}], ["2", {}]]), guild.channels.cache.get("10"));
  const before = bob._update({ user: { id: "2", username: "bob" }, roles: ["50"] });
  client.emit("guildMemberUpdate", before, bob);
  client.emit("guildMemberUpdate", bob, bob);
  client.emit("guildMemberAdd", bob);
  client.emit("guildMemberRemove", bob);
  await settle();
  assert.equal(sent.length, 4);
  const all = JSON.stringify(sent);
  assert.match(all, /\*\*2\*\* messages/);
  assert.equal(sent.filter((e) => values(e).includes("<@&50>")).length, 2);
  assert.doesNotMatch(all, /SERVER_LOGS\./);
});

test("catégorie coupée ou salon non choisi : rien n'est publié, et un envoi refusé ne plante pas", async (t) => {
  for (const settings of [undefined, { channelId: null }, { channelId: "20", members: false }]) {
    const { client, guild, sent, settle } = createClient(t, settings);
    client.emit("guildMemberAdd", guild.members.cache.get("2"));
    await settle();
    assert.equal(sent.length, 0);
  }
  const { client, guild, settle } = createClient(t, ON);
  guild.channels.cache.get("20").send = async () => { throw new Error("refusé"); };
  client.emit("guildMemberAdd", guild.members.cache.get("2"));
  await settle();
});

test("/setup logs enregistre les choix et prévient si le salon est public", async (t) => {
  const run = async ({ canPost = true, isPublic = false, noChannel = false }) => {
    const config = new GuildConfiguration({ guildId: "g" });
    let saved = false;
    config.save = async () => { saved = true; };
    t.mock.method(GuildConfiguration, "findOne", async () => config);
    const channel = { id: "20", toString: () => "<#20>", permissionsFor: (who) => ({ has: () => (who === "bot" ? canPost : isPublic) }) };
    let reply;
    await setup.execute({
      guildId: "g", client: { user: "bot" }, guild: { roles: { everyone: "everyone" } },
      options: { getSubcommand: () => "logs", getChannel: () => (noChannel ? null : channel), getBoolean: (n) => (n === "roles" ? false : null) },
      t: async (key) => key, reply: async (r) => { reply = r; },
    });
    return { saved, logs: config.toObject().serverLogs, text: reply.content ?? reply.embeds[0].data.description };
  };
  const ok = await run({});
  assert.deepEqual(ok.logs, { channelId: "20", messages: true, members: true, roles: false });
  assert.doesNotMatch(ok.text, /PUBLIC/);
  assert.match((await run({ isPublic: true })).text, /PUBLIC_WARNING/);
  const refused = await run({ canPost: false });
  assert.deepEqual([refused.saved, refused.text], [false, "SERVER_LOGS.SETUP.NO_ACCESS"]);
  assert.equal((await run({ noChannel: true })).logs.channelId, null);
});
