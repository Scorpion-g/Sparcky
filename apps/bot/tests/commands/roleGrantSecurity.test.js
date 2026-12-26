const test = require("node:test");
const assert = require("node:assert/strict");
const { PermissionFlagsBits, PermissionsBitField } = require("discord.js");
const { getRoleGrantError } = require("../../src/utils/hierarchyCheck");
const GuildConfiguration = require("../../src/models/GuildConfiguration");
const Giveaway = require("../../src/models/Giveaway");
const ShopItem = require("../../src/models/Shop");
const User = require("../../src/models/User");
const antiRaid = require("../../src/events/autoModeration/antiRaid");
const giveaway = require("../../src/commands/economy/giveaway");
const shop = require("../../src/commands/shop/shop");
const setup = require("../../src/commands/setup/setup");
const { JOIN_THRESHOLD } = require("../../src/data/antiRaidConfig");

const BOT_POSITION = 10;
const role = (position, extra = {}) => ({ id: `r${position}`, name: `role${position}`, position, managed: false, ...extra });

function fakeInteraction({ options = {}, subcommand, memberPosition = 5, permissions = PermissionFlagsBits.ManageGuild, ownerId = "owner" }) {
  const replies = [];
  const reply = async (payload) => { replies.push(payload); };
  const get = (name) => options[name] ?? null;
  return {
    replies,
    inGuild: () => true,
    guildId: "g",
    user: { id: "u" },
    member: { id: "u", permissions: new PermissionsBitField(permissions), roles: { highest: { position: memberPosition }, cache: new Map() } },
    memberPermissions: new PermissionsBitField(permissions),
    guild: { id: "g", ownerId, members: { me: { roles: { highest: { position: BOT_POSITION } } } }, roles: { fetch: async (id) => options.guildRoles?.[id] ?? null } },
    options: { getSubcommand: () => subcommand, getString: get, getInteger: get, getBoolean: get, getRole: get, getChannel: get },
    t: async (key) => key,
    deferReply: async () => {},
    reply,
    editReply: reply,
  };
}

test("getRoleGrantError applique la hiérarchie de l'auteur et du bot", async () => {
  const check = (r, opts) => getRoleGrantError(fakeInteraction(opts || {}), r);
  assert.equal(await check(role(4)), null);
  assert.equal(await check(role(5)), "ERRORS.GRANT_ROLE_ABOVE_YOU");
  assert.equal(await check(role(8), { ownerId: "u" }), null);
  assert.equal(await check(role(10), { ownerId: "u" }), "ERRORS.GRANT_ROLE_ABOVE_BOT");
  assert.equal(await check(role(1, { managed: true })), "ERRORS.GRANT_ROLE_MANAGED");
  assert.equal(await check(role(0, { id: "g" })), "ERRORS.GRANT_ROLE_MANAGED");
});

test("/giveaway start ne modifie plus les permissions du salon", async (t) => {
  t.mock.method(Giveaway.prototype, "save", async () => {});
  let overwritesEdited = false;
  const channel = {
    id: "c", type: 0,
    permissionsFor: () => ({ has: () => true }),
    permissionOverwrites: { edit: async () => { overwritesEdited = true; } },
    send: async () => ({ id: "m" }),
  };
  const options = { channel, prize: "Lot", duration: 10, winners: 1, type: "other" };
  await giveaway.execute(fakeInteraction({ subcommand: "start", options }));
  assert.equal(overwritesEdited, false);
});

test("/shop add refuse les commandes Minecraft aux non-administrateurs et les rôles trop hauts", async (t) => {
  const save = t.mock.method(ShopItem.prototype, "save", async () => {});
  t.mock.method(GuildConfiguration, "findOne", () => ({ lean: async () => ({}) }));
  const add = async (options, permissions) => {
    const interaction = fakeInteraction({ subcommand: "add", options: { item: "x", price: 1, description: "d", ...options }, permissions });
    await shop.execute(interaction);
    return interaction.replies.at(-1).content;
  };
  assert.equal(await add({ type: "minecraft", command: "op {player}" }), "ERRORS.MINECRAFT_ADMIN_ONLY");
  assert.equal(await add({ type: "role" }), "SHOP.ERRORS.ROLE_REQUIRED");
  assert.equal(await add({ type: "role", role: role(8) }), "ERRORS.GRANT_ROLE_ABOVE_YOU");
  assert.equal(save.mock.callCount(), 0);
  assert.equal(await add({ type: "role", role: role(2) }), "SHOP.ADD.SUCCESS");
  assert.equal(save.mock.calls[0].this.roleId, "r2");
  const admin = PermissionFlagsBits.Administrator | PermissionFlagsBits.ManageGuild;
  assert.equal(await add({ type: "minecraft", command: "give {player} dirt" }, admin), "SHOP.ADD.SUCCESS");
});

test("/shop buy : sans rôle associé, rien n'est débité ni cherché par nom", async (t) => {
  t.mock.method(ShopItem, "findOne", async () => ({ type: "role", name: "Admin", price: 0, stock: -1, roleId: null }));
  t.mock.method(User, "findOne", async () => ({ balance: 100 }));
  const writes = t.mock.method(User, "findOneAndUpdate", async () => ({ balance: 100 }));
  t.mock.method(User, "updateOne", async () => ({}));
  t.mock.method(GuildConfiguration, "findOne", () => ({ lean: async () => ({}) }));
  const interaction = fakeInteraction({ subcommand: "buy", options: { item: "Admin" } });
  await shop.execute(interaction);
  assert.equal(interaction.replies.at(-1).content, "SHOP.ERRORS.ROLE_UNAVAILABLE");
  assert.ok(writes.mock.calls.every((c) => !c.arguments[1]?.$inc));
});

test("anti-raid : seules les arrivées d'une vague sont expulsées", async (t) => {
  t.mock.method(GuildConfiguration, "findOne", () => {
    const config = { antiRaid: true };
    return Object.assign(Promise.resolve(config), { lean: async () => config, select: () => ({ lean: async () => config }) });
  });
  const kicked = [];
  const join = (id) => antiRaid.execute({}, {
    user: { tag: id, bot: false },
    guild: { id: "raid-guild", channels: { cache: new Map() } },
    send: async () => {},
    kick: async () => { kicked.push(id); },
  });
  for (let i = 1; i < JOIN_THRESHOLD; i++) await join(`u${i}`);
  assert.deepEqual(kicked, []);
  await join("vague");
  assert.deepEqual(kicked, ["vague"]);
});

test("/setup minecraft : seul un administrateur redirige un RCON déjà configuré", async (t) => {
  const run = async (permissions, rconPassword) => {
    const config = { minecraft: { ip: "mc.example.org", rconPassword }, save: async () => {} };
    t.mock.method(GuildConfiguration, "findOne", async () => config);
    await setup.execute(fakeInteraction({ subcommand: "minecraft", options: { ip: "autre.example.org" }, permissions }));
    return config.minecraft.ip;
  };
  assert.equal(await run(PermissionFlagsBits.ManageGuild, "x"), "mc.example.org");
  assert.equal(await run(PermissionFlagsBits.ManageGuild, null), "autre.example.org");
  assert.equal(await run(PermissionFlagsBits.Administrator, "x"), "autre.example.org");
});
