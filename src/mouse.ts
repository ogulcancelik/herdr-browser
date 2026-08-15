export type MouseRenderState = {
  columns: number;
  rows: number;
  rowOffset?: number;
  viewport: {
    width: number;
    height: number;
  };
};

export type MouseClick = {
  x: number;
  y: number;
};

export type MouseWheel = {
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
};

export type MouseMove = {
  x: number;
  y: number;
  column: number;
  row: number;
};

export type SgrMouseEvent = {
  button: number;
  column: number;
  row: number;
  released: boolean;
};

export type TerminalKeyInput =
  | {
    kind: "text";
    text: string;
  }
  | {
    kind: "key";
    key:
      | "Enter"
      | "Tab"
      | "Backspace"
      | "Escape"
      | "ArrowUp"
      | "ArrowDown"
      | "ArrowLeft"
      | "ArrowRight"
      | "Home"
      | "End"
      | "Delete"
      | "PageUp"
      | "PageDown";
    shift?: boolean;
  }
  // A modifier chord decoded from the kitty keyboard protocol. Kept separate
  // from "key" because the viewer maps these to Chrome editing commands rather
  // than dispatching them as keystrokes — synthetic key events with Ctrl or
  // Meta set do not trigger Chrome's built-in editing actions at all.
  | {
    kind: "chord";
    codepoint: number;
    ctrl: boolean;
    alt: boolean;
    shift: boolean;
    meta: boolean;
    superKey: boolean;
  };

export type SgrMouseParseResult = {
  clicks: MouseClick[];
  wheels: MouseWheel[];
  moves: MouseMove[];
  mouseEvents: SgrMouseEvent[];
  keys: TerminalKeyInput[];
  remainder: string;
};

export function parseSgrMouseInput(
  input: string,
  state: MouseRenderState,
): SgrMouseParseResult {
  const clicks: MouseClick[] = [];
  const wheels: MouseWheel[] = [];
  const moves: MouseMove[] = [];
  const mouseEvents: SgrMouseEvent[] = [];
  const keys: TerminalKeyInput[] = [];
  let index = 0;
  // Consecutive printable code points are buffered and pushed as a single
  // "text" key so a typed burst or a paste becomes one dispatched key input
  // instead of one per code point.
  let textBuffer = "";
  const flushText = () => {
    if (textBuffer) {
      keys.push({ kind: "text", text: textBuffer });
      textBuffer = "";
    }
  };

  while (index < input.length) {
    if (input.startsWith("\x1b[<", index)) {
      const match = input.slice(index).match(/^\x1b\[<([0-9]+);([0-9]+);([0-9]+)([mM])/);
      if (!match) {
        const suffix = input.slice(index);
        if (isIncompleteMousePrefix(suffix)) {
          flushText();
          return { clicks, wheels, moves, mouseEvents, keys, remainder: suffix };
        }
      } else {
        flushText();
        index += match[0].length;
        const mouseEvent = mouseEventFromMatch(match);
        mouseEvents.push(mouseEvent);
        const event = viewportEventFromMouseEvent(mouseEvent, state);
        if (event?.kind === "click") {
          clicks.push(event.click);
        } else if (event?.kind === "wheel") {
          wheels.push(event.wheel);
        } else if (event?.kind === "move") {
          moves.push(event.move);
        }
        continue;
      }
    }

    const suffix = input.slice(index);
    if (isIncompleteKeyPrefix(suffix)) {
      flushText();
      return { clicks, wheels, moves, mouseEvents, keys, remainder: suffix };
    }

    // Must precede keyInputAt: its unknown-escape branch would otherwise
    // swallow every CSI-u event as an unrecognized sequence.
    const chord = chordInputAt(suffix);
    if (chord) {
      flushText();
      if (chord.input) {
        keys.push(chord.input);
      }
      index += chord.length;
      continue;
    }

    const key = keyInputAt(input, index);
    if (key) {
      flushText();
      if (key.input) {
        keys.push(key.input);
      }
      index += key.length;
      continue;
    }

    const text = printableTextAt(input, index);
    if (text) {
      textBuffer += text.value;
      index += text.length;
      continue;
    }

    flushText();
    index += 1;
  }

  flushText();
  return { clicks, wheels, moves, mouseEvents, keys, remainder: "" };
}

function mouseEventFromMatch(match: RegExpMatchArray): SgrMouseEvent {
  return {
    button: Number.parseInt(match[1], 10),
    column: Number.parseInt(match[2], 10),
    row: Number.parseInt(match[3], 10),
    released: match[4] === "m",
  };
}

function viewportEventFromMouseEvent(
  event: SgrMouseEvent,
  state: MouseRenderState,
): { kind: "click"; click: MouseClick } | { kind: "wheel"; wheel: MouseWheel } | { kind: "move"; move: MouseMove } | null {
  const { button, column, row, released } = event;
  const gridRow = row - (state.rowOffset ?? 0);
  if (gridRow < 1 || gridRow > state.rows || column < 1 || column > state.columns) {
    return null;
  }

  const point = {
    x: Math.floor(((column - 0.5) / state.columns) * state.viewport.width),
    y: Math.floor(((gridRow - 0.5) / state.rows) * state.viewport.height),
  };
  const buttonCode = button & 3;
  if (!released && (button & 64) === 64) {
    if (buttonCode === 0) {
      return { kind: "wheel", wheel: { ...point, deltaX: 0, deltaY: -120 } };
    }
    if (buttonCode === 1) {
      return { kind: "wheel", wheel: { ...point, deltaX: 0, deltaY: 120 } };
    }
    if (buttonCode === 2) {
      return { kind: "wheel", wheel: { ...point, deltaX: -120, deltaY: 0 } };
    }
    return { kind: "wheel", wheel: { ...point, deltaX: 120, deltaY: 0 } };
  }

  if (!released && (button & 32) === 32) {
    return {
      kind: "move",
      move: {
        ...point,
        column,
        row: gridRow,
      },
    };
  }

  if (!released || buttonCode !== 0 || (button & 64) === 64) {
    return null;
  }

  return { kind: "click", click: point };
}

// Terminals encode most non-printing keys as multi-character escape sequences.
// Both the CSI (ESC [) and SS3 (ESC O) forms are listed because a terminal in
// application-cursor mode sends the latter for the same physical keys.
const NAMED_KEY_SEQUENCES: Array<[string, TerminalKeyInput]> = [
  ["\x1b[A", { kind: "key", key: "ArrowUp" }],
  ["\x1b[B", { kind: "key", key: "ArrowDown" }],
  ["\x1b[C", { kind: "key", key: "ArrowRight" }],
  ["\x1b[D", { kind: "key", key: "ArrowLeft" }],
  ["\x1bOA", { kind: "key", key: "ArrowUp" }],
  ["\x1bOB", { kind: "key", key: "ArrowDown" }],
  ["\x1bOC", { kind: "key", key: "ArrowRight" }],
  ["\x1bOD", { kind: "key", key: "ArrowLeft" }],
  ["\x1b[H", { kind: "key", key: "Home" }],
  ["\x1b[F", { kind: "key", key: "End" }],
  ["\x1bOH", { kind: "key", key: "Home" }],
  ["\x1bOF", { kind: "key", key: "End" }],
  ["\x1b[1~", { kind: "key", key: "Home" }],
  ["\x1b[4~", { kind: "key", key: "End" }],
  ["\x1b[7~", { kind: "key", key: "Home" }],
  ["\x1b[8~", { kind: "key", key: "End" }],
  ["\x1b[3~", { kind: "key", key: "Delete" }],
  ["\x1b[5~", { kind: "key", key: "PageUp" }],
  ["\x1b[6~", { kind: "key", key: "PageDown" }],
  ["\x1b[Z", { kind: "key", key: "Tab", shift: true }],
  ["\r", { kind: "key", key: "Enter" }],
  ["\n", { kind: "key", key: "Enter" }],
  ["\t", { kind: "key", key: "Tab" }],
  ["\x7f", { kind: "key", key: "Backspace" }],
  ["\b", { kind: "key", key: "Backspace" }],
];

// A complete but unrecognized CSI/SS3 sequence. Matching it matters as much as
// matching the named keys: bare "\x1b" used to be treated as Escape, so every
// unhandled sequence decomposed into Escape plus its own tail as printable
// text — pressing End typed "[F" into the focused field.
const UNKNOWN_ESCAPE_SEQUENCE = /^\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O[@-~]|[@-Z\\-_])/;

// CSI unicode-key-code [ :alternates ] [ ; modifiers[:event-type] ] u
// Alternates and event type are parsed only so they can be discarded; the
// plugin requests neither, but a terminal may send them if another consumer
// escalated the flags.
const CSI_U_EVENT = /^\x1b\[([0-9]+)(?::[0-9:]*)?(?:;([0-9]+)(?::([0-9]+))?)?u/;

// Modifier bitmask from the kitty keyboard protocol, sent as 1 + mask.
const KITTY_SHIFT = 1;
const KITTY_ALT = 2;
const KITTY_CTRL = 4;
const KITTY_SUPER = 8;
const KITTY_META = 32;

// Codepoints a terminal may re-encode as CSI-u once any enhancement flag is
// active. They stay named keys so the existing handlers keep working.
const FUNCTIONAL_CODEPOINTS = new Map<number, "Escape" | "Enter" | "Tab" | "Backspace">([
  [27, "Escape"],
  [13, "Enter"],
  [9, "Tab"],
  [127, "Backspace"],
]);

export function chordInputAt(
  sequence: string,
): { input: TerminalKeyInput | null; length: number } | null {
  const match = CSI_U_EVENT.exec(sequence);
  if (!match) {
    return null;
  }
  const length = match[0].length;
  // Event type 3 is a key release. The plugin dispatches on press only, so a
  // release is consumed and dropped rather than sent twice.
  if (match[3] === "3") {
    return { input: null, length };
  }
  const mask = match[2] ? Number.parseInt(match[2], 10) - 1 : 0;
  const codepoint = Number.parseInt(match[1], 10);
  if (!Number.isFinite(codepoint) || mask < 0) {
    return { input: null, length };
  }
  // Disambiguation (flag 1) re-encodes Escape as CSI-u, and a terminal that
  // escalated the flags further will do the same for Enter, Tab and Backspace.
  // Without this they would surface as unmapped chords and be dropped — which
  // is exactly what stopped Escape from closing the URL modal.
  const named = FUNCTIONAL_CODEPOINTS.get(codepoint);
  if (named && (mask & (KITTY_ALT | KITTY_CTRL | KITTY_SUPER | KITTY_META)) === 0) {
    return {
      input: { kind: "key", key: named, shift: (mask & KITTY_SHIFT) !== 0 },
      length,
    };
  }
  return {
    input: {
      kind: "chord",
      codepoint,
      shift: (mask & KITTY_SHIFT) !== 0,
      alt: (mask & KITTY_ALT) !== 0,
      ctrl: (mask & KITTY_CTRL) !== 0,
      superKey: (mask & KITTY_SUPER) !== 0,
      meta: (mask & KITTY_META) !== 0,
    },
    length,
  };
}

function keyInputAt(
  input: string,
  index: number,
): { input: TerminalKeyInput | null; length: number } | null {
  const sequence = input.slice(index);
  for (const [prefix, value] of NAMED_KEY_SEQUENCES) {
    if (sequence.startsWith(prefix)) {
      return { input: value, length: prefix.length };
    }
  }
  const unknown = UNKNOWN_ESCAPE_SEQUENCE.exec(sequence);
  if (unknown) {
    // Consumed and dropped rather than typed. Forwarding an unknown chord as
    // Escape would also be wrong: Escape closes dialogs and cancels input.
    return { input: null, length: unknown[0].length };
  }
  // A lone ESC with nothing following it is a real Escape keypress.
  if (sequence.startsWith("\x1b")) {
    return { input: { kind: "key", key: "Escape" }, length: 1 };
  }
  return null;
}

function printableTextAt(input: string, index: number): { value: string; length: number } | null {
  const codePoint = input.codePointAt(index);
  if (codePoint === undefined || codePoint < 0x20 || codePoint === 0x7f) {
    return null;
  }
  const value = String.fromCodePoint(codePoint);
  return {
    value,
    length: value.length,
  };
}

function isIncompleteMousePrefix(input: string): boolean {
  return "\x1b[<".startsWith(input) || /^\x1b\[<[0-9;]*$/.test(input);
}

// A sequence split across two stdin reads must be held, not decoded. Guarding
// only "\x1b" and "\x1b[" meant a chunk ending mid-sequence (e.g. "\x1b[3" of
// Delete) was decoded as Escape plus printable text.
function isIncompleteKeyPrefix(input: string): boolean {
  return /^\x1b(?:\[[0-9;:?]*[ -/]*|O)?$/.test(input);
}
