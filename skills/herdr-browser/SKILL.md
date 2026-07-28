---
name: herdr-browser
description: Connect browser automation tools to a Chromium view rendered inside a Herdr browser pane.
---

# Herdr Browser

Use this skill when the user wants Browser Use, PinchTab, Playwright, Chrome
DevTools MCP, or another CDP client to control the browser visible in Herdr.

Do not install `herdr-browser` globally. Discover the installed or linked plugin
root by running:

```bash
herdr plugin list --plugin official.browser --json
```

Read `result.plugins[0].plugin_root` from the JSON response. Run the CLI with
Bun from any working directory:

```bash
bun run "<plugin_root>/src/cli.ts"
```

List live browser views before connecting:

```bash
bun run "<plugin_root>/src/cli.ts" views
```

Select the intended view from its `view_id`, `pane_id`, URL, title, and tabs.
Never guess when more than one view is present. Connect with:

```bash
bun run "<plugin_root>/src/cli.ts" connect --view <view_id>
```

The response contains a view-scoped `cdp_http_url`, `browser_ws_url`, and the
currently active target. Use the browser-level endpoint so the automation tool
can create, inspect, select, and close multiple tabs in that view.

Standard CDP `Target.createTarget`, `Target.activateTarget`,
`Page.bringToFront`, and `Target.closeTarget` operations synchronize with the
Herdr tab strip and rendered target. A tool that changes only its own internal
selected-page state must also bring that page to front; local tool state is not
observable through CDP.

## WebMCP Tools

Pages may expose their own agent tools through `navigator.modelContext`
(WebMCP). Prefer these over DOM automation when present: they are the site's
own declared actions, with schemas, instead of inferred clicking.

List what the visible page offers, optionally navigating first:

```bash
bun run "<plugin_root>/src/cli.ts" webmcp-tools [url]
```

Execute a listed tool by name, with arguments matching its `inputSchema`. A
trailing URL navigates first, saving a separate command; pass `'{}'` explicitly
for a tool that takes no arguments, or the URL is read as the argument JSON:

```bash
bun run "<plugin_root>/src/cli.ts" webmcp-call <name> '<argsJson>' [url]
```

Results over 8 KiB print as a truncated preview with `truncated` and `bytes`.
Pass `--output PATH` to write the whole result to disk and keep only a
`saved_to` summary on stdout — worth doing up front for a tool you expect to be
chatty, or one you would rather not call twice. Calling a name the page does not
have fails with the list of names it does have, so a wrong guess costs one call
rather than a re-listing.

Both commands print the evaluated result under `value`, wrapped in an envelope
naming where the answer came from: `source`, `tool`, `url`, `visible`, and
`pane_id`. Inside `value`, `supported: false` means this browser has no WebMCP
automation surface (`registrationApi` reports separately whether the page-side
API exists); an empty `tools` array means the page registered none.

**`visible: false` means the user cannot see this browser.** A view can exist
with no pane, in which case every command still succeeds against an off-screen
Chromium. A warning goes to stderr; open a real browser pane before continuing.
Terminal panes never count, whatever their title, and `herdr pane split` creates
terminals — only
`herdr plugin pane open --plugin official.browser --entrypoint browser` creates
a browser pane.

Tools that register from deferred scripts appear a moment after navigation, so
`webmcp-tools <url>` waits for the platform's `toolchange` event before
reporting an empty list. Listing an already-loaded page does not wait.

Read-style tools are safe to call for discovery. Ask the user first for
anything that mutates state or starts a side-effectful flow — checkout,
purchase, authentication, order changes, form submission, or deletion — even
when the page describes it benignly. A tool's `annotations` may carry the
author's own `readOnlyHint`; treat it as a claim, not proof.

State in your answer which tool and page produced it — live page data is
otherwise indistinguishable from your own recall.

This targets the `navigator.modelContextTesting` surface in Chrome behind
`--enable-features=WebModelContext,WebMCPTesting`. The proposal is moving (the
current draft favours `document.modelContext` and `getTools()`), so treat this
as an experimental adapter that may need updating as Chrome changes.

Tool bootstrap:

- Browser Use: set `BU_CDP_URL` to `cdp_http_url` or `BU_CDP_WS` to
  `browser_ws_url`.
- PinchTab: enable its external attach policy, then attach a bridge to
  `browser_ws_url` or `cdp_http_url`.
- Playwright: call `chromium.connectOverCDP(cdp_http_url)`.
- Playwright MCP: pass `--cdp-endpoint=<cdp_http_url>`.
- Chrome DevTools MCP: pass `--browser-url=<cdp_http_url>`.

Herdr Browser owns Chromium lifecycle. Closing a connected automation client
disconnects it from the gateway without terminating Chromium. Closing the Herdr
browser pane closes its view and gateway.
