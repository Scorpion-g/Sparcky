// Vrai MongoDB requis, voir economyIntegration.test.js (utilise sa propre base jetable)
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { URL } = require("node:url");

const uri = process.env.MONGO_TEST_URI;

test("clean-duplicate-warns", { skip: !uri && "MONGO_TEST_URI non défini" }, async (t) => {
  const mongoose = require("mongoose");
  const testUri = new URL(uri);
  testUri.pathname = "/sparcky_clean_warns_test";
  await mongoose.connect(testUri.href);
  const { db } = mongoose.connection;
  await db.dropDatabase();
  t.after(async () => {
    await db.dropDatabase();
    await mongoose.disconnect();
  });

  const run = (...args) =>
    spawnSync(process.execPath, [path.join(__dirname, "../../scripts/clean-duplicate-warns.js"), ...args], {
      env: { ...process.env, MONGODB_URI: testUri.href },
      encoding: "utf8",
    });
  const warns = db.collection("warns");
  const all = () => warns.find().sort({ _id: 1 }).toArray();
  const doc = (userId, warn, raison = [], unwarn = 0, guildId = "g1") => ({ userId, guildId, warn, unwarn, raison });

  await warns.insertMany([
    doc("double", 2, ["a", "b", "c"], 1), // compteur, un warn annulé depuis
    doc("double", 1),
    doc("seul", 1, ["a"]),
    doc("double", 2),
    doc("double", 3),
    doc("double", 1, ["autre serveur"], 0, "g2"),
    doc("motifs", 1, ["a"]),
    doc("motifs", 1, ["b"]),
    doc("annule", 1, ["a"]),
    doc("annule", 1, [], 1),
    doc("sansMotif", 1),
    doc("sansMotif", 2),
  ]);
  const before = await all();

  const simulation = run();
  assert.equal(simulation.status, 0, simulation.stderr);
  assert.match(simulation.stdout, /12 fiche\(s\) au total, 3 doublon\(s\) à supprimer pour 1 membre\(s\), 3 membre/);
  assert.match(simulation.stdout, /SIMULATION/);
  assert.deepEqual(await all(), before);
  assert.equal((await db.listCollections().toArray()).length, 1);

  assert.equal(run("--apliquer").status, 1);
  assert.equal(run("--restaurer", "users").status, 1);
  assert.deepEqual(await all(), before);

  const applied = run("--appliquer");
  assert.equal(applied.status, 0, applied.stderr);
  const removed = [1, 3, 4];
  assert.deepEqual(await all(), before.filter((_, i) => !removed.includes(i)));
  assert.match(run("--appliquer").stdout, /0 doublon\(s\) supprimé/);

  const [, backup] = applied.stdout.match(/--restaurer (\S+)/);
  assert.match(run("--restaurer", backup).stdout, /3 fiche\(s\) restaurée\(s\) sur 3/);
  assert.deepEqual(await all(), before);

  // Une fiche modifiée entre l'analyse et la suppression est épargnée
  const { findDuplicates, removeDuplicates } = require("../../scripts/clean-duplicate-warns");
  const { toClean } = await findDuplicates(db);
  await warns.updateOne({ _id: before[1]._id }, { $push: { raison: "nouveau" } });
  assert.equal((await removeDuplicates(db, toClean)).deleted, 2);
  assert.ok(await warns.findOne({ _id: before[1]._id }));
});
