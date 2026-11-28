import "server-only";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const MAX_TRACKED_KEYS = 5_000;
const attempts = new Map<string, { failures: number; resetAt: number }>();

function prune(now: number) {
  for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key);
  while (attempts.size >= MAX_TRACKED_KEYS) attempts.delete(attempts.keys().next().value as string);
}

export function loginAllowed(key: string, now = Date.now()) {
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.delete(key);
    return true;
  }
  return entry.failures < MAX_FAILURES;
}

export function recordLoginFailure(key: string, now = Date.now()) {
  prune(now);
  const current = attempts.get(key);
  attempts.set(key, !current || current.resetAt <= now
    ? { failures: 1, resetAt: now + WINDOW_MS }
    : { ...current, failures: current.failures + 1 });
}

export function clearLoginFailures(key: string) {
  attempts.delete(key);
}
