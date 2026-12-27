// Base réelle requise : MONGO_TEST_URI=mongodb://127.0.0.1:27017/sparcky_test npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Giveaway = require("../../src/models/Giveaway");
const User = require("../../src/models/User");
const { rerollGiveaway } = require("../../src/utils/giveawayUtils");

const uri = process.env.MONGO_TEST_URI;
const guildId = "reroll-guild";

test("reroll : un seul gain au total, même en parallèle", { skip: !uri && "MONGO_TEST_URI non défini" }, async (t) => {
  await mongoose.connect(uri, { dbName: "sparcky_reroll_test" });
  t.after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });
  const client = { guilds: { cache: new Map() } };
  await User.create([{ guildId, userId: "a", balance: 100 }, { guildId, userId: "b", balance: 0 }, { guildId, userId: "c", balance: 0 }]);
  const { _id } = await Giveaway.create({
    guildId, channelId: "c", endTime: new Date(), prize: "100", rewardType: "coins", rewardAmount: 100,
    winnersCount: 1, participants: ["a", "b", "c"], winners: ["a"], isEnded: true,
  });
  const reroll = async () => rerollGiveaway(client, await Giveaway.findById(_id));
  const total = async () => (await User.find({ guildId })).reduce((sum, u) => sum + u.balance, 0);

  const doc = await Giveaway.findById(_id);
  const results = await Promise.all([rerollGiveaway(client, doc), rerollGiveaway(client, await Giveaway.findById(_id))]);
  assert.ok(results.some((r) => r.success));
  assert.equal(await total(), 100);
  assert.equal((await User.findOne({ guildId, userId: "a" })).balance, 0);

  while ((await reroll()).success);
  assert.equal(await total(), 100);
  assert.equal((await reroll()).reason, "NO_PARTICIPANTS");

  // Rerolls rapprochés, à répétition : jamais plus d'un gain en circulation
  for (let round = 0; round < 25; round++) {
    await User.updateMany({ guildId }, { $set: { balance: 0 } });
    await User.updateOne({ guildId, userId: "a" }, { $set: { balance: 100 } });
    await Giveaway.updateOne({ _id }, { $set: { winners: ["a"], previousWinners: [] } });
    await Promise.all([reroll(), reroll(), reroll()]);
    assert.equal(await total(), 100, `tour ${round}`);
  }
});
