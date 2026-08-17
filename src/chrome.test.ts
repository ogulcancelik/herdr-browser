import { expect, test } from "bun:test";

import { attachChrome, configuredAudioEnabled, configuredCdpPort, hasChromeExited } from "./chrome";

test("signal-terminated Chrome is already exited", () => {
  expect(hasChromeExited({ exitCode: null, signalCode: "SIGTERM" })).toBe(true);
  expect(hasChromeExited({ exitCode: 0, signalCode: null })).toBe(true);
  expect(hasChromeExited({ exitCode: null, signalCode: null })).toBe(false);
});

test("configuredCdpPort accepts a valid loopback debugging port", () => {
  expect(configuredCdpPort({ HERDR_BROWSER_CDP_PORT: "9222" })).toBe(9222);
  expect(configuredCdpPort({})).toBeNull();
});

test("configuredCdpPort rejects invalid ports", () => {
  expect(() => configuredCdpPort({ HERDR_BROWSER_CDP_PORT: "0" })).toThrow("invalid HERDR_BROWSER_CDP_PORT");
  expect(() => configuredCdpPort({ HERDR_BROWSER_CDP_PORT: "9222/path" })).toThrow("invalid HERDR_BROWSER_CDP_PORT");
});

test("configuredAudioEnabled only enables explicit audio output", () => {
  expect(configuredAudioEnabled({ HERDR_BROWSER_AUDIO_ENABLED: "1" })).toBe(true);
  expect(configuredAudioEnabled({ HERDR_BROWSER_AUDIO_ENABLED: "0" })).toBe(false);
  expect(configuredAudioEnabled({})).toBe(false);
});

test("attachChrome discovers an external browser without taking ownership", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname === "/json/version") {
        return Response.json({ webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/test" });
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    const port = server.port;
    if (port === undefined) {
      throw new Error("test CDP server did not bind a port");
    }
    const chrome = await attachChrome(port);
    expect(chrome).toMatchObject({
      port,
      process: null,
      external: true,
      browserWebSocketUrl: "ws://127.0.0.1:9222/devtools/browser/test",
    });
    await chrome.close();
  } finally {
    server.stop(true);
  }
});

test("attachChrome bounds external CDP discovery", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async () => await new Promise<Response>(() => {}),
  });
  try {
    const port = server.port;
    if (port === undefined) {
      throw new Error("test CDP server did not bind a port");
    }
    await expect(attachChrome(port, 10)).rejects.toThrow(
      `could not connect to Chrome CDP port ${port}`,
    );
  } finally {
    server.stop(true);
  }
});
