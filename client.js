/**
 * dsh-composer-plus:
 * - Enter -> newline, Ctrl/Cmd+Enter -> send (aligned with Send button)
 * - Typora-like Markdown list editing (1., -, *, - [ ]) with auto-continue,
 *   auto-renumber, Tab/Shift+Tab indent, Backspace marker removal/promotion,
 *   and Ctrl/Cmd+Shift+7/8 list toggles.
 * - Pure client-side, zero UI chrome, zero Host/agent context overhead.
 */
(function () {
  const INDENT_UNIT = '  ';
  const ORDERED_RE = /^([ \t]*)(\d+)([.)])([ \t]+)(.*)$/;
  const TASK_RE = /^([ \t]*)([-*+])([ \t]+\[[ xX]\][ \t]+)(.*)$/;
  const BULLET_RE = /^([ \t]*)([-*+])([ \t]+)(.*)$/;
  const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;

  function parseLine(line) {
    let m = ORDERED_RE.exec(line);
    if (m) {
      const [, indent, numStr, delim, space, content] = m;
      const marker = numStr + delim + space;
      return {
        kind: 'ordered',
        indent,
        num: Number(numStr),
        delim,
        space,
        marker,
        prefixLen: indent.length + marker.length,
        content,
      };
    }
    m = TASK_RE.exec(line);
    if (m) {
      const [, indent, bullet, rest, content] = m;
      const marker = bullet + rest;
      return {
        kind: 'task',
        indent,
        bullet,
        marker,
        prefixLen: indent.length + marker.length,
        content,
      };
    }
    m = BULLET_RE.exec(line);
    if (m) {
      const [, indent, bullet, space, content] = m;
      const marker = bullet + space;
      return {
        kind: 'bullet',
        indent,
        bullet,
        space,
        marker,
        prefixLen: indent.length + marker.length,
        content,
      };
    }
    return null;
  }

  function computeFenceMask(lines) {
    const mask = new Array(lines.length).fill(false);
    let fenceChar = null;
    let fenceLen = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (fenceChar === null) {
        const m = FENCE_OPEN_RE.exec(line);
        if (m) {
          fenceChar = m[1][0];
          fenceLen = m[1].length;
          mask[i] = true;
        }
      } else {
        mask[i] = true;
        const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
        if (closeRe.test(line)) {
          fenceChar = null;
          fenceLen = 0;
        }
      }
    }
    return mask;
  }

  function lineOffsets(text) {
    const lines = text.split('\n');
    const starts = new Array(lines.length);
    let pos = 0;
    for (let i = 0; i < lines.length; i += 1) {
      starts[i] = pos;
      pos += lines[i].length + 1;
    }
    return { lines, starts };
  }

  function lineIndexAt(starts, offset) {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function indentWidth(indent) {
    let w = 0;
    for (let i = 0; i < indent.length; i += 1) {
      w += indent[i] === '\t' ? 2 : 1;
    }
    return w;
  }

  function computeRenumberEdits(text) {
    const { lines, starts } = lineOffsets(text);
    const inFence = computeFenceMask(lines);
    /** @type {Array<{ start: number, end: number, text: string }>} */
    const edits = [];
    // Stack of active ordered-list levels: { width, nextNum, delim }
    const stack = [];

    for (let i = 0; i < lines.length; i += 1) {
      if (inFence[i]) {
        stack.length = 0;
        continue;
      }
      const line = lines[i];
      if (line.trim() === '') {
        stack.length = 0;
        continue;
      }
      const parsed = parseLine(line);
      if (!parsed) {
        stack.length = 0;
        continue;
      }
      const w = indentWidth(parsed.indent);
      while (stack.length > 0 && stack[stack.length - 1].width > w) {
        stack.pop();
      }
      if (parsed.kind !== 'ordered') {
        if (stack.length > 0 && stack[stack.length - 1].width === w) {
          stack.pop();
        }
        continue;
      }
      const top = stack[stack.length - 1];
      if (top && top.width === w) {
        const expected = top.nextNum;
        top.nextNum += 1;
        if (parsed.num !== expected) {
          const numStart = starts[i] + parsed.indent.length;
          const numEnd = numStart + String(parsed.num).length;
          edits.push({ start: numStart, end: numEnd, text: String(expected) });
        }
      } else {
        stack.push({ width: w, nextNum: 2, delim: parsed.delim });
        if (parsed.num !== 1) {
          const numStart = starts[i] + parsed.indent.length;
          const numEnd = numStart + String(parsed.num).length;
          edits.push({ start: numStart, end: numEnd, text: '1' });
        }
      }
    }
    return edits;
  }

  function applyTextEditsPure(text, edits) {
    let out = text;
    const sorted = [...edits].sort((a, b) => b.start - a.start);
    for (const e of sorted) {
      out = out.slice(0, e.start) + e.text + out.slice(e.end);
    }
    return out;
  }

  function withTrailingRenumber(text, primaryEdit) {
    const afterPrimary = text.slice(0, primaryEdit.start) + primaryEdit.text + text.slice(primaryEdit.end);
    const caretAfterPrimary = primaryEdit.start + primaryEdit.text.length;
    const renumEdits = computeRenumberEdits(afterPrimary);
    // Keep only renumber edits strictly after caretAfterPrimary so primaryEdit stays caret-owning last.
    const trailing = renumEdits
      .filter((e) => e.start >= caretAfterPrimary)
      .sort((a, b) => b.start - a.start);

    // Map trailing edits back to original text coordinates so we can apply them BEFORE primaryEdit.
    const delta = primaryEdit.text.length - (primaryEdit.end - primaryEdit.start);
    const preEdits = trailing.map((e) => ({
      start: e.start - delta,
      end: e.end - delta,
      text: e.text,
    }));
    return [...preEdits, primaryEdit];
  }

  function planEnter(text, start, end) {
    const { lines, starts } = lineOffsets(text);
    const inFence = computeFenceMask(lines);
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const lineIdx = lineIndexAt(starts, lo);
    if (inFence[lineIdx]) return null;

    const line = lines[lineIdx];
    const parsed = parseLine(line);
    if (!parsed) return null;

    const lineStart = starts[lineIdx];
    const lineEnd = lineStart + line.length;
    const prefixEnd = lineStart + parsed.prefixLen;

    // Caret before marker: let plain newline happen
    if (lo < prefixEnd) return null;

    // Empty list item -> exit list by clearing marker
    if (parsed.content.trim() === '' && hi <= lineEnd) {
      const primary = { start: lineStart, end: lineEnd, text: '' };
      return withTrailingRenumber(text, primary);
    }

    // Continue list
    let nextPrefix;
    if (parsed.kind === 'ordered') {
      nextPrefix = `${parsed.indent}${parsed.num + 1}${parsed.delim} `;
    } else if (parsed.kind === 'task') {
      nextPrefix = `${parsed.indent}${parsed.bullet} [ ] `;
    } else {
      nextPrefix = `${parsed.indent}${parsed.bullet} `;
    }

    const primary = { start: lo, end: hi, text: `\n${nextPrefix}` };
    return withTrailingRenumber(text, primary);
  }

  function planBackspace(text, start, end) {
    if (start !== end) return null;
    const { lines, starts } = lineOffsets(text);
    const inFence = computeFenceMask(lines);
    const lineIdx = lineIndexAt(starts, start);
    if (inFence[lineIdx]) return null;

    const line = lines[lineIdx];
    const parsed = parseLine(line);
    if (!parsed) return null;

    const lineStart = starts[lineIdx];
    const prefixEnd = lineStart + parsed.prefixLen;
    if (start !== prefixEnd) return null;

    // Nested list -> promote by one indent level
    if (parsed.indent.length > 0) {
      const removeLen = parsed.indent.startsWith('\t') ? 1 : Math.min(INDENT_UNIT.length, parsed.indent.length);
      const primary = { start: lineStart, end: lineStart + removeLen, text: '' };
      return withTrailingRenumber(text, primary);
    }

    // Top-level list -> remove marker
    const primary = { start: lineStart, end: prefixEnd, text: '' };
    return withTrailingRenumber(text, primary);
  }

  function planTab(text, start, end, delta) {
    const { lines, starts } = lineOffsets(text);
    const inFence = computeFenceMask(lines);
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const firstIdx = lineIndexAt(starts, lo);
    const lastIdx = lineIndexAt(starts, hi > lo && text[hi - 1] === '\n' ? hi - 1 : hi);

    // Only intercept if at least one selected non-fence line is a list item
    let hasList = false;
    for (let i = firstIdx; i <= lastIdx; i += 1) {
      if (!inFence[i] && parseLine(lines[i])) {
        hasList = true;
        break;
      }
    }
    if (!hasList) return null;

    const edits = [];
    for (let i = lastIdx; i >= firstIdx; i -= 1) {
      if (inFence[i] || !parseLine(lines[i])) continue;
      const lineStart = starts[i];
      if (delta > 0) {
        edits.push({ start: lineStart, end: lineStart, text: INDENT_UNIT });
      } else {
        const line = lines[i];
        const removeLen = line.startsWith('\t') ? 1 : line.startsWith(INDENT_UNIT) ? INDENT_UNIT.length : line.startsWith(' ') ? 1 : 0;
        if (removeLen > 0) {
          edits.push({ start: lineStart, end: lineStart + removeLen, text: '' });
        }
      }
    }
    if (edits.length === 0) return null;

    // Apply edits to compute full renumber; return as single span covering modified block + renumbered tail
    const afterIndent = applyTextEditsPure(text, edits);
    const renum = computeRenumberEdits(afterIndent);
    if (renum.length === 0) return edits;

    const finalText = applyTextEditsPure(afterIndent, renum);
    const blockStart = starts[firstIdx];
    let diffEndOld = text.length;
    let diffEndNew = finalText.length;
    while (diffEndOld > blockStart && diffEndNew > blockStart && text[diffEndOld - 1] === finalText[diffEndNew - 1]) {
      diffEndOld -= 1;
      diffEndNew -= 1;
    }
    return [{ start: blockStart, end: diffEndOld, text: finalText.slice(blockStart, diffEndNew) }];
  }

  function planToggle(text, start, end, targetKind) {
    const { lines, starts } = lineOffsets(text);
    const inFence = computeFenceMask(lines);
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    const firstIdx = lineIndexAt(starts, lo);
    const lastIdx = lineIndexAt(starts, hi > lo && text[hi - 1] === '\n' ? hi - 1 : hi);

    const active = [];
    for (let i = firstIdx; i <= lastIdx; i += 1) {
      if (!inFence[i]) active.push(i);
    }
    if (active.length === 0) return null;

    const allMatch = active.every((i) => {
      const p = parseLine(lines[i]);
      return p !== null && p.kind === targetKind;
    });

    const newLines = lines.slice();
    let seq = 1;
    for (const i of active) {
      const line = lines[i];
      const p = parseLine(line);
      if (allMatch) {
        newLines[i] = p.indent + p.content;
      } else {
        const indent = p ? p.indent : (/^[ \t]*/.exec(line)?.[0] ?? '');
        const body = p ? p.content : line.slice(indent.length);
        if (targetKind === 'ordered') {
          newLines[i] = `${indent}${seq}. ${body}`;
          seq += 1;
        } else {
          newLines[i] = `${indent}- ${body}`;
        }
      }
    }

    const afterToggle = newLines.join('\n');
    const renum = computeRenumberEdits(afterToggle);
    const finalText = applyTextEditsPure(afterToggle, renum);
    if (finalText === text) return null;

    const blockStart = starts[firstIdx];
    let diffEndOld = text.length;
    let diffEndNew = finalText.length;
    while (diffEndOld > blockStart && diffEndNew > blockStart && text[diffEndOld - 1] === finalText[diffEndNew - 1]) {
      diffEndOld -= 1;
      diffEndNew -= 1;
    }
    return [{ start: blockStart, end: diffEndOld, text: finalText.slice(blockStart, diffEndNew) }];
  }

  // Export pure helpers for unit tests
  const PureAPI = {
    parseLine,
    computeFenceMask,
    computeRenumberEdits,
    applyTextEditsPure,
    planEnter,
    planBackspace,
    planTab,
    planToggle,
  };
  if (typeof globalThis !== 'undefined' && globalThis.__DSH_COMPOSER_PLUS_TEST__) {
    globalThis.__DSH_COMPOSER_PLUS_PURE__ = PureAPI;
  }

  if (typeof window === 'undefined' || !window.__ModuleLoader__) return;

  const DRIVER_SYM = Symbol.for('dsh.composer-plus.driver');
  const commandCache = new WeakMap();

  function getLexicalEditor(editable) {
    const editor = editable && editable.__lexicalEditor;
    if (!editor || typeof editor.dispatchCommand !== 'function') return null;
    if (typeof editor.getRootElement === 'function' && editor.getRootElement() !== editable) {
      return null;
    }
    return editor;
  }

  function findLexicalCommand(editor, type) {
    let map = commandCache.get(editor);
    if (!map) {
      map = new Map();
      commandCache.set(editor, map);
    }
    if (map.has(type)) return map.get(type);
    const commands = editor._commands;
    if (commands && typeof commands.keys === 'function') {
      for (const cmd of commands.keys()) {
        if (cmd && cmd.type === type) {
          map.set(type, cmd);
          return cmd;
        }
      }
    }
    return null;
  }

  function detectTextOf(editable) {
    const blocks = [];
    const children = editable.childNodes;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child.nodeType === 3) {
        blocks.push(child.nodeValue || '');
        continue;
      }
      if (child.nodeType !== 1) continue;
      let buf = '';
      const walk = (node) => {
        if (node.nodeType === 3) {
          buf += node.nodeValue || '';
          return;
        }
        if (node.nodeType !== 1) return;
        if (node.tagName === 'BR') {
          // Ignore trailing sentinel <br> inside an empty paragraph
          if (node.parentNode === child && child.childNodes.length === 1) return;
          buf += '\n';
          return;
        }
        if (node.getAttribute && node.getAttribute('contenteditable') === 'false') {
          buf += '\uFFFC';
          return;
        }
        for (let j = 0; j < node.childNodes.length; j += 1) {
          walk(node.childNodes[j]);
        }
      };
      walk(child);
      blocks.push(buf);
    }
    return blocks.join('\n');
  }

  function getOpenTriggerMenu() {
    const menus = document.querySelectorAll('[data-trigger-menu], [role="listbox"]:not([hidden])');
    for (const el of menus) {
      const style = window.getComputedStyle(el);
      if (style.display !== 'none' && style.visibility !== 'hidden') return el;
    }
    if (document.querySelector('[id^="dsh-slash-option-"]')) return true;
    return null;
  }

  function isAccelerated(e) {
    return e.ctrlKey || e.metaKey;
  }

  window.__ModuleLoader__.load({
    id: 'dsh-composer-plus',
    factory(require) {
      const React = require('react');
      const { useEffect, useRef } = React;

      function ComposerPlusDriver(slotProps) {
        const input = typeof slotProps.useInput === 'function' ? slotProps.useInput((s) => s) : null;
        const actions = slotProps.inputActions || null;

        const inputRef = useRef(input);
        const actionsRef = useRef(actions);
        const anchorRef = useRef(null);
        const undoUntilRef = useRef(0);
        const compEndUntilRef = useRef(0);
        const prevDraftRef = useRef(undefined);

        inputRef.current = input;
        actionsRef.current = actions;

        useEffect(() => {
          const anchor = anchorRef.current;
          const card = anchor && typeof anchor.closest === 'function'
            ? anchor.closest('[data-composer-card]')
            : null;
          const token = Symbol('driver');
          if (card) {
            if (card[DRIVER_SYM]) return undefined;
            card[DRIVER_SYM] = token;
          }

          const findEditable = (target) => {
            const el = target && typeof target.closest === 'function'
              ? target.closest('[data-composer-input][contenteditable="true"], [contenteditable="true"]')
              : null;
            if (!el) return null;
            if (card && !card.contains(el)) return null;
            if (!el.hasAttribute('data-composer-input') && !el.closest('[data-composer-card]')) return null;
            return el;
          };

          const applyEdits = (edits) => {
            const act = actionsRef.current;
            if (!act || typeof act.insertText !== 'function' || typeof act.captureInsertion !== 'function') {
              return false;
            }
            let any = false;
            for (const ed of edits) {
              const span = act.captureInsertion();
              if (!span) break;
              const ok = act.insertText(ed.text, {
                start: ed.start,
                end: ed.end,
                draftRev: span.draftRev,
              });
              if (!ok) break;
              any = true;
            }
            return any;
          };

          const onCompositionEnd = () => {
            compEndUntilRef.current = Date.now() + 10;
          };

          const onBeforeInput = (e) => {
            if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
              undoUntilRef.current = Date.now() + 1500;
            }
          };

          const onKeyDown = (e) => {
            if (e.defaultPrevented) return;
            const editable = findEditable(e.target);
            if (!editable) return;

            // Track undo/redo chords
            const lower = typeof e.key === 'string' ? e.key.toLowerCase() : '';
            if (isAccelerated(e) && !e.altKey && (lower === 'z' || lower === 'y')) {
              undoUntilRef.current = Date.now() + 1500;
              return;
            }

            // IME composition guard
            if (
              e.isComposing
              || e.keyCode === 229
              || editable.hasAttribute('data-composer-composing')
              || Date.now() < compEndUntilRef.current
            ) {
              return;
            }

            const state = inputRef.current;
            const act = actionsRef.current;
            const menu = getOpenTriggerMenu();

            // 1. Ctrl/Cmd+Enter -> Submit (aligned with Send button)
            if (e.key === 'Enter' && isAccelerated(e) && !e.shiftKey && !e.altKey) {
              if (e.repeat) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
              const draftText = state ? state.draft : detectTextOf(editable);
              if (!draftText || draftText.trim() === '') {
                // Empty draft: let host handle native accelerated queue flush
                return;
              }
              const editor = getLexicalEditor(editable);
              if (!editor) return;
              const enterCmd = findLexicalCommand(editor, 'KEY_ENTER_COMMAND');
              if (!enterCmd) return;
              const handled = editor.dispatchCommand(enterCmd, null);
              if (handled) {
                e.preventDefault();
                e.stopPropagation();
              }
              return;
            }

            // 2. Bare Enter / Shift+Enter -> List continuation or Newline
            if (e.key === 'Enter' && !isAccelerated(e) && !e.altKey) {
              if (menu) {
                // If an option is highlighted, let host pick it; otherwise block bare Enter from submitting
                const activeDesc = editable.getAttribute('aria-activedescendant');
                if (!activeDesc && !e.shiftKey) {
                  e.preventDefault();
                  e.stopPropagation();
                }
                return;
              }

              // Try list continuation when composer is in plain/claimed phase without atomic chips
              if (state && (state.phase === 'plain' || state.phase === 'claimed') && act) {
                const live = detectTextOf(editable);
                if (!live.includes('\uFFFC') && (!state.occurrences || state.occurrences.length === 0)) {
                  const span = act.captureInsertion();
                  if (span) {
                    const edits = planEnter(live, span.start, span.end);
                    if (edits && applyEdits(edits)) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                  }
                }
              }

              // Plain newline: fail-closed on bare Enter so it never accidentally submits
              if (!e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                const editor = getLexicalEditor(editable);
                if (editor) {
                  const brCmd = findLexicalCommand(editor, 'INSERT_LINE_BREAK_COMMAND');
                  if (brCmd) editor.dispatchCommand(brCmd, false);
                }
              }
              return;
            }

            if (menu) return;
            if (!state || (state.phase !== 'plain' && state.phase !== 'claimed') || !act) return;

            const live = detectTextOf(editable);
            if (live.includes('\uFFFC') || (state.occurrences && state.occurrences.length > 0)) return;

            // 3. Tab / Shift+Tab -> Indent / Outdent list
            if (e.key === 'Tab' && !isAccelerated(e) && !e.altKey) {
              const span = act.captureInsertion();
              if (!span) return;
              const edits = planTab(live, span.start, span.end, e.shiftKey ? -1 : 1);
              if (edits && applyEdits(edits)) {
                e.preventDefault();
                e.stopPropagation();
              }
              return;
            }

            // 4. Backspace right after list marker -> Promote / Remove marker
            if (e.key === 'Backspace' && !isAccelerated(e) && !e.altKey && !e.shiftKey) {
              const span = act.captureInsertion();
              if (!span) return;
              const edits = planBackspace(live, span.start, span.end);
              if (edits && applyEdits(edits)) {
                e.preventDefault();
                e.stopPropagation();
              }
              return;
            }

            // 5. Ctrl/Cmd+Shift+7 (ordered) / Ctrl/Cmd+Shift+8 (bullet)
            if (isAccelerated(e) && e.shiftKey && !e.altKey) {
              const is7 = e.code === 'Digit7' || e.code === 'Numpad7';
              const is8 = e.code === 'Digit8' || e.code === 'Numpad8';
              if (is7 || is8) {
                const span = act.captureInsertion();
                if (!span) return;
                const edits = planToggle(live, span.start, span.end, is7 ? 'ordered' : 'bullet');
                if (edits && applyEdits(edits)) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }
            }
          };

          window.addEventListener('keydown', onKeyDown, true);
          document.addEventListener('compositionend', onCompositionEnd, true);
          document.addEventListener('beforeinput', onBeforeInput, true);

          return () => {
            if (card && card[DRIVER_SYM] === token) delete card[DRIVER_SYM];
            window.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('compositionend', onCompositionEnd, true);
            document.removeEventListener('beforeinput', onBeforeInput, true);
          };
        }, []);

        // Auto-renumber after user edits (e.g. deleting a middle item), guarded against undo
        useEffect(() => {
          const prev = prevDraftRef.current;
          prevDraftRef.current = input ? input.draft : undefined;
          if (!input || input.phase !== 'plain') return;
          if (prev === undefined || prev === input.draft) return;
          if (Date.now() < undoUntilRef.current) return;
          if (input.occurrences && input.occurrences.length > 0) return;
          if (input.draft.includes('\uFFFC')) return;

          const renum = computeRenumberEdits(input.draft);
          if (renum.length === 0) return;

          const act = actionsRef.current;
          if (!act || typeof act.insertText !== 'function' || typeof act.captureInsertion !== 'function') {
            return;
          }
          const sorted = [...renum].sort((a, b) => b.start - a.start);
          for (const ed of sorted) {
            const span = act.captureInsertion();
            if (!span) break;
            if (!act.insertText(ed.text, { start: ed.start, end: ed.end, draftRev: span.draftRev })) {
              break;
            }
          }
        }, [input ? input.draft : undefined, input ? input.phase : undefined]);

        // Zero-width hidden anchor inside composer card so we can scope to our own card
        return React.createElement('span', {
          ref: anchorRef,
          'data-composer-plus-anchor': '',
          style: { display: 'none' },
        });
      }

      return {
        inject: ['slots'],
        apply(ctx) {
          ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
            name: 'conversation.input.left',
            id: 'dsh-composer-plus',
            order: 99,
          }, ComposerPlusDriver));
        },
      };
    },
  });
})();
