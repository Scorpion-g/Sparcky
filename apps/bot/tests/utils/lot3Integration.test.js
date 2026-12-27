// Base réelle requise : MONGO_TEST_URI=mongodb://127.0.0.1:27017/sparcky_test npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const Level = require("../../src/models/Level");
const Lottery = require("../../src/models/Lottery");
const User = require("../../src/models/User");
const Warn = require("../../src/models/Warn");
const { buyTickets, drawLottery, getActiveLottery } = require("../../src/utils/lotteryUtils");

const uri = process.env.MONGO_TEST_URI;
const G = "lot3-guild";
const many = (fn) => Promise.all(Array.from({ length: 15 }, (_, i) => fn(i)));

test("loterie et profils uniques", { skip: !uri && "MONGO_TEST_URI non défini" }, async (t) => {
  await mongoose.connect(uri, { dbName: "sparcky_lot3_test" });
  await mongoose.connection.db.dropDatabase();
  await Promise.all([User, Level, Warn, Lottery].map((model) => model.syncIndexes()));
  t.after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });
  const configure = (lottery) => GuildConfiguration.updateOne({ guildId: G }, { $set: { lottery } }, { upsert: true });
  const client = { guilds: { cache: new Map() } };

  await t.test("des créations simultanées ne donnent qu'un profil, sans rien perdre", async () => {
    await many(() => User.updateOne({ userId: "u", guildId: G }, { $inc: { balance: 1 } }, { upsert: true }));
    await many(() => Level.updateOne({ userId: "u", guildId: G }, { $inc: { xp: 1 } }, { upsert: true }));
    await many(() => Warn.findOneAndUpdate({ userId: "u", guildId: G }, { $inc: { warn: 1 } }, { upsert: true }));
    assert.deepEqual((await User.find({ guildId: G })).map((d) => d.balance), [15]);
    assert.deepEqual((await Level.find({ guildId: G })).map((d) => d.xp), [15]);
    assert.deepEqual((await Warn.find({ guildId: G })).map((d) => d.warn), [15]);
  });

  await t.test("une seule loterie en cours, au prix du panel", async () => {
    await configure({ enabled: true, ticketPrice: 10 });
    await many(() => getActiveLottery(G));
    assert.equal(await Lottery.countDocuments({ guildId: G, isEnded: false }), 1);
    await configure({ enabled: true, ticketPrice: 5 });
    assert.equal((await getActiveLottery(G)).ticketPrice, 5);

    assert.equal((await buyTickets("u", G, 1)).cost, 5);
    await configure({ enabled: true, ticketPrice: 7 });
    assert.equal((await getActiveLottery(G)).ticketPrice, 5);
    assert.equal((await drawLottery(client, await getActiveLottery(G))).jackpot, 5);
    assert.equal((await getActiveLottery(G)).ticketPrice, 7);
  });

  await t.test("désactivée : plus d'achat, mais les tickets vendus sont tirés", async () => {
    await buyTickets("u", G, 1);
    await configure({ enabled: false, ticketPrice: 7 });
    assert.equal((await buyTickets("u", G, 1)).reason, "LOTTERY_DISABLED");
    assert.equal((await drawLottery(client, await getActiveLottery(G))).jackpot, 7);
    assert.equal(await getActiveLottery(G), null);
    assert.equal((await User.findOne({ userId: "u", guildId: G })).balance, 15);
  });
});
