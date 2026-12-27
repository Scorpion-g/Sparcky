const test = require("node:test");
const assert = require("node:assert/strict");
const { gunzipSync } = require("node:zlib");
const { Collection, OverwriteType, PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const transcriptsPath = require.resolve("discord-html-transcripts");
require.cache[transcriptsPath] = { id: transcriptsPath, filename: transcriptsPath, loaded: true, exports: { createTranscript: async () => "<p>transcript</p>" } };
const FormSubmission = require("../../src/models/FormSubmission");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const TicketSettings = require("../../src/models/Ticket");
const TicketTranscript = require("../../src/models/TicketTranscript");
const { closeTicket, closeTicketFromPanel } = require("../../src/utils/ticketCloser");
const express = require("express");
const { INTERNAL_KEY_HEADER, getInternalKey } = require("@sparcky/database");
const { registerInternalRoutes } = require("../../src/internalRoutes");
const onInteraction = require("../../src/events/interactionCreate/onInteraction");

const lean = (doc) => () => ({ lean: async () => doc });

function setup(t, { name = "candidature-bob", settings = null, submission = null, roles = [], admin = false, logFails = false, dbFails = false } = {}) {
  t.mock.method(TicketSettings, "findOne", lean(settings));
  t.mock.method(GuildConfiguration, "findOne", lean(null));
  t.mock.method(FormSubmission, "findOne", lean(submission));
  const events = [];
  const saved = [];
  t.mock.method(TicketTranscript, "create", async (doc) => {
    if (dbFails) throw new Error("base indisponible");
    saved.push(doc);
    events.push("db");
  });
  const logChannel = { isTextBased: () => true, send: async () => { if (logFails) throw new Error("refusé"); events.push("log"); } };
  const client = { user: { id: "bot" }, users: { fetch: async (id) => ({ tag: `tag-${id}` }) }, guilds: { cache: new Map() } };
  const overwrites = new Collection([["bot", { id: "bot", type: OverwriteType.Member }], ["bob", { id: "bob", type: OverwriteType.Member }]]);
  const guild = { id: "g", channels: { cache: new Map([["logs", logChannel]]) } };
  const channel = { id: "chan", name, guild, client, permissionOverwrites: { cache: overwrites }, delete: async () => events.push("delete") };
  guild.channels.cache.set("chan", channel);
  client.guilds.cache.set("g", guild);
  return {
    client,
    events,
    saved,
    interaction: {
      customId: "ticket_close",
      isButton: () => true,
      user: { tag: "staff" },
      guild,
      channel,
      member: { roles: { cache: new Map(roles.map((r) => [r, r])) }, permissions: new PermissionsBitField(admin ? PermissionFlagsBits.Administrator : 0n) },
      t: async (key) => key,
      deferReply: async () => {},
      editReply: async ({ content }) => events.push(content),
    },
  };
}

test("le bouton archive la candidature dans le panel et le salon staff, puis la supprime", async (t) => {
  const { interaction, events, saved } = setup(t, { admin: true, submission: { channelId: "logs" } });
  interaction.t = undefined;
  await onInteraction.execute({}, interaction);
  assert.deepEqual([...events].sort(), ["db", "delete", "log"]);
  assert.equal(events.at(-1), "delete");
  const [doc] = saved;
  assert.equal(gunzipSync(doc.content).toString(), "<p>transcript</p>");
  assert.deepEqual([doc.guildId, doc.channelName, doc.openedBy, doc.closedBy], ["g", "candidature-bob", "tag-bob", "staff"]);
  assert.ok(doc.expiresAt > doc.closedAt);
});

test("le rôle support peut fermer, le candidat non", async (t) => {
  const settings = { supportRoleId: "support", logChannelId: "logs" };
  const support = setup(t, { settings, roles: ["support"], name: "ticket-bob" });
  await closeTicket(support.interaction);
  assert.equal(support.events.at(-1), "delete");
  const candidate = setup(t, { settings });
  await closeTicket(candidate.interaction);
  assert.deepEqual(candidate.events, ["TICKET.CLOSE_NO_PERMISSION"]);
});

test("une seule copie suffit, mais sans aucune le salon n'est jamais supprimé", async (t) => {
  const settings = { logChannelId: "logs" };
  const run = async (options) => {
    const { interaction, events } = setup(t, { admin: true, ...options });
    await closeTicket(interaction);
    return events;
  };
  assert.deepEqual(await run({}), ["db", "delete"]);
  assert.deepEqual(await run({ settings, logFails: true }), ["db", "delete"]);
  assert.deepEqual(await run({ settings, dbFails: true }), ["log", "delete"]);
  assert.deepEqual(await run({ dbFails: true }), ["TICKET.CLOSE.FAILED"]);
  assert.deepEqual(await run({ settings, dbFails: true, logFails: true }), ["TICKET.CLOSE.FAILED"]);
});

test("un salon ordinaire n'est pas un ticket, y compris depuis le panel", async (t) => {
  const { interaction, client, events } = setup(t, { admin: true, name: "general" });
  await closeTicket(interaction);
  assert.deepEqual(events, ["TICKET.NOT_A_TICKET"]);
  const request = { guildId: "g", channelId: "chan", closedBy: "admin" };
  assert.equal(await closeTicketFromPanel(client, request), "TICKET.NOT_A_TICKET");
  assert.equal(await closeTicketFromPanel(client, { ...request, guildId: "autre" }), "TICKET.NOT_A_TICKET");
});

test("la route interne exige la clé partagée et ferme le ticket", async (t) => {
  process.env.JWT_SECRET ??= "test-secret";
  const { client, events } = setup(t, { name: "ticket-bob" });
  const app = express();
  registerInternalRoutes(app, client);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const post = (key) => fetch(`http://127.0.0.1:${server.address().port}/internal/tickets/close`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { [INTERNAL_KEY_HEADER]: key } : {}) },
    body: JSON.stringify({ guildId: "g", channelId: "chan", closedBy: "admin" }),
  });
  assert.equal((await post()).status, 401);
  assert.equal((await post("faux")).status, 401);
  assert.deepEqual(events, []);
  assert.equal((await post(getInternalKey())).status, 200);
  assert.deepEqual(events, ["db", "delete"]);
});
