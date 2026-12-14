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
  applyTextEditsPure,
  computeRenumberEdits,
  planEnter,
  planBackspace,
  planTab,
  planToggle,
} = sandbox.__DSH_COMPOSER_PLUS_PURE__;

function applyPlan(text, edits) {
  assert.ok(edits && edits.length > 0, 'expected non-empty edits');
  let cur = text;
  let caret = 0;
  for (const e of edits) {
    cur = cur.slice(0, e.start) + e.text + cur.slice(e.end);
    caret = e.start + e.text.length;
  }
  return { text: cur, caret };
}

test('Enter continues ordered list at end', () => {
  const src = '1. hello';
  const res = applyPlan(src, planEnter(src, src.length, src.length));
  assert.equal(res.text, '1. hello\n2. ');
  assert.equal(res.caret, res.text.length);
});

test('Enter in middle of ordered list inserts item and renumbers tail while parking caret on new item', () => {
  const src = '1. first\n2. second\n3. third';
  const caretPos = '1. first'.length;
  const res = applyPlan(src, planEnter(src, caretPos, caretPos));
  assert.equal(res.text, '1. first\n2. \n3. second\n4. third');
  assert.equal(res.caret, '1. first\n2. '.length);
});

test('Enter on empty ordered item allows empty item and continues list', () => {
  const src = '1. ';
  const res = applyPlan(src, planEnter(src, src.length, src.length));
  assert.equal(res.text, '1. \n2. ');
  assert.equal(res.caret, res.text.length);

  const mid = '1. first\n2. \n3. third';
  const caretPos = '1. first\n2. '.length;
  const resMid = applyPlan(mid, planEnter(mid, caretPos, caretPos));
  assert.equal(resMid.text, '1. first\n2. \n3. \n4. third');
  assert.equal(resMid.caret, '1. first\n2. \n3. '.length);
});

test('Enter continues bullet and task lists including empty ones', () => {
  const b = '- alpha';
  assert.equal(applyPlan(b, planEnter(b, b.length, b.length)).text, '- alpha\n- ');

  const t = '- [x] done';
  assert.equal(applyPlan(t, planEnter(t, t.length, t.length)).text, '- [x] done\n- [ ] ');

  const emptyTask = '- [ ] ';
  assert.equal(applyPlan(emptyTask, planEnter(emptyTask, emptyTask.length, emptyTask.length)).text, '- [ ] \n- [ ] ');
});

test('Tab indents and renumbers sublist; Shift+Tab outdents and merges back', () => {
  const src = '1. a\n2. b\n3. c';
  const line2Pos = '1. a\n2. b'.length;
  const indented = applyPlan(src, planTab(src, line2Pos, line2Pos, 1));
  assert.equal(indented.text, '1. a\n  1. b\n2. c');

  const outdented = applyPlan(indented.text, planTab(indented.text, '1. a\n  1. b'.length, '1. a\n  1. b'.length, -1));
  assert.equal(outdented.text, '1. a\n2. b\n3. c');
});

test('Backspace right after marker promotes nested or removes top-level', () => {
  const nested = '1. a\n  1. b\n2. c';
  const posNested = '1. a\n  1. '.length;
  assert.equal(applyPlan(nested, planBackspace(nested, posNested, posNested)).text, '1. a\n2. b\n3. c');

  const top = '1. a\n2. b';
  const posTop = '1. '.length;
  assert.equal(applyPlan(top, planBackspace(top, posTop, posTop)).text, 'a\n1. b');
});

test('Toggle ordered and unordered lists on single and multiple lines', () => {
  const src = 'alpha\nbeta';
  const ordered = applyPlan(src, planToggle(src, 0, src.length, 'ordered'));
  assert.equal(ordered.text, '1. alpha\n2. beta');

  const toggledOff = applyPlan(ordered.text, planToggle(ordered.text, 0, ordered.text.length, 'ordered'));
  assert.equal(toggledOff.text, 'alpha\nbeta');

  const bulleted = applyPlan(src, planToggle(src, 0, src.length, 'bullet'));
  assert.equal(bulleted.text, '- alpha\n- beta');
});

test('Fenced code blocks are completely immune to list operations and renumbering', () => {
  const src = '```\n10. log entry\n20. another\n```';
  const pos = '```\n10. log entry'.length;
  assert.equal(planEnter(src, pos, pos), null);
  assert.equal(planTab(src, pos, pos, 1), null);
  assert.equal(planBackspace(src, '```\n10. '.length, '```\n10. '.length), null);
  assert.equal(planToggle(src, pos, pos, 'ordered'), null);
  assert.equal(computeRenumberEdits(src).length, 0);
});
