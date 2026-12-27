// Base réelle requise : MONGO_TEST_URI=mongodb://127.0.0.1:27017/sparcky_test npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Warn = require("../../src/models/Warn");
const { listWarnHistory } = require("@sparcky/database");
const { addWarn } = require("../../src/utils/warnUtils");
const unwarn = require("../../src/commands/moderation/unwarn");
const warns = require("../../src/commands/moderation/warns");

const uri = process.env.MONGO_TEST_URI;
const guildId = "warn-guild";

test("listWarnHistory : anciennes raisons conservées, sans date inventée", () => {
  const date = new Date();
  const list = listWarnHistory({ raison: ["spam", "Unwarn: erreur"], history: [{ type: "warn", count: 1, reason: "récent", moderatorName: "m", date }] });
  assert.deepEqual(list.map((e) => [e.type, e.reason, e.date]), [["warn", "récent", date], ["unwarn", "erreur", null], ["warn", "spam", null]]);
  assert.deepEqual(listWarnHistory(null), []);
});

test("historique des warns", { skip: !uri && "MONGO_TEST_URI non défini" }, async (t) => {
  await mongoose.connect(uri, { dbName: "sparcky_warns_test" });
  await mongoose.connection.db.dropDatabase();
  t.after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });
  const roles = (position) => ({ highest: { position } });
  const guild = { id: guildId, name: "G", ownerId: "owner", channels: { cache: new Map() } };
  const target = { id: "bob", guild, client: { user: { id: "bot", tag: "Sparky" } }, roles: roles(1), send: async () => {} };
  guild.members = { me: { roles: roles(10) }, fetch: async () => target };
  const run = async (command, values) => {
    let reply;
    await command.execute({
      guild, user: { id: "mod", tag: "Modo" }, member: { id: "mod", roles: roles(5) },
      options: { get: (n) => (values[n] === undefined ? null : { value: values[n] }), getUser: () => ({ id: "bob", tag: "bob" }), getInteger: (n) => values[n] ?? null },
      t: async (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
      deferReply: async () => {}, editReply: async (r) => { reply = r; },
    });
    return reply;
  };

  assert.match(await run(warns, {}), /EMPTY/);
  await Warn.create({ userId: "bob", guildId, warn: 1, raison: ["ancien"] });
  await addWarn(target, "lien");
  await addWarn(target, "insulte", { id: "mod", tag: "Modo" });
  await run(unwarn, { membre: "bob", nombre: 2, raison: "excuses" });

  const doc = await Warn.findOne({ userId: "bob", guildId }).lean();
  assert.equal(doc.warn, 1);
  assert.deepEqual(
    listWarnHistory(doc).map((e) => [e.type, e.count, e.reason, e.moderatorName, Boolean(e.date)]),
    [["unwarn", 2, "excuses", "Modo", true], ["warn", 1, "insulte", "Modo", true], ["warn", 1, "lien", "Sparky", true], ["warn", 1, "ancien", null, false]],
  );

  const { description } = (await run(warns, {})).embeds[0].data;
  assert.ok(description.indexOf("excuses") < description.indexOf("insulte"));
  assert.match(description, /UNDATED\n> ancien/);

  // Retirer plus que le total ne descend pas sous 0
  await run(unwarn, { membre: "bob", nombre: 50 });
  assert.equal((await Warn.findOne({ userId: "bob", guildId })).warn, 0);
  assert.match(await run(unwarn, { membre: "bob", nombre: 1 }), /NO_WARNS_LEFT/);

  // Pagination et limite de taille d'un embed, avec des raisons longues
  await Promise.all(Array.from({ length: 25 }, () => addWarn(target, "x".repeat(1000))));
  const last = (await run(warns, { page: 99 })).embeds[0].data;
  assert.match(last.footer.text, /"page":3,"pageCount":3/);
  assert.ok((await run(warns, {})).embeds[0].data.description.length < 4096);
});
