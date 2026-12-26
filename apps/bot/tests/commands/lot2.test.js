const test = require("node:test");
const assert = require("node:assert/strict");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const User = require("../../src/models/User");
const Warn = require("../../src/models/Warn");
const shop = require("../../src/commands/shop/shop");
const unwarn = require("../../src/commands/moderation/unwarn");
const vote = require("../../src/commands/economy/vote");
const { postDailyTrivia } = require("../../src/utils/qotdTrivia");

const lean = (doc) => () => ({ lean: async () => doc });

test("prix négatif et unwarn négatif sont refusés par Discord", () => {
  const add = shop.data.toJSON().options.find((o) => o.name === "add").options;
  assert.equal(add.find((o) => o.name === "price").min_value, 0);
  assert.equal(add.find((o) => o.name === "stock").min_value, -1);
  assert.equal(unwarn.data.toJSON().options.find((o) => o.name === "nombre").min_value, 1);
});

test("/unwarn refuse un membre de rang supérieur ou soi-même", async (t) => {
  const findWarn = t.mock.method(Warn, "findOne", async () => null);
  const run = async (targetId, position) => {
    let reply;
    const executor = { id: "mod", roles: { highest: { position: 5 } } };
    await unwarn.execute({
      member: executor,
      guild: { id: "g", ownerId: "owner", members: { me: { roles: { highest: { position: 10 } } }, fetch: async () => ({ id: targetId, roles: { highest: { position } } }) } },
      options: { get: (n) => ({ membre: { value: targetId }, nombre: { value: 1 } })[n] },
      t: async (key) => key,
      deferReply: async () => {},
      editReply: async (r) => { reply = r; },
    });
    return reply;
  };
  assert.match(await run("chef", 7), /supérieur ou égal/);
  assert.match(await run("mod", 5), /vous-même/);
  assert.equal(findWarn.mock.callCount(), 0);
  assert.equal(await run("membre", 1), "MODERATION.UNWARN.NEVER_WARNED");
});

test("question du jour : rien n'est publié sans salon choisi", async (t) => {
  t.mock.method(GuildConfiguration, "findOne", lean({ trivia: { enabled: true, channelId: null } }));
  let sent = false;
  const channel = { id: "c", type: 0, name: "general", send: async () => { sent = true; } };
  const channels = new Map([["c", channel]]);
  channels.find = () => channel;
  const client = { guilds: { cache: new Map([["g", { id: "g", channels: { cache: channels } }]]) } };
  assert.equal(await postDailyTrivia(client, "g"), false);
  assert.equal(sent, false);
});

test("/vote : la récompense exige un vote confirmé par Top.gg", async (t) => {
  const savedToken = process.env.TOPGG_TOKEN;
  t.after(() => { if (savedToken === undefined) delete process.env.TOPGG_TOKEN; else process.env.TOPGG_TOKEN = savedToken; });
  t.mock.method(GuildConfiguration, "findOne", lean({}));
  t.mock.method(User, "findOne", async () => null);
  const credited = t.mock.method(User, "findOneAndUpdate", async () => null);
  t.mock.method(User, "updateOne", async () => ({}));

  const run = async () => {
    let collect = null;
    let payload;
    await vote.execute({
      inGuild: () => true, guild: { id: "g" }, user: { id: "u" }, client: { user: { id: "1" } },
      deferReply: async () => {},
      editReply: async (p) => {
        payload = p;
        return { createMessageComponentCollector: () => ({ on: (e, fn) => { if (e === "collect") collect = fn; }, stop: () => {} }) };
      },
    });
    return { payload, collect };
  };

  delete process.env.TOPGG_TOKEN;
  const disabled = await run();
  assert.equal(disabled.collect, null);
  assert.equal(disabled.payload.components[0].components.length, 2);
  assert.match(disabled.payload.embeds[0].data.description, /indisponibles/);

  process.env.TOPGG_TOKEN = "t";
  const click = async (fetchImpl) => {
    t.mock.method(globalThis, "fetch", fetchImpl);
    const { collect } = await run();
    const messages = [];
    await collect({ user: { id: "u" }, deferUpdate: async () => {}, followUp: async (m) => messages.push(m.content) });
    return messages[0];
  };
  assert.match(await click(async () => ({ ok: false, status: 500 })), /ne répond pas/);
  assert.match(await click(async () => ({ ok: true, json: async () => ({ voted: 0 }) })), /pas encore détecté/);
  assert.equal(credited.mock.callCount(), 0);
  await click(async () => ({ ok: true, json: async () => ({ voted: 1 }) }));
  assert.ok(credited.mock.callCount() > 0);
});
