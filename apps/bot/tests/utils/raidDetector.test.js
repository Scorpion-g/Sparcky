const test = require("node:test");
const assert = require("node:assert/strict");
const { createRaidDetector } = require("../../src/utils/raidDetector");

const create = () => createRaidDetector({ joinThreshold: 3, joinWindowMs: 1000, lockdownMs: 5000 });

test("des arrivées espacées ne déclenchent rien", () => {
  const detector = create();
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(detector.registerJoin("g", i * 600), { locked: false, started: false });
  }
});

test("une vague déclenche le confinement une seule fois, puis il se lève", () => {
  const detector = create();
  detector.registerJoin("g", 0);
  detector.registerJoin("g", 10);
  assert.deepEqual(detector.registerJoin("g", 20), { locked: true, started: true });
  assert.deepEqual(detector.registerJoin("g", 30), { locked: true, started: false });
  assert.deepEqual(detector.registerJoin("g", 4000), { locked: true, started: false });
  assert.deepEqual(detector.registerJoin("g", 6000), { locked: false, started: false });
});

test("les serveurs sont indépendants", () => {
  const detector = create();
  for (let i = 0; i < 3; i++) detector.registerJoin("a", i);
  assert.equal(detector.registerJoin("b", 5).locked, false);
});
