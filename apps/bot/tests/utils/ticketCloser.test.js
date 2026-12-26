const test = require("node:test");
const assert = require("node:assert/strict");
const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const transcriptsPath = require.resolve("discord-html-transcripts");
require.cache[transcriptsPath] = { id: transcriptsPath, filename: transcriptsPath, loaded: true, exports: { createTranscript: async () => "transcript" } };
const FormSubmission = require("../../src/models/FormSubmission");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const TicketSettings = require("../../src/models/Ticket");
const { closeTicket } = require("../../src/utils/ticketCloser");
const onInteraction = require("../../src/events/interactionCreate/onInteraction");

const lean = (doc) => () => ({ lean: async () => doc });

function setup(t, { name = "candidature-bob", settings = null, submission = null, roles = [], admin = false, sendFails = false } = {}) {
  t.mock.method(TicketSettings, "findOne", lean(settings));
  t.mock.method(GuildConfiguration, "findOne", lean(null));
  t.mock.method(FormSubmission, "findOne", lean(submission));
  const events = [];
  const logChannel = { isTextBased: () => true, send: async () => { if (sendFails) throw new Error("refusé"); events.push("log"); } };
  return {
    events,
    interaction: {
      customId: "ticket_close",
      isButton: () => true,
      user: { tag: "staff" },
      guild: { id: "g", channels: { cache: new Map([["logs", logChannel]]) } },
      channel: { id: "chan", name, delete: async () => events.push("delete") },
      member: { roles: { cache: new Map(roles.map((r) => [r, r])) }, permissions: new PermissionsBitField(admin ? PermissionFlagsBits.Administrator : 0n) },
      t: async (key) => key,
      deferReply: async () => {},
      editReply: async ({ content }) => events.push(content),
    },
  };
}

test("le bouton archive la candidature dans le salon staff, puis la supprime", async (t) => {
  const { interaction, events } = setup(t, { admin: true, submission: { channelId: "logs" } });
  interaction.t = undefined;
  await onInteraction.execute({}, interaction);
  assert.deepEqual(events, ["log", "delete"]);
});

test("le rôle support peut fermer, le candidat non", async (t) => {
  const settings = { supportRoleId: "support", logChannelId: "logs" };
  const support = setup(t, { settings, roles: ["support"], name: "ticket-bob" });
  await closeTicket(support.interaction);
  assert.deepEqual(support.events, ["log", "delete"]);
  const candidate = setup(t, { settings });
  await closeTicket(candidate.interaction);
  assert.deepEqual(candidate.events, ["TICKET.CLOSE_NO_PERMISSION"]);
});

test("sans transcription possible, le salon n'est jamais supprimé", async (t) => {
  const noLog = setup(t, { admin: true });
  await closeTicket(noLog.interaction);
  assert.deepEqual(noLog.events, ["TICKET.CLOSE.NO_LOG_CHANNEL"]);
  const failing = setup(t, { admin: true, sendFails: true, settings: { logChannelId: "logs" } });
  await closeTicket(failing.interaction);
  assert.deepEqual(failing.events, ["TICKET.CLOSE.FAILED"]);
});

test("un salon ordinaire n'est pas un ticket", async (t) => {
  const { interaction, events } = setup(t, { admin: true, name: "general" });
  await closeTicket(interaction);
  assert.deepEqual(events, ["TICKET.NOT_A_TICKET"]);
});
