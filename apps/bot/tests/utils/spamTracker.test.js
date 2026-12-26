const test = require("node:test");
const assert = require("node:assert/strict");
const { createSpamTracker } = require("../../src/utils/spamTracker");

const create = () => createSpamTracker({ maxMessages: 3, windowMs: 1000 });

test("une rafale n'est sanctionnée qu'une fois", () => {
  const tracker = create();
  const results = Array.from({ length: 8 }, (_, i) => tracker.registerMessage("g", "u", i * 10));
  assert.deepEqual(results.map((r) => r.isSpam), [false, false, false, true, true, true, true, true]);
  assert.equal(results.filter((r) => r.shouldSanction).length, 1);
});

test("après un silence, une nouvelle rafale est de nouveau sanctionnée", () => {
  const tracker = create();
  for (let i = 0; i < 4; i++) tracker.registerMessage("g", "u", i);
  const later = Array.from({ length: 4 }, (_, i) => tracker.registerMessage("g", "u", 5000 + i));
  assert.equal(later.at(-1).shouldSanction, true);
});

test("serveurs et membres sont comptés séparément", () => {
  const tracker = create();
  for (let i = 0; i < 3; i++) tracker.registerMessage("a", "u", i);
  assert.equal(tracker.registerMessage("b", "u", 4).isSpam, false);
  assert.equal(tracker.registerMessage("a", "v", 5).isSpam, false);
});
