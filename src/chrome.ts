import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { EventEmitter } from "node:events";

import { chromeProfileDir, ensurePrivateDir } from "./paths";

const CHROME_CANDIDATES = [
  "google-chrome-stable",
  "google-chrome",
  "chromium",
  "chromium-browser",
  "chrome",
];

export type ChromeInstance = {
  executable: string;
  port: number;
  profileDir: string;
  process: ChromeProcess;
  browserWebSocketUrl: string;
  /** Recent stderr lines kept for crash diagnostics; bounded, not the full history. */
  recentStderr: () => string;
  close: () => Promise<void>;
};

// A subset of node:child_process's ChildProcess, satisfied either by a real
// spawned process (headless / non-macOS headful) or by PidTrackedProcess
// (macOS headful, launched via `open`; see launchHeadfulViaOpen). stderr is
// nullable because `open`-launched Chrome's stderr isn't ours to read.
type ChromeProcess = {
  readonly pid: number | undefined;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  readonly killed: boolean;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  off(event: "exit", listener: (...args: unknown[]) => void): unknown;
  stderr: {
    on(event: "data", listener: (chunk: Buffer) => void): unknown;
    off(event: "data", listener: (chunk: Buffer) => void): unknown;
  } | null;
};

const STDERR_RING_BUFFER_MAX_LINES = 20;

export async function launchChrome(): Promise<ChromeInstance> {
  const executable = await findChromeExecutable();
  const port = await findFreePort();
  const profileDir = chromeProfileDir();
  await ensurePrivateDir(profileDir);
  const headful = isHeadfulRequested();
  if (headful && process.platform !== "darwin" && !hasDisplayServer()) {
    // Without a display server, headful Chrome exits within the first
    // second (missing X/Wayland), which waitForBrowserWebSocketUrl only
    // reports as a 10s timeout with a buried stderr line. This is the
    // platform this plugin actually runs unattended on (VPS panes), so a
    // clear upfront error beats a slow, confusing one.
    throw new Error(
      "HERDR_BROWSER_HEADFUL requires a display server (DISPLAY or " +
      "WAYLAND_DISPLAY) on Linux; platform passkey prompts are macOS-only " +
      "in this fork regardless.",
    );
  }

  const flags = [
    // Headful is opt-in via HERDR_BROWSER_HEADFUL: a native OS window is the
    // only thing that can render platform passkey prompts (Touch ID etc.),
    // which headless Chrome has no surface for.
    ...(headful ? ["--window-size=1280,900", "--window-position=100,100"] : ["--headless=new"]),
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-background-timer-throttling",
    "--disable-client-side-phishing-detection",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    // ElasticOverscroll: macOS trackpad momentum keeps delivering wheel notches
    // for ~2s after the fingers lift. At a scroll boundary each one rubber-bands
    // the page, which is a repaint with scrollY pinned, so the pane visibly
    // jitters while nothing is actually scrolling.
    "--disable-features=Translate,ElasticOverscroll",
    "--disable-hang-monitor",
    "--disable-popup-blocking",
    "--disable-prompt-on-repost",
    // Synthetic CDP wheel events carry non-precise deltas, so Chromium smooth-
    // scroll animates each one. A terminal delivers scrolling as a stream of
    // fixed notches; overlapping per-notch animations rubber-band visibly at
    // scroll boundaries. Instant application matches trackpad expectations.
    "--disable-smooth-scrolling",
    "--disable-sync",
    "--metrics-recording-only",
    "--mute-audio",
    "about:blank",
  ];

  // A direct spawn() of the Chrome binary renders fine over CDP but macOS
  // never shows the window (System Events reports 0 windows) unless this
  // process is itself running inside a GUI/Aqua session's bootstrap
  // namespace -- which it usually isn't (terminal tool sandboxes, agent
  // harnesses, etc). Going through `open -na`, i.e. LaunchServices, is what
  // actually registers the window with WindowServer. Only worth the extra
  // pid-tracking indirection for headful, where a visible window is the
  // entire point; headless has no window to fail to show.
  const appBundle = headful && process.platform === "darwin" ? chromeAppBundle(executable) : null;
  const { chrome, close } = appBundle
    ? await launchHeadfulViaOpen(appBundle, port, flags)
    : launchDirect(executable, flags);

  let browserWebSocketUrl: string;
  try {
    browserWebSocketUrl = await waitForBrowserWebSocketUrl(port, chrome);
  } catch (error) {
    await close();
    throw error;
  }

  // The startup accumulator is detached once Chrome is up; this ring buffer
  // takes over so stderr doesn't grow unboundedly for the daemon's lifetime
  // while still keeping recent lines for crash diagnostics.
  const stderrRing = createStderrRingBuffer(STDERR_RING_BUFFER_MAX_LINES);
  chrome.stderr?.on("data", (chunk: Buffer) => stderrRing.append(chunk.toString()));

  return {
    executable,
    port,
    profileDir,
    process: chrome,
    browserWebSocketUrl,
    recentStderr: () => stderrRing.snapshot(),
    close,
  };
}

function launchDirect(executable: string, flags: string[]): { chrome: ChromeProcess; close: () => Promise<void> } {
  const chrome = spawn(executable, flags, {
    stdio: ["ignore", "ignore", "pipe"],
  }) as ChromeProcess;

  async function close() {
    if (!chrome.killed && !hasChromeExited(chrome)) {
      chrome.kill("SIGTERM");
    }
    if (await waitForChromeExit(chrome, 1_500)) {
      return;
    }
    chrome.kill("SIGKILL");
    if (!await waitForChromeExit(chrome, 5_000)) {
      throw new Error("Chrome did not exit and may still hold profile lock");
    }
  }

  return { chrome, close };
}

async function launchHeadfulViaOpen(
  appBundle: string,
  port: number,
  flags: string[],
): Promise<{ chrome: ChromeProcess; close: () => Promise<void> }> {
  const opener = spawn("open", ["-na", appBundle, "--args", ...flags], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let openStderr = "";
  opener.stderr.on("data", (chunk: Buffer) => {
    openStderr += chunk.toString();
  });
  const openExitCode = await new Promise<number | null>((resolve) => {
    opener.once("exit", (code) => resolve(code));
  });
  if (openExitCode !== 0) {
    throw new Error(`"open -na" failed to launch Chrome (exit ${openExitCode}): ${openStderr.trim()}`);
  }

  const pid = await findChromeBrowserPid(port, 10_000);
  if (pid === null) {
    throw new Error(`launched Chrome via "open" but could not find its process for port ${port}`);
  }
  const chrome = new PidTrackedProcess(pid);

  async function close() {
    if (!chrome.killed) {
      chrome.kill("SIGTERM");
    }
    if (await waitForChromeExit(chrome, 1_500)) {
      return;
    }
    chrome.kill("SIGKILL");
    await waitForChromeExit(chrome, 5_000);
  }

  return { chrome, close };
}

// `open`'s own process exits immediately after handing off to LaunchServices;
// the actual Chrome browser process (and its renderer/GPU helpers, which
// inherit the same --remote-debugging-port in their command line) starts
// asynchronously. Poll for it and filter out helpers by their --type= flag,
// same signature staleChrome.ts uses to identify a Chrome pid.
async function findChromeBrowserPid(port: number, timeoutMs: number): Promise<number | null> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    // "--" stops pgrep from parsing the pattern itself as a flag, since it
    // starts with a dash (BSD pgrep, unlike GNU, doesn't accept "--foo" as a
    // plain positional argument without this).
    const result = Bun.spawnSync(["pgrep", "-f", "--", `--remote-debugging-port=${port}`], {
      stdout: "pipe",
      stderr: "ignore",
    });
    if (result.exitCode === 0) {
      const pids = new TextDecoder().decode(result.stdout).trim().split("\n").filter(Boolean).map(Number);
      for (const pid of pids) {
        if (isMainChromeProcess(pid)) {
          return pid;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

function isMainChromeProcess(pid: number): boolean {
  const result = Bun.spawnSync(["ps", "-p", String(pid), "-o", "command="], {
    stdout: "pipe",
    stderr: "ignore",
  });
  if (result.exitCode !== 0) {
    return false;
  }
  const command = new TextDecoder().decode(result.stdout);
  return !command.includes("--type=");
}

// EventEmitter-backed stand-in for node:child_process's ChildProcess, used
// when Chrome was launched via `open` and we only ever get its pid, not a
// handle we spawned ourselves. Exit is detected by polling kill(pid, 0)
// rather than a native 'exit' event, since we're not this process's parent.
class PidTrackedProcess extends EventEmitter implements ChromeProcess {
  readonly pid: number;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  readonly stderr = null;
  private readonly pollTimer: ReturnType<typeof setInterval>;

  constructor(pid: number) {
    super();
    this.pid = pid;
    this.pollTimer = setInterval(() => {
      if (this.killed || isProcessAlive(this.pid)) {
        return;
      }
      this.exitCode = 0;
      clearInterval(this.pollTimer);
      this.emit("exit", this.exitCode, this.signalCode);
    }, 1_000);
    this.pollTimer.unref();
  }

  get killed(): boolean {
    return this.exitCode !== null || this.signalCode !== null;
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    if (this.killed) {
      return false;
    }
    try {
      process.kill(this.pid, signal);
      return true;
    } catch {
      return false;
    }
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function createStderrRingBuffer(maxLines: number): { append: (chunk: string) => void; snapshot: () => string } {
  const lines: string[] = [];
  let partial = "";
  return {
    append(chunk: string) {
      partial += chunk;
      const segments = partial.split("\n");
      partial = segments.pop() ?? "";
      for (const line of segments) {
        lines.push(line);
        if (lines.length > maxLines) {
          lines.shift();
        }
      }
    },
    snapshot() {
      return [...lines, ...(partial ? [partial] : [])].join("\n");
    },
  };
}

async function waitForChromeExit(chrome: ChromeProcess, timeoutMs: number): Promise<boolean> {
  if (hasChromeExited(chrome)) {
    return true;
  }
  return await new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      chrome.off("exit", onExit);
      resolve(hasChromeExited(chrome));
    }, timeoutMs);
    chrome.once("exit", onExit);
  });
}

/**
 * Headful mode exists solely so platform authenticators (Touch ID / iCloud
 * Keychain passkeys) have a real OS window to prompt in. Default stays
 * headless so the terminal-embedded Kitty screencast workflow is untouched.
 */
export function isHeadfulRequested(env: Record<string, string | undefined> = process.env): boolean {
  return env.HERDR_BROWSER_HEADFUL === "1";
}

export function hasDisplayServer(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.DISPLAY?.trim() || env.WAYLAND_DISPLAY?.trim());
}

/**
 * Extracts the outermost .app bundle from an executable path, e.g.
 * ".../Google Chrome.app/Contents/MacOS/Google Chrome" -> ".../Google Chrome.app".
 * Non-greedy so a nested bundle (Contents/Frameworks/.../Helper.app/...)
 * doesn't shadow the outer one `open -na` needs for headful launch.
 * Returns null for non-bundle executables (e.g. a Homebrew chromium binary),
 * which fall back to a direct spawn().
 */
export function chromeAppBundle(executable: string): string | null {
  const match = executable.match(/^(.*?\.app)\//);
  return match ? match[1] : null;
}

export function hasChromeExited(
  chrome: Pick<ChromeProcess, "exitCode" | "signalCode">,
): boolean {
  return chrome.exitCode !== null || chrome.signalCode !== null;
}

async function findChromeExecutable(): Promise<string> {
  if (process.env.HERDR_BROWSER_CHROME) {
    return process.env.HERDR_BROWSER_CHROME;
  }

  if (process.platform === "darwin") {
    const applicationExecutables = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      join(homedir(), "Applications/Chromium.app/Contents/MacOS/Chromium"),
    ];
    for (const executable of applicationExecutables) {
      try {
        await access(executable);
        return executable;
      } catch {
        // Try the next standard application location.
      }
    }
  }

  for (const candidate of CHROME_CANDIDATES) {
    const result = Bun.spawnSync(["which", candidate], {
      stdout: "pipe",
      stderr: "ignore",
    });
    if (result.exitCode === 0) {
      const path = new TextDecoder().decode(result.stdout).trim();
      if (path.length > 0) {
        return path;
      }
    }
  }

  throw new Error(
    "could not find Chrome/Chromium; set HERDR_BROWSER_CHROME to the executable path",
  );
}

async function findFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close();
      if (address && typeof address === "object") {
        resolve(address.port);
      } else {
        reject(new Error("failed to allocate a local port"));
      }
    });
    server.on("error", reject);
  });
}

async function waitForBrowserWebSocketUrl(
  port: number,
  chrome: ChromeProcess,
): Promise<string> {
  let stderr = "";
  const onData = (chunk: Buffer) => {
    stderr += chunk.toString();
  };
  chrome.stderr?.on("data", onData);

  try {
    const started = Date.now();
    while (Date.now() - started < 10_000) {
      if (hasChromeExited(chrome)) {
        throw new Error(`Chrome exited early: ${stderr.trim()}`);
      }

      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (response.ok) {
          const body = await response.json() as { webSocketDebuggerUrl?: string };
          if (body.webSocketDebuggerUrl) {
            return body.webSocketDebuggerUrl;
          }
        }
      } catch {
        // Chrome is still starting.
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error(`timed out waiting for Chrome CDP endpoint: ${stderr.trim()}`);
  } finally {
    // Startup accumulation stops here regardless of outcome; the caller
    // attaches a small ring buffer for ongoing crash diagnostics on success.
    chrome.stderr?.off("data", onData);
  }
}
