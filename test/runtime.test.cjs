const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');

function createHarness(initialText = '', initialCaret = initialText.length) {
  const winListeners = new Map();
  const docListeners = new Map();
  const dispatchedCommands = [];
  let draft = initialText;
  let draftRev = 1;
  let caretStart = initialCaret;
  let caretEnd = initialCaret;
  let menuOpen = false;
  let composingAttr = false;

  const INSERT_LINE_BREAK = { type: 'INSERT_LINE_BREAK_COMMAND' };
  const KEY_ENTER = { type: 'KEY_ENTER_COMMAND' };

  const lexicalEditor = {
    _commands: new Map([
      [INSERT_LINE_BREAK, true],
      [KEY_ENTER, true],
    ]),
    getRootElement: () => editable,
    dispatchCommand(cmd, payload) {
      dispatchedCommands.push({ type: cmd.type, payload });
      return true;
    },
  };

  function buildChildNodesFromDraft(text) {
    return text.split('\n').map((line) => {
      const children = [];
      let buf = '';
      for (let i = 0; i < line.length; i += 1) {
        if (line[i] === '\uFFFC') {
          if (buf) {
            children.push({ nodeType: 3, nodeValue: buf });
            buf = '';
          }
          children.push({
            nodeType: 1,
            tagName: 'SPAN',
            getAttribute: (k) => (k === 'contenteditable' ? 'false' : null),
            childNodes: [{ nodeType: 3, nodeValue: 'chip-label' }],
          });
        } else {
          buf += line[i];
        }
      }
      if (buf) children.push({ nodeType: 3, nodeValue: buf });
      if (children.length === 0) {
        const br = { nodeType: 1, tagName: 'BR', parentNode: null };
        const p = { nodeType: 1, tagName: 'P', childNodes: [br] };
        br.parentNode = p;
        return p;
      }
      return { nodeType: 1, tagName: 'P', childNodes: children };
    });
  }

  const card = {
    contains: (el) => el === editable || el === anchor,
  };

  const editable = {
    __lexicalEditor: lexicalEditor,
    get childNodes() {
      return buildChildNodesFromDraft(draft);
    },
    hasAttribute: (k) => (k === 'data-composer-input' ? true : k === 'data-composer-composing' ? composingAttr : false),
    getAttribute: () => null,
    closest: (sel) => (sel.includes('contenteditable') ? editable : sel.includes('data-composer-card') ? card : null),
  };

  const anchor = {
    closest: (sel) => (sel.includes('data-composer-card') ? card : null),
  };

  const add = (map) => (type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const remove = (map) => (type, fn) => {
    map.get(type)?.delete(fn);
  };

  const menuEl = { hidden: false };

  const mockWindow = {
    addEventListener: add(winListeners),
    removeEventListener: remove(winListeners),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    __ModuleLoader__: {
      load(def) {
        mockWindow.__loaded = def;
      },
    },
  };

  const mockDocument = {
    addEventListener: add(docListeners),
    removeEventListener: remove(docListeners),
    querySelectorAll: () => (menuOpen ? [menuEl] : []),
    querySelector: () => (menuOpen ? menuEl : null),
  };

  const cleanups = [];
  const React = {
    useRef: (init) => ({ current: init }),
    useEffect: (fn) => {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
    createElement: (tag, props) => {
      if (props && props.ref) props.ref.current = anchor;
      return { tag, props };
    },
  };

  const sandbox = {
    window: mockWindow,
    document: mockDocument,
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

  let registeredComp = null;
  const plugin = mockWindow.__loaded.factory((id) => {
    if (id === 'react') return React;
    throw new Error(`unexpected require: ${id}`);
  });
  plugin.apply({
    slots: {
      inject: (_slot, cb) => cb(),
      register: (_opts, comp) => {
        registeredComp = comp;
      },
    },
  });

  const inputActions = {
    captureInsertion: () => ({ start: caretStart, end: caretEnd, draftRev }),
    insertText: (text, span) => {
      if (span.draftRev !== draftRev) return false;
      draft = draft.slice(0, span.start) + text + draft.slice(span.end);
      caretStart = span.start + text.length;
      caretEnd = caretStart;
      draftRev += 1;
      return true;
    },
  };

  registeredComp({
    useInput: (sel) => sel({ draft, draftRev, phase: 'plain', occurrences: [] }),
    inputActions,
  });

  function pressKey(opts) {
    let prevented = false;
    let stopped = false;
    const ev = {
      key: opts.key,
      code: opts.code || '',
      shiftKey: !!opts.shiftKey,
      ctrlKey: !!opts.ctrlKey,
      metaKey: !!opts.metaKey,
      altKey: !!opts.altKey,
      repeat: !!opts.repeat,
      isComposing: !!opts.isComposing,
      keyCode: opts.keyCode || 0,
      target: editable,
      get defaultPrevented() { return prevented; },
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
    };
    for (const fn of winListeners.get('keydown') || []) {
      fn(ev);
    }
    return { prevented, stopped };
  }

  return {
    pressKey,
    getDraft: () => draft,
    getCaret: () => caretStart,
    setState: (t, c = t.length) => { draft = t; caretStart = c; caretEnd = c; draftRev += 1; },
    setMenuOpen: (v) => { menuOpen = v; },
    setComposingAttr: (v) => { composingAttr = v; },
    fireCompositionEnd: () => { for (const fn of docListeners.get('compositionend') || []) fn({}); },
    dispatchedCommands,
    listenerCounts: () => ({
      winKeydown: (winListeners.get('keydown') || new Set()).size,
      docCompEnd: (docListeners.get('compositionend') || new Set()).size,
      docBeforeInput: (docListeners.get('beforeinput') || new Set()).size,
    }),
    unmount: () => { for (const c of cleanups) c(); },
  };
}

test('runtime: bare Enter inserts newline on plain text; Shift+Enter stays native', () => {
  const h = createHarness('hello');
  const r1 = h.pressKey({ key: 'Enter' });
  assert.equal(r1.prevented, true);
  assert.equal(h.dispatchedCommands.length, 1);
  assert.equal(h.dispatchedCommands[0].type, 'INSERT_LINE_BREAK_COMMAND');

  h.setState('1. item');
  const r2 = h.pressKey({ key: 'Enter', shiftKey: true });
  assert.equal(r2.prevented, false);
  assert.equal(h.getDraft(), '1. item');
  h.unmount();
});

test('runtime: Ctrl+Enter submits non-empty draft, ignores repeat, yields empty draft', () => {
  const h = createHarness('1. send me');
  const r1 = h.pressKey({ key: 'Enter', ctrlKey: true });
  assert.equal(r1.prevented, true);
  assert.equal(h.dispatchedCommands.at(-1).type, 'KEY_ENTER_COMMAND');

  const rRepeat = h.pressKey({ key: 'Enter', ctrlKey: true, repeat: true });
  assert.equal(rRepeat.prevented, true);
  assert.equal(h.dispatchedCommands.length, 1);

  h.setState('   ');
  const rEmpty = h.pressKey({ key: 'Enter', ctrlKey: true });
  assert.equal(rEmpty.prevented, false);
  h.unmount();
});

test('runtime: open slash/reference menu always receives Enter untouched', () => {
  const h = createHarness('1. /gril');
  h.setMenuOpen(true);
  const r = h.pressKey({ key: 'Enter' });
  assert.equal(r.prevented, false);
  assert.equal(r.stopped, false);
  assert.equal(h.getDraft(), '1. /gril');
  h.unmount();
});

test('runtime: @ file/folder chip in ordered list continues to next number on Enter', () => {
  const h = createHarness('1. /grill-me\n2. /grill-with-docs\n3. \uFFFC');
  const r = h.pressKey({ key: 'Enter' });
  assert.equal(r.prevented, true);
  assert.equal(h.getDraft(), '1. /grill-me\n2. /grill-with-docs\n3. \uFFFC\n4. ');
  h.unmount();
});

test('runtime: IME composition guards block interception', () => {
  const h = createHarness('1. 中文');
  assert.equal(h.pressKey({ key: 'Enter', isComposing: true }).prevented, false);
  assert.equal(h.pressKey({ key: 'Enter', keyCode: 229 }).prevented, false);

  h.setComposingAttr(true);
  assert.equal(h.pressKey({ key: 'Enter' }).prevented, false);
  h.setComposingAttr(false);

  h.fireCompositionEnd();
  assert.equal(h.pressKey({ key: 'Enter' }).prevented, false);
  h.unmount();
});

test('runtime: Backspace on empty 2. returns cleanly to end of line 1 in one press', () => {
  const h = createHarness('1. abc\n2. ');
  const r = h.pressKey({ key: 'Backspace' });
  assert.equal(r.prevented, true);
  assert.equal(h.getDraft(), '1. abc');
  assert.equal(h.getCaret(), '1. abc'.length);
  h.unmount();
});

test('runtime: unmount removes all window and document listeners', () => {
  const h = createHarness('1. a');
  assert.deepEqual(h.listenerCounts(), { winKeydown: 1, docCompEnd: 1, docBeforeInput: 1 });
  h.unmount();
  assert.deepEqual(h.listenerCounts(), { winKeydown: 0, docCompEnd: 0, docBeforeInput: 0 });
});
