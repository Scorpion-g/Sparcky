const test = require("node:test");
const assert = require("node:assert/strict");
const { Rcon } = require("rcon-client");
const { executeRcon } = require("../../src/utils/rcon");

const run = () => executeRcon({ host: "h", password: "p", command: "give", timeout: 30 });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("connexion trop lente : la commande n'est jamais envoyée et la connexion est fermée", async (t) => {
  const calls = [];
  t.mock.method(Rcon, "connect", async () => {
    await wait(60);
    return { send: async () => calls.push("send"), end: async () => calls.push("end") };
  });
  await assert.rejects(run(), (err) => err.commandSent === false);
  await wait(60);
  assert.deepEqual(calls, ["end"]);
});

test("réponse trop lente : l'erreur signale que la commande est partie", async (t) => {
  t.mock.method(Rcon, "connect", async () => ({ send: () => new Promise(() => {}), end: async () => {} }));
  await assert.rejects(run(), (err) => err.commandSent === true);
});

test("réponse normale", async (t) => {
  t.mock.method(Rcon, "connect", async () => ({ send: async () => "§aOK", end: async () => {} }));
  assert.equal(await run(), "OK");
});
