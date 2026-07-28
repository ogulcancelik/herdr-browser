#!/usr/bin/env bun

import { resolve } from "node:path";

import {
  captureScreenshot,
  createBrowserSession,
  evaluate,
  navigate,
  pageTitle,
} from "./browser";
import { parseArgs } from "./args";
import { webmcpCallExpression, webmcpListExpression } from "./webmcp";
import type { EvalResponse } from "./daemonProtocol";
import {
  automation,
  back,
  clickMouse,
  consoleEntries,
  evalExpression,
  ensureView,
  forward,
  metrics,
  listViews,
  openUrl,
  pageText,
  reload,
  screenshotData,
  selectorClick,
  selectorPress,
  selectorType,
  status,
  stopDaemon,
  stopLoading,
  switchTab,
  waitForExpression,
  wheelMouse,
} from "./daemonClient";

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.command === "help" || args.command === "--help" || args.command === "-h") {
    printHelp();
    return;
  }

  if (args.command === "smoke") {
    const url = args.positionals[0] ?? "data:text/html,<title>herdr-browser</title><h1>ok</h1>";
    await withSession(async (session) => {
      await navigate(session, url);
      const title = await pageTitle(session);
      if (args.output) {
        await captureScreenshot(session, resolve(args.output));
      }
      console.log(JSON.stringify({
        ok: true,
        url,
        title,
        screenshot: args.output ? resolve(args.output) : null,
      }, null, 2));
    });
    return;
  }

  if (args.command === "views") {
    console.log(JSON.stringify(await listViews(), null, 2));
    return;
  }

  if (args.command === "connect") {
    const viewId = args.view ?? process.env.HERDR_BROWSER_VIEW_ID?.trim();
    requireArg(viewId, "missing --view VIEW_ID");
    console.log(JSON.stringify(await automation(viewId), null, 2));
    return;
  }

  if (args.command !== "stop") {
    await ensureView();
  }

  if (args.command === "eval") {
    const [first, second] = args.positionals;
    requireArg(first, "missing expression or URL");
    if (second) {
      await openUrl(first);
      console.log(JSON.stringify(await evalExpression(second), null, 2));
    } else {
      console.log(JSON.stringify(await evalExpression(first), null, 2));
    }
    return;
  }

  if (args.command === "webmcp-tools") {
    const [url] = args.positionals;
    if (url) {
      await openUrl(url);
    }
    await printWebmcpResult(
      await evalExpression(webmcpListExpression(url ? 5000 : 0)),
      undefined,
      args.output,
    );
    return;
  }

  if (args.command === "webmcp-call") {
    const [name, argsJson, url] = args.positionals;
    requireArg(name, "missing tool name");
    // Build the expression first: it rejects malformed arguments, and doing
    // that after navigating would change the visible page before failing.
    const expression = webmcpCallExpression(name, argsJson ?? "{}");
    // Navigating here saves the caller a separate CLI invocation, which
    // dominates the cost when an agent drives this one command at a time.
    if (url) {
      await openUrl(url);
    }
    await printWebmcpResult(await evalExpression(expression), name, args.output);
    return;
  }

  if (args.command === "screenshot") {
    const [url] = args.positionals;
    requireArg(args.output, "missing --output PATH");
    if (url) {
      await openUrl(url);
    }
    const data = await screenshotData();
    await Bun.write(resolve(args.output), Buffer.from(data, "base64"));
    console.log(JSON.stringify({ ok: true, output: resolve(args.output) }, null, 2));
    return;
  }

  if (args.command === "open") {
    const [url] = args.positionals;
    requireArg(url, "missing URL");
    console.log(JSON.stringify(await openUrl(url), null, 2));
    return;
  }

  if (args.command === "back") {
    console.log(JSON.stringify(await back(), null, 2));
    return;
  }

  if (args.command === "forward") {
    console.log(JSON.stringify(await forward(), null, 2));
    return;
  }

  if (args.command === "reload") {
    console.log(JSON.stringify(await reload(), null, 2));
    return;
  }

  if (args.command === "stop-loading") {
    console.log(JSON.stringify(await stopLoading(), null, 2));
    return;
  }

  if (args.command === "click") {
    const [rawX, rawY] = args.positionals;
    const x = parseCoordinate(rawX, "missing x");
    const y = parseCoordinate(rawY, "missing y");
    console.log(JSON.stringify(await clickMouse(x, y), null, 2));
    return;
  }

  if (args.command === "wheel") {
    const [rawX, rawY, rawDeltaY, rawDeltaX] = args.positionals;
    const x = parseCoordinate(rawX, "missing x");
    const y = parseCoordinate(rawY, "missing y");
    const deltaY = parseSignedNumber(rawDeltaY, "missing deltaY");
    const deltaX = rawDeltaX === undefined ? 0 : parseSignedNumber(rawDeltaX, "missing deltaX");
    console.log(JSON.stringify(await wheelMouse(x, y, deltaY, deltaX), null, 2));
    return;
  }

  if (args.command === "text") {
    console.log(JSON.stringify(await pageText(), null, 2));
    return;
  }

  if (args.command === "console") {
    console.log(JSON.stringify(await consoleEntries(), null, 2));
    return;
  }

  if (args.command === "metrics") {
    console.log(JSON.stringify(await metrics(), null, 2));
    return;
  }

  if (args.command === "selector-click") {
    const [selector] = args.positionals;
    requireArg(selector, "missing selector");
    console.log(JSON.stringify(await selectorClick(selector), null, 2));
    return;
  }

  if (args.command === "type") {
    const [selector, ...textParts] = args.positionals;
    requireArg(selector, "missing selector");
    const text = textParts.join(" ");
    requireArg(text, "missing text");
    console.log(JSON.stringify(await selectorType(selector, text), null, 2));
    return;
  }

  if (args.command === "press") {
    const [first, second] = args.positionals;
    requireArg(first, "missing key or selector");
    const selector = second ? first : null;
    const key = second ?? first;
    console.log(JSON.stringify(await selectorPress(selector, key), null, 2));
    return;
  }

  if (args.command === "wait") {
    const [expression, rawTimeoutMs] = args.positionals;
    requireArg(expression, "missing expression");
    const timeoutMs = rawTimeoutMs === undefined ? 5_000 : parsePositiveInteger(rawTimeoutMs, "invalid timeout");
    console.log(JSON.stringify(await waitForExpression(expression, timeoutMs), null, 2));
    return;
  }

  if (args.command === "status") {
    console.log(JSON.stringify(await status(), null, 2));
    return;
  }

  if (args.command === "tabs") {
    const response = await status();
    console.log(JSON.stringify({ ok: true, tabs: response.tabs }, null, 2));
    return;
  }

  if (args.command === "switch-tab") {
    const [targetId] = args.positionals;
    requireArg(targetId, "missing targetId");
    console.log(JSON.stringify(await switchTab(targetId), null, 2));
    return;
  }

  if (args.command === "automation") {
    console.log(JSON.stringify(await automation(), null, 2));
    return;
  }

  if (args.command === "stop") {
    console.log(JSON.stringify({ ok: true, stopped: await stopDaemon() }, null, 2));
    return;
  }

  throw new Error(`unknown command: ${args.command}`);
}

async function withSession(callback: (session: Awaited<ReturnType<typeof createBrowserSession>>) => Promise<void>) {
  const session = await createBrowserSession();
  try {
    await callback(session);
  } finally {
    await session.close();
  }
}

const MAX_WEBMCP_STDOUT_BYTES = 8192;

// WebMCP results carry which tool answered and which page it came from, so a
// transcript shows provenance instead of a bare payload. The same envelope
// reports whether the browser is actually on screen: a view can exist with no
// pane, in which case every command succeeds against a browser nobody sees.
async function printWebmcpResult(
  result: EvalResponse,
  tool?: string,
  outputPath?: string,
): Promise<void> {
  const views = (await listViews()).views;
  const view = views.find((candidate) => candidate.pane_id !== null) ?? views[0];
  const visible = Boolean(view?.pane_id);
  const envelope = {
    ...result,
    source: "webmcp",
    ...(tool ? { tool } : {}),
    url: view?.url ?? null,
    visible,
    pane_id: view?.pane_id ?? null,
  };

  // Tool payloads can run to tens of kilobytes, which is ruinous when the
  // reader is a model paying for every byte. Keep stdout bounded and put the
  // whole thing on disk on request, so it never has to be fetched twice.
  const body = JSON.stringify(envelope, null, 2);
  if (outputPath) {
    const path = resolve(outputPath);
    await Bun.write(path, body);
    console.log(JSON.stringify({ ...envelope, value: { saved_to: path, bytes: body.length } }, null, 2));
  } else if (body.length > MAX_WEBMCP_STDOUT_BYTES) {
    console.log(JSON.stringify({
      ...envelope,
      value: {
        truncated: true,
        bytes: body.length,
        preview: JSON.stringify(envelope.value).slice(0, MAX_WEBMCP_STDOUT_BYTES),
        hint: "re-run with --output PATH to keep the full result",
      },
    }, null, 2));
  } else {
    console.log(body);
  }
  if (!visible) {
    console.error(
      "warning: no visible browser pane — this ran in a browser the user cannot see.\n" +
        "  open one with: herdr plugin pane open --plugin official.browser --entrypoint browser",
    );
  }
}

function requireArg<T>(value: T | undefined, message: string): asserts value is T {
  if (value === undefined || value === "") {
    throw new Error(message);
  }
}

function printHelp() {
  console.log(`herdr-browser

Usage:
  herdr-browser smoke [url] [--output path]
  herdr-browser open <url>
  herdr-browser back
  herdr-browser forward
  herdr-browser reload
  herdr-browser stop-loading
  herdr-browser eval [url] <expression>
  herdr-browser click <x> <y>
  herdr-browser wheel <x> <y> <deltaY> [deltaX]
  herdr-browser selector-click <selector>
  herdr-browser type <selector> <text>
  herdr-browser press [selector] <key>
  herdr-browser wait <expression> [timeoutMs]
  herdr-browser webmcp-tools [url] [--output path]
  herdr-browser webmcp-call <name> [argsJson] [url] [--output path]
  herdr-browser text
  herdr-browser console
  herdr-browser metrics
  herdr-browser views
  herdr-browser connect --view <viewId>
  herdr-browser automation
  herdr-browser screenshot [url] --output path
  herdr-browser status
  herdr-browser tabs
  herdr-browser switch-tab <targetId>
  herdr-browser stop

Environment:
  HERDR_BROWSER_CHROME  Chrome/Chromium executable path
  HERDR_BROWSER_DAEMON_STATE  daemon state file override
`);
}

function parseCoordinate(value: string | undefined, message: string): number {
  requireArg(value, message);
  if (!/^[0-9]+$/.test(value)) {
    throw new Error(`invalid coordinate: ${value}`);
  }
  const coordinate = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(coordinate)) {
    throw new Error(`invalid coordinate: ${value}`);
  }
  return coordinate;
}

function parseSignedNumber(value: string | undefined, message: string): number {
  requireArg(value, message);
  if (!/^-?[0-9]+(?:\.[0-9]+)?$/.test(value)) {
    throw new Error(`invalid number: ${value}`);
  }
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) {
    throw new Error(`invalid number: ${value}`);
  }
  return number;
}

function parsePositiveInteger(value: string | undefined, message: string): number {
  const number = parseCoordinate(value, message);
  if (number < 1) {
    throw new Error(`invalid positive integer: ${value}`);
  }
  return number;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
