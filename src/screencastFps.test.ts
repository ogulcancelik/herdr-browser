import { expect, test } from "bun:test";

import {
  configuredAckPolicy,
  DEFAULT_INTERACTIVE_FPS,
  DEFAULT_PASSIVE_FPS,
  validScreencastFps,
} from "./screencastFps";

test("screencast fps accepts whole rates inside the supported range", () => {
  expect(validScreencastFps(1)).toBe(true);
  expect(validScreencastFps(15)).toBe(true);
  expect(validScreencastFps(120)).toBe(true);
  expect(validScreencastFps(0)).toBe(false);
  expect(validScreencastFps(121)).toBe(false);
  expect(validScreencastFps(24.5)).toBe(false);
  expect(validScreencastFps("30")).toBe(false);
  expect(validScreencastFps(Number.NaN)).toBe(false);
});

test("ack policy falls back to the shipped ceilings", () => {
  expect(configuredAckPolicy({})).toEqual({
    passiveFps: DEFAULT_PASSIVE_FPS,
    interactiveFps: DEFAULT_INTERACTIVE_FPS,
    interactionBoostMs: 750,
  });
});

test("ack policy reads configured ceilings and ignores invalid ones", () => {
  expect(configuredAckPolicy({
    HERDR_BROWSER_PASSIVE_FPS: "8",
    HERDR_BROWSER_INTERACTIVE_FPS: "24",
  })).toMatchObject({ passiveFps: 8, interactiveFps: 24 });

  expect(configuredAckPolicy({
    HERDR_BROWSER_PASSIVE_FPS: "0",
    HERDR_BROWSER_INTERACTIVE_FPS: "999",
  })).toMatchObject({
    passiveFps: DEFAULT_PASSIVE_FPS,
    interactiveFps: DEFAULT_INTERACTIVE_FPS,
  });
});

// A boost that runs slower than the idle rate would make direct input feel
// worse than doing nothing, so the interactive ceiling is raised to match.
test("ack policy never lets the interactive ceiling fall below the passive one", () => {
  expect(configuredAckPolicy({
    HERDR_BROWSER_PASSIVE_FPS: "30",
    HERDR_BROWSER_INTERACTIVE_FPS: "10",
  })).toMatchObject({ passiveFps: 30, interactiveFps: 30 });
});
