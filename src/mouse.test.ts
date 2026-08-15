import { expect, test } from "bun:test";

import { parseSgrMouseInput, type MouseRenderState } from "./mouse";

const state: MouseRenderState = {
  columns: 100,
  rows: 40,
  viewport: {
    width: 1000,
    height: 800,
  },
};

function parseViewportInput(input: string, renderState: MouseRenderState = state) {
  const { mouseEvents: _mouseEvents, ...result } = parseSgrMouseInput(input, renderState);
  return result;
}

test("parseSgrMouseInput maps released left click to viewport pixels", () => {
  expect(parseViewportInput("\x1b[<0;50;20m")).toEqual({
    clicks: [{ x: 495, y: 390 }],
    wheels: [],
    moves: [],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput maps clicks below a reserved row offset", () => {
  expect(parseViewportInput("\x1b[<0;50;21m", {
    ...state,
    rowOffset: 1,
  })).toEqual({
    clicks: [{ x: 495, y: 390 }],
    wheels: [],
    moves: [],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput ignores clicks outside the image grid", () => {
  expect(parseSgrMouseInput("\x1b[<0;101;20m", state).clicks).toEqual([]);
  expect(parseSgrMouseInput("\x1b[<0;50;41m", state).clicks).toEqual([]);
});

test("parseSgrMouseInput ignores non-left buttons", () => {
  expect(parseViewportInput("\x1b[<1;50;20m")).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput handles press and release in one chunk", () => {
  expect(parseViewportInput("\x1b[<0;50;20M\x1b[<0;50;20m")).toEqual({
    clicks: [{ x: 495, y: 390 }],
    wheels: [],
    moves: [],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput carries partial escape sequences across chunks", () => {
  const first = parseSgrMouseInput("\x1b[<0;50;", state);
  const { mouseEvents: _firstMouseEvents, ...firstViewport } = first;
  expect(firstViewport).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [],
    remainder: "\x1b[<0;50;",
  });

  expect(parseViewportInput(`${first.remainder}20m`)).toEqual({
    clicks: [{ x: 495, y: 390 }],
    wheels: [],
    moves: [],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput maps wheel events", () => {
  expect(parseViewportInput("\x1b[<64;50;20M\x1b[<65;50;20M")).toEqual({
    clicks: [],
    wheels: [
      { x: 495, y: 390, deltaX: 0, deltaY: -120 },
      { x: 495, y: 390, deltaX: 0, deltaY: 120 },
    ],
    moves: [],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput maps motion events to viewport pixels", () => {
  expect(parseViewportInput("\x1b[<35;50;20M")).toEqual({
    clicks: [],
    wheels: [],
    moves: [{ x: 495, y: 390, column: 50, row: 20 }],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput maps motion below a reserved row offset", () => {
  expect(parseViewportInput("\x1b[<35;50;21M", {
    ...state,
    rowOffset: 1,
  })).toEqual({
    clicks: [],
    wheels: [],
    moves: [{ x: 495, y: 390, column: 50, row: 20 }],
    keys: [],
    remainder: "",
  });
});

test("parseSgrMouseInput maps text and basic keys", () => {
  expect(parseViewportInput("a\t\r\x7f\x1b[A")).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [
      { kind: "text", text: "a" },
      { kind: "key", key: "Tab" },
      { kind: "key", key: "Enter" },
      { kind: "key", key: "Backspace" },
      { kind: "key", key: "ArrowUp" },
    ],
    remainder: "",
  });
});

test("parseSgrMouseInput coalesces a run of printable text into one key", () => {
  expect(parseViewportInput("hello")).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [{ kind: "text", text: "hello" }],
    remainder: "",
  });
});

test("parseSgrMouseInput flushes buffered text before a non-text key and starts a new run", () => {
  expect(parseViewportInput("ab\tcd")).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [
      { kind: "text", text: "ab" },
      { kind: "key", key: "Tab" },
      { kind: "text", text: "cd" },
    ],
    remainder: "",
  });
});

test("parseSgrMouseInput flushes buffered text before a mouse event", () => {
  expect(parseViewportInput("ab\x1b[<0;50;20m")).toEqual({
    clicks: [{ x: 495, y: 390 }],
    wheels: [],
    moves: [],
    keys: [{ kind: "text", text: "ab" }],
    remainder: "",
  });
});

test("parseSgrMouseInput flushes buffered text before carrying a partial escape across chunks", () => {
  const first = parseSgrMouseInput("ab\x1b[", state);
  const { mouseEvents: _firstMouseEvents, ...firstViewport } = first;
  expect(firstViewport).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [{ kind: "text", text: "ab" }],
    remainder: "\x1b[",
  });

  expect(parseViewportInput(`${first.remainder}A`)).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [{ kind: "key", key: "ArrowUp" }],
    remainder: "",
  });
});

test("parseSgrMouseInput carries partial key escape sequences across chunks", () => {
  const first = parseSgrMouseInput("\x1b[", state);
  const { mouseEvents: _firstMouseEvents, ...firstViewport } = first;
  expect(firstViewport).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [],
    remainder: "\x1b[",
  });

  expect(parseViewportInput(`${first.remainder}A`)).toEqual({
    clicks: [],
    wheels: [],
    moves: [],
    keys: [{ kind: "key", key: "ArrowUp" }],
    remainder: "",
  });
});

test("parseSgrMouseInput exposes decoded mouse cell events", () => {
  expect(parseSgrMouseInput("\x1b[<0;17;1m", state).mouseEvents).toEqual([
    {
      button: 0,
      column: 17,
      row: 1,
      released: true,
    },
  ]);
});

const parse = (input: string) =>
  parseSgrMouseInput(input, { columns: 100, rows: 40, viewport: { width: 1000, height: 800 } }).keys;

// Regression: keyInputAt matched bare "\x1b" as Escape before trying longer
// sequences, so any unlisted escape decomposed into Escape plus its own tail
// as printable text. Pressing End typed "[F" into the focused field.
test("named escape sequences become keys, not typed text", () => {
  expect(parse("\x1b[F")).toEqual([{ kind: "key", key: "End" }]);
  expect(parse("\x1b[H")).toEqual([{ kind: "key", key: "Home" }]);
  expect(parse("\x1b[3~")).toEqual([{ kind: "key", key: "Delete" }]);
  expect(parse("\x1b[5~")).toEqual([{ kind: "key", key: "PageUp" }]);
  expect(parse("\x1b[6~")).toEqual([{ kind: "key", key: "PageDown" }]);
  expect(parse("\x1b[Z")).toEqual([{ kind: "key", key: "Tab", shift: true }]);
  expect(parse("\x1bOF")).toEqual([{ kind: "key", key: "End" }]);
  expect(parse("\x1bOA")).toEqual([{ kind: "key", key: "ArrowUp" }]);
});

test("an unrecognized escape sequence is swallowed, never typed", () => {
  expect(parse("\x1b[200~")).toEqual([]);
  expect(parse("\x1b[1;5C")).toEqual([]);
  expect(parse("\x1b[?25h")).toEqual([]);
});

test("a bare Escape is still Escape", () => {
  expect(parse("\x1b")).toEqual([]);           // held as an incomplete prefix
  expect(parse("\x1ba")).toEqual([{ kind: "key", key: "Escape" }, { kind: "text", text: "a" }]);
});

test("printable text around escape sequences survives intact", () => {
  expect(parse("ab\x1b[Fcd")).toEqual([
    { kind: "text", text: "ab" },
    { kind: "key", key: "End" },
    { kind: "text", text: "cd" },
  ]);
});

// A sequence split across two stdin reads must be held, not decoded.
test("a partial escape sequence is held as a remainder", () => {
  for (const partial of ["\x1b", "\x1b[", "\x1b[3", "\x1bO", "\x1b[1;"]) {
    const result = parseSgrMouseInput(partial, {
      columns: 100,
      rows: 40,
      viewport: { width: 1000, height: 800 },
    });
    expect(result.keys).toEqual([]);
    expect(result.remainder).toBe(partial);
  }
});

test("kitty CSI-u chords decode with their modifier bits", () => {
  expect(parse("\x1b[97;5u")).toEqual([
    { kind: "chord", codepoint: 97, ctrl: true, alt: false, shift: false, meta: false, superKey: false },
  ]);
  // 1 + 8 = super (Cmd on macOS)
  expect(parse("\x1b[97;9u")).toEqual([
    { kind: "chord", codepoint: 97, ctrl: false, alt: false, shift: false, meta: false, superKey: true },
  ]);
  // 1 + 4 + 1 = ctrl+shift
  expect(parse("\x1b[99;6u")).toEqual([
    { kind: "chord", codepoint: 99, ctrl: true, alt: false, shift: true, meta: false, superKey: false },
  ]);
  // no modifier section at all
  expect(parse("\x1b[97u")).toEqual([
    { kind: "chord", codepoint: 97, ctrl: false, alt: false, shift: false, meta: false, superKey: false },
  ]);
});

test("a key-release CSI-u event is consumed without dispatching twice", () => {
  expect(parse("\x1b[97;5:3u")).toEqual([]);
  expect(parse("\x1b[97;5:1u")).toEqual([
    { kind: "chord", codepoint: 97, ctrl: true, alt: false, shift: false, meta: false, superKey: false },
  ]);
});

// The unknown-escape branch would otherwise swallow every chord.
test("CSI-u is matched before the unknown-escape fallback", () => {
  expect(parse("\x1b[97;5u\x1b[98;5u")).toHaveLength(2);
});

test("alternate-key sections are parsed and discarded", () => {
  expect(parse("\x1b[97:65;5u")).toEqual([
    { kind: "chord", codepoint: 97, ctrl: true, alt: false, shift: false, meta: false, superKey: false },
  ]);
});

test("a partial CSI-u sequence is held, not decoded", () => {
  for (const partial of ["\x1b[97", "\x1b[97;", "\x1b[97;5", "\x1b[97:65;"]) {
    const r = parseSgrMouseInput(partial, { columns: 100, rows: 40, viewport: { width: 1000, height: 800 } });
    expect(r.keys).toEqual([]);
    expect(r.remainder).toBe(partial);
  }
});

// Regression: enabling the keyboard protocol re-encodes Escape as CSI-u. It
// surfaced as an unmapped chord and was dropped, which made the URL modal
// impossible to close.
test("functional keys re-encoded as CSI-u stay named keys", () => {
  expect(parse("\x1b[27u")).toEqual([{ kind: "key", key: "Escape", shift: false }]);
  expect(parse("\x1b[13u")).toEqual([{ kind: "key", key: "Enter", shift: false }]);
  expect(parse("\x1b[9u")).toEqual([{ kind: "key", key: "Tab", shift: false }]);
  expect(parse("\x1b[127u")).toEqual([{ kind: "key", key: "Backspace", shift: false }]);
  expect(parse("\x1b[9;2u")).toEqual([{ kind: "key", key: "Tab", shift: true }]);
});

// ...but a real modifier still makes them chords, or Alt+Backspace would stop
// deleting a word.
test("a modified functional key is still a chord", () => {
  expect(parse("\x1b[127;3u")).toEqual([
    { kind: "chord", codepoint: 127, ctrl: false, alt: true, shift: false, meta: false, superKey: false },
  ]);
  expect(parse("\x1b[27;5u")).toEqual([
    { kind: "chord", codepoint: 27, ctrl: true, alt: false, shift: false, meta: false, superKey: false },
  ]);
});
