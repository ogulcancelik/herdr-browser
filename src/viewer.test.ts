import { expect, test } from "bun:test";

import {
  DIRECT_STREAM_MAX_BACKOFF_MS,
  DIRECT_STREAM_MIN_BACKOFF_MS,
  nextDirectStreamBackoffMs,
  noteDaemonStreamHealth,
  pageRows,
  renderToolbar,
  sameStreamParams,
  shouldRecoverDaemonStream,
  toolbarActionsFromMouseEvents,
  toolbarRowsForTabs,
  editingCommandForChord,
  isInterruptChord,
  renderUrlModal,
  chordViewerAction,
  type DaemonStreamRecoveryState,
} from "./viewer";
import type { DaemonMetrics } from "./daemonProtocol";

const navRowOf = (toolbar: { layout: { urlRow: number } }) => toolbar.layout.urlRow;

const tabs = [
  { targetId: "one", title: "First", url: "https://one.test", active: true },
  { targetId: "two", title: "Second", url: "https://two.test", active: false },
];

test("browser toolbar renders tabs above navigation and URL controls", () => {
  const toolbar = renderToolbar({
    columns: 100,
    url: "https://one.test",
    input: { focused: false, value: "", selectedAll: false },
    tabs,
  });
  const [tabRow, controlRow] = toolbar.text.split("\r\n");

  expect(tabRow).toContain("[1* First][x]");
  expect(tabRow).toContain("[2 Second][x]");
  expect(tabRow).toContain("[+]");
  expect(controlRow).toContain("[<] [>] [R] │ https://one.test");
  expect(controlRow).toContain("[-] [+] [DevTools]");
  expect(tabRow).toHaveLength(100);
  expect(controlRow).toHaveLength(100);
  expect(toolbar.layout.rows).toBe(2);
});

test("a single tab spends one row on chrome, not two", () => {
  const toolbar = renderToolbar({
    columns: 100,
    url: "https://one.test",
    input: { focused: false, value: "", selectedAll: false },
    tabs: [tabs[0]],
  });

  expect(toolbar.text).not.toContain("\r\n");
  expect(toolbar.text).toContain("[<] [>] [R] │ https://one.test");
  expect(toolbar.text).not.toContain("[1* First]");
  expect(toolbar.layout.rows).toBe(1);
  expect(toolbar.layout.urlRow).toBe(1);
});

test("toolbar rows follow the tab count", () => {
  expect(toolbarRowsForTabs(0)).toBe(1);
  expect(toolbarRowsForTabs(1)).toBe(1);
  expect(toolbarRowsForTabs(2)).toBe(2);
  expect(toolbarRowsForTabs(9)).toBe(2);
});

test("zoom and devtools sit at the right edge and are clickable there", () => {
  const columns = 100;
  const toolbar = renderToolbar({
    columns,
    url: "https://one.test",
    input: { focused: false, value: "", selectedAll: false },
    tabs: [tabs[0]],
  });
  const at = (kind: string) => toolbar.layout.actions.find((item) => item.action.kind === kind)!;
  const devtools = at("devtools");

  expect(devtools.endColumn).toBe(columns);
  expect(toolbarActionsFromMouseEvents([
    { button: 0, column: at("zoom-out").startColumn, row: navRowOf(toolbar), released: true },
    { button: 0, column: at("zoom-in").startColumn, row: navRowOf(toolbar), released: true },
    { button: 0, column: devtools.startColumn, row: navRowOf(toolbar), released: true },
  ], toolbar.layout)).toEqual([
    { kind: "zoom-out" },
    { kind: "zoom-in" },
    { kind: "devtools" },
  ]);
});

// A URL longer than the space before the DevTools button must be truncated
// rather than pushing the button off the row (or wrapping the line).
test("a long URL never displaces the devtools button", () => {
  const columns = 60;
  const toolbar = renderToolbar({
    columns,
    url: `https://example.test/${"segment/".repeat(20)}`,
    input: { focused: false, value: "", selectedAll: false },
    tabs: [tabs[0]],
  });
  const devtools = toolbar.layout.actions.find((item) => item.action.kind === "devtools");

  expect(toolbar.text).toHaveLength(columns);
  expect(toolbar.text).toContain("[DevTools]");
  expect(devtools!.endColumn).toBe(columns);
});

test("browser toolbar routes clicks by row", () => {
  const toolbar = renderToolbar({
    columns: 100,
    url: "https://one.test",
    input: { focused: false, value: "", selectedAll: false },
    tabs,
  });
  const release = (column: number, row: number) => ({
    button: 0,
    column,
    row,
    released: true,
  });
  const newTab = toolbar.layout.actions.find((item) => item.action.kind === "new-tab");
  const closeTab = toolbar.layout.actions.find((item) => item.action.kind === "close-tab");

  expect(toolbarActionsFromMouseEvents([
    release(newTab!.startColumn, 1),
    release(closeTab!.startColumn, 1),
    release(toolbar.layout.urlStartColumn, 2),
  ], toolbar.layout)).toEqual([
    { kind: "new-tab" },
    { kind: "close-tab", targetId: "one" },
    { kind: "focus-url" },
  ]);
});

test("browser toolbar keeps an overflowing active tab actionable", () => {
  const manyTabs = Array.from({ length: 8 }, (_, index) => ({
    targetId: `tab-${index}`,
    title: `Tab ${index}`,
    url: `https://${index}.test`,
    active: index === 7,
  }));
  const toolbar = renderToolbar({
    columns: 50,
    url: "https://7.test",
    input: { focused: false, value: "", selectedAll: false },
    tabs: manyTabs,
  });

  expect(toolbar.layout.actions).toContainEqual(expect.objectContaining({
    action: { kind: "switch-tab", targetId: "tab-7" },
  }));
  expect(toolbar.layout.actions).toContainEqual(expect.objectContaining({
    action: { kind: "close-tab", targetId: "tab-7" },
  }));
});

test("page rows reserve only browser chrome and enabled diagnostics", () => {
  expect(pageRows(24, false, 1)).toBe(23);
  expect(pageRows(24, true, 1)).toBe(22);
  expect(pageRows(24, false, 2)).toBe(22);
  expect(pageRows(24, true, 2)).toBe(21);
});

test("sameStreamParams requires prior params to skip a re-POST", () => {
  const placement = { viewportCol: 0, viewportRow: 2, gridCols: 100, gridRows: 40 };
  const capture = { maxWidth: 800, maxHeight: 600 };
  expect(sameStreamParams(null, placement, capture)).toBe(false);
});

test("sameStreamParams matches identical placement and capture", () => {
  const placement = { viewportCol: 0, viewportRow: 2, gridCols: 100, gridRows: 40 };
  const capture = { maxWidth: 800, maxHeight: 600 };
  expect(sameStreamParams({ placement, capture }, { ...placement }, { ...capture })).toBe(true);
  expect(sameStreamParams({ placement, capture: null }, { ...placement }, null)).toBe(true);
});

test("sameStreamParams detects a placement or capture change", () => {
  const placement = { viewportCol: 0, viewportRow: 2, gridCols: 100, gridRows: 40 };
  const capture = { maxWidth: 800, maxHeight: 600 };
  expect(sameStreamParams({ placement, capture }, { ...placement, gridCols: 101 }, capture)).toBe(false);
  expect(sameStreamParams({ placement, capture }, placement, { maxWidth: 801, maxHeight: 600 })).toBe(false);
  expect(sameStreamParams({ placement, capture }, placement, null)).toBe(false);
});

const metricsWithStream = (active: boolean) =>
  ({ graphics_stream: { active } } as DaemonMetrics);

const paneGraphics = (overrides: Partial<DaemonStreamRecoveryState> = {}) => ({
  disabled: false,
  directDisabledUntil: 0,
  recoveryRetryAt: 0,
  recoveryBackoffMs: 0,
  ...overrides,
});

// Regression: a pane that lost its stream fell back to the "stream"/"api"
// transport, and the old recovery check required transport === "daemon-stream".
// It therefore never fired again and the pane showed one frozen frame forever.
test("daemon stream recovery does not depend on the pane's current transport", () => {
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "herdr-stream", paneGraphics: paneGraphics() },
    metricsWithStream(false),
    1_000,
  )).toBe(true);
});

test("daemon stream recovery waits for the POST-failure backoff deadline", () => {
  const pane = paneGraphics({ directDisabledUntil: 5_000 });
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "herdr-stream", paneGraphics: pane },
    metricsWithStream(false),
    4_999,
  )).toBe(false);
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "herdr-stream", paneGraphics: pane },
    metricsWithStream(false),
    5_000,
  )).toBe(true);
});

test("daemon stream recovery waits for the involuntary-loss retry deadline", () => {
  const pane = paneGraphics({ recoveryRetryAt: 8_000 });
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "herdr-stream", paneGraphics: pane },
    metricsWithStream(false),
    7_999,
  )).toBe(false);
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "herdr-stream", paneGraphics: pane },
    metricsWithStream(false),
    8_000,
  )).toBe(true);
});

test("daemon stream recovery stays out of the way when it cannot help", () => {
  const live = { graphicsTransport: "herdr-stream" as const, paneGraphics: paneGraphics() };
  expect(shouldRecoverDaemonStream(live, metricsWithStream(true), 1_000)).toBe(false);
  expect(shouldRecoverDaemonStream(live, null, 1_000)).toBe(false);
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "direct-kitty", paneGraphics: paneGraphics() },
    metricsWithStream(false),
    1_000,
  )).toBe(false);
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "herdr-stream", paneGraphics: paneGraphics({ disabled: true }) },
    metricsWithStream(false),
    1_000,
  )).toBe(false);
  expect(shouldRecoverDaemonStream(
    { graphicsTransport: "herdr-stream", paneGraphics: null },
    metricsWithStream(false),
    1_000,
  )).toBe(false);
});

// Regression: a stream that Herdr closes right after every successful POST
// would otherwise be re-established once per status poll, forever, because a
// successful POST cleared the backoff. Each loss must escalate.
test("repeated involuntary stream loss escalates the retry interval", () => {
  const pane = paneGraphics();
  noteDaemonStreamHealth(pane, false, true, 1_000);
  expect(pane.recoveryBackoffMs).toBe(DIRECT_STREAM_MIN_BACKOFF_MS);
  expect(pane.recoveryRetryAt).toBe(1_000 + DIRECT_STREAM_MIN_BACKOFF_MS);

  noteDaemonStreamHealth(pane, false, true, 2_000);
  expect(pane.recoveryBackoffMs).toBe(DIRECT_STREAM_MIN_BACKOFF_MS * 2);
  expect(pane.recoveryRetryAt).toBe(2_000 + DIRECT_STREAM_MIN_BACKOFF_MS * 2);
});

test("a loss observed inside the retry window does not escalate", () => {
  const pane = paneGraphics({ recoveryRetryAt: 9_000, recoveryBackoffMs: 4_000 });
  noteDaemonStreamHealth(pane, false, false, 5_000);
  expect(pane.recoveryBackoffMs).toBe(4_000);
  expect(pane.recoveryRetryAt).toBe(9_000);
});

test("a stream that outlives its retry deadline clears the escalation", () => {
  const pane = paneGraphics({ recoveryRetryAt: 4_000, recoveryBackoffMs: 8_000 });
  noteDaemonStreamHealth(pane, true, false, 3_999);
  expect(pane.recoveryBackoffMs).toBe(8_000);
  noteDaemonStreamHealth(pane, true, false, 4_000);
  expect(pane.recoveryBackoffMs).toBe(0);
});

test("direct stream backoff doubles from the minimum and is capped", () => {
  expect(nextDirectStreamBackoffMs(0)).toBe(DIRECT_STREAM_MIN_BACKOFF_MS);
  expect(nextDirectStreamBackoffMs(DIRECT_STREAM_MIN_BACKOFF_MS))
    .toBe(DIRECT_STREAM_MIN_BACKOFF_MS * 2);
  expect(nextDirectStreamBackoffMs(DIRECT_STREAM_MAX_BACKOFF_MS))
    .toBe(DIRECT_STREAM_MAX_BACKOFF_MS);
  expect(nextDirectStreamBackoffMs(DIRECT_STREAM_MAX_BACKOFF_MS * 4))
    .toBe(DIRECT_STREAM_MAX_BACKOFF_MS);
});

const chord = (codepoint: number, mods: Partial<{ ctrl: boolean; alt: boolean; shift: boolean }> = {}) => ({
  codepoint,
  ctrl: Boolean(mods.ctrl),
  alt: Boolean(mods.alt),
  shift: Boolean(mods.shift),
});

test("ctrl chords map to Chrome editing commands", () => {
  expect(editingCommandForChord(chord(0x61, { ctrl: true }))).toBe("selectAll");
  expect(editingCommandForChord(chord(0x78, { ctrl: true }))).toBe("cut");
  expect(editingCommandForChord(chord(0x7a, { ctrl: true }))).toBe("undo");
  expect(editingCommandForChord(chord(0x7a, { ctrl: true, shift: true }))).toBe("redo");
  expect(editingCommandForChord(chord(0x63, { ctrl: true, shift: true }))).toBe("copy");
  expect(editingCommandForChord(chord(127, { alt: true }))).toBe("deleteWordBackward");
});

// Ctrl+C is the pane's interrupt and Ctrl+B is herdr's prefix; neither may be
// claimed as an editing shortcut.
test("reserved chords are not mapped", () => {
  expect(editingCommandForChord(chord(0x63, { ctrl: true }))).toBeNull();
  expect(editingCommandForChord(chord(0x62, { ctrl: true }))).toBeNull();
  expect(editingCommandForChord(chord(0x61))).toBeNull();
});

test("modifiers must match exactly, so a plain letter never fires a command", () => {
  expect(editingCommandForChord(chord(0x61, { ctrl: true, alt: true }))).toBeNull();
  expect(editingCommandForChord(chord(0x61, { ctrl: true, shift: true }))).toBeNull();
});

test("the interrupt chord is recognized from a decoded event, not a raw byte", () => {
  expect(isInterruptChord({
    kind: "chord", codepoint: 0x63, ctrl: true, alt: false, shift: false, meta: false, superKey: false,
  })).toBe(true);
  expect(isInterruptChord({
    kind: "chord", codepoint: 0x63, ctrl: true, alt: false, shift: true, meta: false, superKey: false,
  })).toBe(false);
  expect(isInterruptChord({ kind: "text", text: "\x03" })).toBe(false);
});

test("the url modal is centered and shaped like a herdr dialog", () => {
  const modal = renderUrlModal({ columns: 100, rows: 40, value: "", selectedAll: false });

  expect(modal.lines[0]).toContain("open url");
  expect(modal.lines[0].startsWith("┌")).toBe(true);
  expect(modal.lines.at(-1)!.startsWith("└")).toBe(true);
  expect(modal.lines.some((l) => l.includes("↵ open") && l.includes("esc cancel"))).toBe(true);
  for (const line of modal.lines) {
    expect([...line]).toHaveLength(56);
  }
  // centered: (100 - 56) / 2 + 1
  expect(modal.left).toBe(23);
  expect(modal.top).toBe(Math.floor((40 - 7) / 2) + 1);
});

test("the url modal shrinks to fit a narrow pane without overflowing", () => {
  for (const columns of [80, 60, 40, 24]) {
    const modal = renderUrlModal({ columns, rows: 20, value: "x".repeat(200), selectedAll: false });
    for (const line of modal.lines) {
      expect([...line].length).toBeLessThanOrEqual(columns);
    }
    expect(modal.left).toBeGreaterThanOrEqual(1);
    expect(modal.caretColumn).toBeLessThanOrEqual(columns);
  }
});

// A long URL must scroll so the caret stays visible, rather than being cut at
// the head and hiding what is being typed.
test("a long url keeps its tail visible", () => {
  const value = "https://example.test/" + "segment/".repeat(30);
  const modal = renderUrlModal({ columns: 100, rows: 40, value, selectedAll: false });
  const field = modal.lines[2];

  expect(field).toContain(value.slice(-20));
  expect([...field]).toHaveLength(56);
});

const superChord = (codepoint: number, over: Partial<{ superKey: boolean; ctrl: boolean; alt: boolean }> = {}) => ({
  codepoint,
  superKey: over.superKey ?? true,
  ctrl: Boolean(over.ctrl),
  alt: Boolean(over.alt),
});

const ctrlChord = (codepoint: number) => ({ codepoint, superKey: false, ctrl: true, alt: false });

// These need no terminal configuration at all: Ghostty binds only ctrl+tab and
// ctrl+shift+tab, Herdr only ctrl+b.
test("ctrl zoom chords work without releasing anything in the terminal", () => {
  expect(chordViewerAction(ctrlChord(0x3d))).toBe("zoom-in");
  expect(chordViewerAction(ctrlChord(0x2b))).toBe("zoom-in");
  expect(chordViewerAction(ctrlChord(0x2d))).toBe("zoom-out");
  expect(chordViewerAction(ctrlChord(0x30))).toBe("zoom-reset");
});

test("command chords do the same, for terminals configured to release them", () => {
  expect(chordViewerAction(superChord(0x61))).toBe("selectAll");
  expect(chordViewerAction(superChord(0x3d))).toBe("zoom-in");
  expect(chordViewerAction(superChord(0x2d))).toBe("zoom-out");
  expect(chordViewerAction(superChord(0x30))).toBe("zoom-reset");
});

// Ctrl+A stays an editing command, and super+ctrl+= belongs to the terminal.
test("ctrl+a and both-modifier chords are left alone", () => {
  expect(chordViewerAction(ctrlChord(0x61))).toBeNull();
  expect(chordViewerAction({ codepoint: 0x3d, superKey: true, ctrl: true, alt: false })).toBeNull();
  expect(chordViewerAction(superChord(0x61, { alt: true }))).toBeNull();
  expect(chordViewerAction(superChord(0x7a))).toBeNull();
});

// The layout is asserted at a handful of widths above; this sweeps the range so
// the claim "holds from 32 columns up" is a test rather than a manual check.
test("the navigation row never overruns its pane from 32 columns up", () => {
  const urls = ["", "https://a.test", `https://example.test/${"segment/".repeat(20)}`];
  const violations: string[] = [];
  for (let columns = 32; columns <= 120; columns += 1) {
    for (const tabCount of [1, 2]) {
      for (const url of urls) {
        const toolbar = renderToolbar({
          columns,
          url,
          input: { focused: false, value: "", selectedAll: false },
          tabs: tabs.slice(0, tabCount),
        });
        for (const line of toolbar.text.split("\r\n")) {
          if ([...line].length !== columns) {
            violations.push(`${columns}col/${tabCount}tab: row width ${[...line].length}`);
          }
        }
        for (const action of toolbar.layout.actions) {
          if (action.endColumn > columns || action.startColumn < 1) {
            violations.push(`${columns}col/${tabCount}tab: ${action.action.kind} at ${action.startColumn}..${action.endColumn}`);
          }
        }
      }
    }
  }
  expect(violations).toEqual([]);
});
