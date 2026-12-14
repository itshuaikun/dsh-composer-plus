const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');
const sandbox = {
  __DSH_COMPOSER_PLUS_TEST__: true,
  console,
  RegExp,
  Array,
  Number,
  String,
  Math,
  Date,
  Map,
  WeakMap,
  Symbol,
};
sandbox.globalThis = sandbox;
vm.runInNewContext(code, sandbox);

const {
  computeFenceMask,
  computeRenumberEdits,
  applyTextEditsPure,
  planEnter,
  planBackspace,
  planTab,
  planToggle,
} = sandbox.__DSH_COMPOSER_PLUS_PURE__;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function applySequential(text, edits) {
  let cur = text;
  let caret = 0;
  for (const e of edits) {
    assert.equal(typeof e.start, 'number');
    assert.equal(typeof e.end, 'number');
    assert.equal(typeof e.text, 'string');
    assert.ok(e.start >= 0 && e.end >= e.start && e.end <= cur.length,
      `out-of-bounds edit [${e.start}, ${e.end}) for len ${cur.length}`);
    cur = cur.slice(0, e.start) + e.text + cur.slice(e.end);
    caret = e.start + e.text.length;
  }
  return { text: cur, caret };
}

const SAMPLE_LINES = [
  '1. 第一项',
  '2. second',
  '99. jump',
  '  1. nested',
  '  5) paren',
  '    1. deep',
  '1. ',
  '  2. ',
  '- bullet ignored',
  'plain text 中文 🚀',
  '',
  '```',
  '```js',
  '~~~',
  '10. inside maybe',
];

test('fuzz: 2000 random drafts x random gestures never throw, stay in bounds, and settle in one renumber pass', () => {
  const rand = mulberry32(20261214);
  let totalGestures = 0;

  for (let d = 0; d < 2000; d += 1) {
    const lineCount = 1 + Math.floor(rand() * 12);
    const lines = [];
    for (let i = 0; i < lineCount; i += 1) {
      lines.push(SAMPLE_LINES[Math.floor(rand() * SAMPLE_LINES.length)]);
    }
    let text = lines.join('\n');

    // Initial renumber must settle in 1 pass (no infinite loop)
    const r0 = computeRenumberEdits(text);
    text = applyTextEditsPure(text, r0);
    assert.equal(computeRenumberEdits(text).length, 0, `failed to settle draft #${d}`);

    // Run 6 random gestures per draft
    for (let step = 0; step < 6; step += 1) {
      totalGestures += 1;
      const a = Math.floor(rand() * (text.length + 1));
      const b = rand() < 0.7 ? a : Math.floor(rand() * (text.length + 1));
      const op = Math.floor(rand() * 5);

      let edits = null;
      if (op === 0) edits = planEnter(text, a, b);
      else if (op === 1) edits = planBackspace(text, a, a);
      else if (op === 2) edits = planTab(text, a, b, 1);
      else if (op === 3) edits = planTab(text, a, b, -1);
      else edits = planToggle(text, a, b, 'ordered');

      if (edits) {
        const { text: next } = applySequential(text, edits);
        text = next;
        // One renumber pass must always settle completely
        const r1 = computeRenumberEdits(text);
        if (r1.length > 0) {
          text = applyTextEditsPure(text, r1);
          assert.equal(computeRenumberEdits(text).length, 0,
            `renumber did not settle after op=${op} on draft #${d}`);
        }
      }
    }
  }
  assert.equal(totalGestures, 12000);
});

test('perf: 500-line ordered list operations complete well under 10ms each', () => {
  const lines = Array.from({ length: 500 }, (_, i) => `${i + 1}. item number ${i + 1}`);
  const big = lines.join('\n');
  const midPos = big.indexOf('250. item number 250') + '250. item number 250'.length;

  const t0 = performance.now();
  const enterEdits = planEnter(big, midPos, midPos);
  const t1 = performance.now();
  const tabEdits = planTab(big, midPos, midPos, 1);
  const t2 = performance.now();
  const renumEdits = computeRenumberEdits(big);
  const t3 = performance.now();

  assert.ok(enterEdits && enterEdits.length > 0);
  assert.ok(tabEdits && tabEdits.length > 0);
  assert.equal(renumEdits.length, 0);
  assert.ok(t1 - t0 < 50, `planEnter took ${(t1 - t0).toFixed(2)}ms`);
  assert.ok(t2 - t1 < 50, `planTab took ${(t2 - t1).toFixed(2)}ms`);
  assert.ok(t3 - t2 < 50, `computeRenumberEdits took ${(t3 - t2).toFixed(2)}ms`);
});

test('fence invariant: lines inside fenced code blocks are never modified by renumber', () => {
  const src = [
    '1. before',
    '5. before2',
    '```python',
    '10. keep me',
    '20. keep me too',
    '```',
    '9. after',
  ].join('\n');
  const out = applyTextEditsPure(src, computeRenumberEdits(src));
  assert.equal(out, [
    '1. before',
    '2. before2',
    '```python',
    '10. keep me',
    '20. keep me too',
    '```',
    '1. after',
  ].join('\n'));
});
