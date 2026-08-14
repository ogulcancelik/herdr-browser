import { expect, test } from "bun:test";

import { chromeAppBundle, hasChromeExited, hasDisplayServer, isHeadfulRequested } from "./chrome";

test("signal-terminated Chrome is already exited", () => {
  expect(hasChromeExited({ exitCode: null, signalCode: "SIGTERM" })).toBe(true);
  expect(hasChromeExited({ exitCode: 0, signalCode: null })).toBe(true);
  expect(hasChromeExited({ exitCode: null, signalCode: null })).toBe(false);
});

test("headful is requested only by an exact HERDR_BROWSER_HEADFUL=1", () => {
  expect(isHeadfulRequested({ HERDR_BROWSER_HEADFUL: "1" })).toBe(true);
  expect(isHeadfulRequested({ HERDR_BROWSER_HEADFUL: undefined })).toBe(false);
  expect(isHeadfulRequested({})).toBe(false);
  expect(isHeadfulRequested({ HERDR_BROWSER_HEADFUL: "true" })).toBe(false);
  expect(isHeadfulRequested({ HERDR_BROWSER_HEADFUL: "0" })).toBe(false);
});

test("chromeAppBundle extracts the outermost .app bundle", () => {
  expect(chromeAppBundle("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"))
    .toBe("/Applications/Google Chrome.app");
  expect(chromeAppBundle(
    "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper",
  )).toBe("/Applications/Google Chrome.app");
  expect(chromeAppBundle("/usr/bin/chromium")).toBeNull();
});

test("hasDisplayServer checks DISPLAY and WAYLAND_DISPLAY", () => {
  expect(hasDisplayServer({ DISPLAY: ":0" })).toBe(true);
  expect(hasDisplayServer({ WAYLAND_DISPLAY: "wayland-0" })).toBe(true);
  expect(hasDisplayServer({ DISPLAY: "" })).toBe(false);
  expect(hasDisplayServer({})).toBe(false);
});
