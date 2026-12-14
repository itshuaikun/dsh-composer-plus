# dsh-composer-plus

Lightweight, zero-overhead client-only plugin for the DeepSeek Harness (DSH) Web composer.

## Features

- **`Enter` → Newline, `Ctrl/Cmd+Enter` → Send**
  - Aligns `Ctrl/Cmd+Enter` with the Send button (honors DSH's busy-state Queue/Steer setting; empty draft preserves native accelerated queue flush).
  - IME-safe (composition + 10ms grace window) and `/` / `@` trigger-menu-safe.
- **Typora-like Markdown List Editing** (plain-text Markdown, 100% compatible with `@` chips, `/` commands, attachments, and Undo):
  - **Auto-continue & renumber**: `1. `, `- `, `* `, `- [ ] ` continue on `Enter`; inserting or deleting in the middle automatically renumbers subsequent ordered items.
  - **Exit on empty item**: pressing `Enter` on an empty list marker clears it cleanly.
  - **`Tab` / `Shift+Tab`**: indent/outdent by 2 spaces with automatic sublist renumbering.
  - **`Backspace` right after marker**: promotes nested items or removes top-level markers cleanly.
  - **`Ctrl/Cmd+Shift+7` / `Ctrl/Cmd+Shift+8`**: toggle ordered / unordered lists on the current line or selected lines.
  - **Code-fence aware**: never triggers inside ```` ``` ```` or `~~~` fenced code blocks.
- **Zero Agent Overhead**: Host entry (`index.js`) is a no-op — adds no tools, no prompt context, and no runtime cost.

## Test

```bash
npm test
```

## Install

```bash
dsh plugin --profile web add github:itshuaikun/dsh-composer-plus
```
