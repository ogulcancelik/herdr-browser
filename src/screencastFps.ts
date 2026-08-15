import type { ScreencastAckPolicy } from "./screencastAckPacer";
import { DEFAULT_ACK_POLICY } from "./screencastAckPacer";

export const DEFAULT_PASSIVE_FPS = DEFAULT_ACK_POLICY.passiveFps;
export const DEFAULT_INTERACTIVE_FPS = DEFAULT_ACK_POLICY.interactiveFps;
export const MIN_SCREENCAST_FPS = 1;
export const MAX_SCREENCAST_FPS = 120;

export function validScreencastFps(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_SCREENCAST_FPS &&
    value <= MAX_SCREENCAST_FPS
  );
}

function configuredFps(raw: string | undefined, fallback: number): number {
  const value = Number.parseInt(raw ?? "", 10);
  return validScreencastFps(value) ? value : fallback;
}

// The interactive ceiling is raised to the passive one when it is configured
// below it, so a lower "boost" rate can never make direct input feel slower
// than an idle page.
export function configuredAckPolicy(
  env: NodeJS.ProcessEnv = process.env,
): ScreencastAckPolicy {
  const passiveFps = configuredFps(env.HERDR_BROWSER_PASSIVE_FPS, DEFAULT_PASSIVE_FPS);
  const interactiveFps = configuredFps(
    env.HERDR_BROWSER_INTERACTIVE_FPS,
    DEFAULT_INTERACTIVE_FPS,
  );
  return {
    passiveFps,
    interactiveFps: Math.max(passiveFps, interactiveFps),
    interactionBoostMs: DEFAULT_ACK_POLICY.interactionBoostMs,
  };
}
