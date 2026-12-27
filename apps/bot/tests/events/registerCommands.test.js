const test = require("node:test");
const assert = require("node:assert/strict");
const registerCommands = require("../../src/events/ready/01registerCommands");

const ENV_KEYS = ["GUILD_ID", "GUILD_IDS", "SYNC_GLOBAL", "NODE_ENV", "DEV_MODE"];

async function run(t, env, { globalFails = false } = {}) {
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, env);

  const calls = [];
  const sizes = { a: 39, b: 0 };
  const client = {
    commands: new Map(),
    application: { commands: { set: async (list) => {
      if (globalFails) throw new Error("refusé");
      calls.push(["global", list]);
    } } },
    guilds: { fetch: async (id) => {
      if (!(id in sizes)) throw new Error("inaccessible");
      return { name: id, commands: { fetch: async () => ({ size: sizes[id] }), set: async (list) => calls.push([id, list]) } };
    } },
  };
  await registerCommands.execute(client);
  return { calls, client };
}

test("production : tout en global, puis retrait des doublons", async (t) => {
  const { calls, client } = await run(t, { GUILD_ID: "absent, a, b", NODE_ENV: "production" });
  assert.deepEqual(calls.map(([scope, list]) => [scope, list.length > 0]), [["global", true], ["a", false]]);
  const list = calls[0][1];
  assert.equal(client.commands.size, list.length);
  assert.equal(new Set(list.map((c) => c.name)).size, list.length);
  assert.equal(list.find((c) => c.name === "unwarn").options.find((o) => o.name === "nombre").min_value, 1);
});

test("si l'envoi global échoue, les commandes des serveurs sont conservées", async (t) => {
  const { calls, client } = await run(t, { GUILD_ID: "a" }, { globalFails: true });
  assert.deepEqual(calls, []);
  assert.ok(client.commands.size > 0);
});

test("développement : serveurs cibles uniquement", async (t) => {
  const { calls } = await run(t, { GUILD_ID: "a", NODE_ENV: "development" });
  assert.deepEqual(calls.map(([scope, list]) => [scope, list.length > 0]), [["a", true]]);
});
