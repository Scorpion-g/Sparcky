const test = require("node:test");
const assert = require("node:assert/strict");
const { drawWinners } = require("@sparcky/database");

test("drawWinners : sans doublon ni exclu, et jamais plus que demandé", () => {
  assert.deepEqual(drawWinners(["a", "a"], 5), ["a"]);
  assert.deepEqual(drawWinners(["a", "b", "c"], 2, ["a", "b"]), ["c"]);
  assert.deepEqual(drawWinners(["a"], 1, ["a"]), []);
  assert.deepEqual(drawWinners(undefined, 1), []);
  assert.equal(new Set(drawWinners(["a", "b", "c", "d"], 3)).size, 3);
});
