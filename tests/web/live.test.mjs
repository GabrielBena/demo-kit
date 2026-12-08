// @ts-check
// The live page's pure parts: a chunk off the wire, what a scene sees, what the page keeps.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chipAt, chips, decode, idleCard, isStill, live, needed, tape } from "../../src/demokit/web/live.js";

/** @typedef {import("../../src/demokit/web/live.js").Chunk} Chunk */
/** @typedef {import("../../src/demokit/web/live.js").Tape} Tape */

test("a chunk written by the Python side reads back whole", () => {
  const bytes = readFileSync(new URL("../fixtures/chunk.bin", import.meta.url)); // tests/test_live.py
  const c = decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.deepEqual([c.t0, c.t1, c.key, c.meta], [5, 15, true, { tag: "x" }]);
  assert.deepEqual([...c.arrays.who], [1, 2, 3]);
  assert.deepEqual([...c.arrays.when], [5.5, 7.25, 14]);
  assert.deepEqual([[...c.arrays.grid], c.shapes.grid], [[0, 1, 2, 3, 4, 5], [2, 3]]);
  assert.equal(c.arrays.none.length, 0);
});

/** Chunks of 10 world units from 0, keyframes where `keys` says. */
const run = (/** @type {boolean[]} */ keys) =>
  keys.map((key, i) => /** @type {Chunk} */ ({ t0: 10 * i, t1: 10 * i + 10, key, meta: {}, arrays: {}, shapes: {} }));

test("a scene sees the chunks begun by now, and the last keyframe among them", () => {
  const view = tape(run([true, false, true, false]), 25);
  assert.deepEqual(view.chunks.map((c) => c.t0), [0, 10, 20]);
  assert.equal(view.key?.t0, 20);
});

test("the page keeps from the last keyframe by now, and back a span", () => {
  const chunks = run([true, false, true, false, false]);
  assert.equal(needed(chunks, 45, 0), 2); // the keyframe at 20 holds the state
  assert.equal(needed(chunks, 45, 30), 1); // a span of 30 reaches back into the chunk at 10
  assert.equal(needed(run([false, false, false]), 25, 0), 2); // no keyframe: only what is current
});

test("a source that ended on a chunk of no duration is a still; one that ran, or runs on, is not", () => {
  const at = (/** @type {number} */ t0, /** @type {number} */ t1) => /** @type {any} */ ({ t0, t1, key: true });
  assert.equal(isStill([at(0, 0)], true), true); // a picture to choose from: no clock
  assert.equal(isStill([at(0, 0)], false), false); // a compile's wait: more is coming
  assert.equal(isStill([at(0, 100), at(100, 200)], true), false); // a run that ended: END
  assert.equal(isStill([], true), false);
});

test("the device chips sit right-aligned, the CPU first, a taken card not free", () => {
  const cards = [
    { uuid: "GPU-a", index: 0, used: 620, total: 1000, util: 50, free: true },
    { uuid: "GPU-b", index: 1, used: null, total: null, util: null, free: false },
  ];
  const list = chips({ device: "GPU-a", cards }, 320, 180);
  assert.deepEqual(list.map((c) => [c.label, c.state]), [["CPU", "free"], ["G0", "here"], ["G1", "taken"]]);
  const last = list[list.length - 1];
  assert.equal(last.x + last.w, 318);
  assert.deepEqual([list[1].used, list[1].util, list[2].used], [0.62, 0.5, 0]);
  assert.equal(chipAt(list, [list[2].x + 1, 175])?.label, "G1");
  assert.equal(chipAt(list, [10, 175]), null);
});

test("a page moves a run on the CPU to the lowest numbered card no process is on", () => {
  const card = (/** @type {number} */ index, /** @type {boolean} */ free, /** @type {string[]} */ users) =>
    ({ uuid: `GPU-${index}`, index, used: 0, total: 1, util: 0, free, users });
  const cards = [card(3, true, []), card(0, false, ["someone"]), card(1, true, ["me"]), card(2, true, [])];
  assert.equal(idleCard({ device: "cpu", cards })?.uuid, "GPU-2"); // 0 taken, 1 ours in use
  assert.equal(idleCard({ device: "GPU-3", cards }), null); // on a card already
  assert.equal(idleCard({ device: "cpu", cards: cards.slice(1, 3) }), null); // none idle
  assert.equal(idleCard(null), null);
});

/** A chunk's bytes, as the Python side writes them (demokit/live.py), with no arrays. */
const wire = (/** @type {number} */ t0, /** @type {number} */ t1) => {
  const head = new TextEncoder().encode(JSON.stringify({ t0, t1, key: true, meta: {}, arrays: [] }));
  const bytes = new ArrayBuffer((4 + head.length + 7) & ~7);
  new DataView(bytes).setUint32(0, head.length, true);
  new Uint8Array(bytes, 4).set(head);
  return bytes;
};

test("a chunk whose body comes after a frame is kept, and a scene that throws never stops the page", async () => {
  // the browser, as far as `live` reaches it: each chunk's body comes only after a frame has run,
  // as through a tunnel, where a body of 100 kB takes longer than a frame
  const g = /** @type {any} */ (globalThis), saved = { ...g }, logged = /** @type {any[]} */ ([]);
  /** @type {((now: number) => void)[]} */ let frames = [];
  /** @type {(() => void)[]} */ let bodies = [];
  let served = 0;
  Object.assign(g, {
    location: { search: "" },
    addEventListener: () => {},
    requestAnimationFrame: (/** @type {any} */ f) => frames.push(f),
    fetch: async (/** @type {string} */ url) => {
      if (url.endsWith("/start")) return { status: 204 };
      const bytes = wire(10 * served, 10 * ++served);
      return { status: 200, arrayBuffer: () => new Promise((done) => bodies.push(() => done(bytes))) };
    },
  });
  const error = console.error;
  console.error = (/** @type {any} */ e) => logged.push(e);
  const ctx = { createImageData: (/** @type {number} */ w, /** @type {number} */ h) => ({ data: new Uint8ClampedArray(4 * w * h) }), putImageData: () => {} };
  const canvas = /** @type {any} */ ({ width: 0, height: 0, getContext: () => ctx, addEventListener: () => {} });
  /** @type {number[]} */ const keys = [];
  let calls = 0;
  const scene = (/** @type {any} */ _scr, /** @type {any} */ _L, /** @type {Tape} */ data) => {
    if (calls++ === 0) throw new Error("once");
    keys.push(/** @type {Chunk} */ (data.key).t0);
  };
  try {
    const view = live({ canvas, scene, perSecond: 10, ahead: 2 }); // 10 units a second, 2 s ahead
    let now = performance.now();
    for (let k = 0; k < 40; k++) { // frames 250 ms apart, each before the bodies asked for come
      const due = frames;
      frames = [];
      for (const f of due) f((now += 250));
      const come = bodies;
      bodies = [];
      for (const b of come) b();
      await new Promise((r) => setImmediate(r));
    }
    assert.ok(view.t > 60, `the clock ran on (t ${view.t}), every chunk kept`);
    assert.deepEqual([...new Set(keys)].slice(0, 6), [0, 10, 20, 30, 40, 50]);
    assert.equal(logged.length, 1); // the error told once, the frames going on
  } finally {
    console.error = error;
    for (const name of ["location", "addEventListener", "requestAnimationFrame", "fetch"]) g[name] = saved[name];
  }
});

test("a chunk the page cannot read is told on the status line, not dropped in silence", async () => {
  // Python's json writes NaN, which JSON has not: the page's parser refuses the header
  const g = /** @type {any} */ (globalThis), saved = { ...g }, logged = /** @type {any[]} */ ([]);
  /** @type {((now: number) => void)[]} */ let frames = [];
  let served = 0;
  const head = new TextEncoder().encode('{"t0":0,"t1":0,"key":true,"meta":{"score":NaN},"arrays":[]}');
  const bytes = new ArrayBuffer((4 + head.length + 7) & ~7);
  new DataView(bytes).setUint32(0, head.length, true);
  new Uint8Array(bytes, 4).set(head);
  Object.assign(g, {
    location: { search: "" },
    addEventListener: () => {},
    requestAnimationFrame: (/** @type {any} */ f) => frames.push(f),
    fetch: async (/** @type {string} */ url) => {
      if (url.endsWith("/start") || served++) return { status: 204 }; // one chunk, then the end
      return { status: 200, arrayBuffer: async () => bytes };
    },
  });
  const error = console.error;
  console.error = (/** @type {any} */ e) => logged.push(e);
  const ctx = { createImageData: (/** @type {number} */ w, /** @type {number} */ h) => ({ data: new Uint8ClampedArray(4 * w * h) }), putImageData: () => {} };
  const canvas = /** @type {any} */ ({ width: 0, height: 0, getContext: () => ctx, addEventListener: () => {} });
  let drawn = 0;
  try {
    const view = live({ canvas, scene: () => void drawn++, perSecond: 10 });
    let now = performance.now();
    for (let k = 0; k < 8; k++) {
      const due = frames;
      frames = [];
      for (const f of due) f((now += 250));
      await new Promise((r) => setImmediate(r));
    }
    assert.match(view.unreadable, /^A CHUNK COULD NOT BE READ: /);
    assert.ok(Number.isNaN(view.t) && drawn === 0, "nothing played, the reason on screen");
    assert.equal(logged.length, 1); // told once in the console
  } finally {
    console.error = error;
    for (const name of ["location", "addEventListener", "requestAnimationFrame", "fetch"]) g[name] = saved[name];
  }
});
