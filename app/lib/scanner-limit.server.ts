import { createHash } from "node:crypto";

/**
 * Per-caller throttle for the public scanner.
 *
 * Why this exists: every other limit in scanner.server.ts protects the store
 * being scanned — request budget, concurrency, stop-on-429. None of them
 * protects the *next* store. Without a caller-side limit, a loop that swaps the
 * domain on each request turns this page into a free scraping proxy, and a
 * scanner that can be aimed at arbitrary shops is no longer an audit tool.
 *
 * Two windows, because they catch different things. The hourly cap stops a
 * burst: one script walking a list as fast as it can. The daily cap stops the
 * slow version of the same thing — ten an hour, every hour, all day — which the
 * hourly window alone would happily allow 240 times.
 *
 * What it stores: a truncated SHA-256 of the caller's IP and two counters, in
 * memory, for at most a day. Not the IP itself, not the domain, not the report.
 * Nothing is written to disk or to the database, and a cold start clears the
 * lot. This is a rate limiter, not analytics.
 *
 * Known limit: on Vercel each function instance has its own memory, so the real
 * allowance is (instances × these numbers). That is accepted rather than
 * engineered around: a per-instance cap still stops a single script, and the
 * alternative — a shared store keyed by IP — would mean persisting caller
 * identity, which is exactly what the privacy page promises we don't do.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Scans allowed per caller per hour. Stops a burst. */
const MAX_PER_HOUR = 10;

/** Scans allowed per caller per rolling day. Stops the slow trickle. */
const MAX_PER_DAY = 50;

/** Above this many tracked callers, drop the oldest windows. */
const MAX_ENTRIES = 5000;

type Entry = {
  hourCount: number;
  hourStart: number;
  dayCount: number;
  dayStart: number;
};

const buckets = new Map<string, Entry>();

export type LimitVerdict =
  | { allowed: true; remainingHour: number; remainingDay: number }
  | {
      allowed: false;
      /** Which window ran out — the page words the two differently. */
      scope: "hour" | "day";
      retryAfterSec: number;
    };

function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 16);
}

/**
 * Identifies the caller without keeping who they are.
 *
 * Vercel sets `x-forwarded-for` on every request; the left-most entry is the
 * client. Returns null when neither header is present (local dev, or a proxy
 * that strips them), and a null key is deliberately not throttled — failing
 * closed there would break the page for everyone behind a header-stripping
 * proxy, and an anonymous caller still cannot exceed one store per request
 * without the domain-swap pattern this is aimed at.
 */
export function callerKey(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  const real = request.headers.get("x-real-ip");
  const ip = (forwarded ? forwarded.split(",")[0] : real)?.trim();
  if (!ip) return null;
  return hashIp(ip);
}

export function checkScanLimit(key: string | null): LimitVerdict {
  if (!key) {
    return { allowed: true, remainingHour: MAX_PER_HOUR, remainingDay: MAX_PER_DAY };
  }

  const now = Date.now();
  let entry = buckets.get(key);
  if (!entry) {
    entry = { hourCount: 0, hourStart: now, dayCount: 0, dayStart: now };
    buckets.set(key, entry);
    evictIfNeeded(now);
  }

  // Roll each window independently: a caller who goes quiet for an hour gets
  // their hourly allowance back without losing the day's running total.
  if (now - entry.hourStart >= HOUR_MS) {
    entry.hourStart = now;
    entry.hourCount = 0;
  }
  if (now - entry.dayStart >= DAY_MS) {
    entry.dayStart = now;
    entry.dayCount = 0;
  }

  // Day first: when both are spent, the longer wait is the honest answer.
  if (entry.dayCount >= MAX_PER_DAY) {
    return {
      allowed: false,
      scope: "day",
      retryAfterSec: Math.ceil((entry.dayStart + DAY_MS - now) / 1000),
    };
  }
  if (entry.hourCount >= MAX_PER_HOUR) {
    return {
      allowed: false,
      scope: "hour",
      retryAfterSec: Math.ceil((entry.hourStart + HOUR_MS - now) / 1000),
    };
  }

  entry.hourCount += 1;
  entry.dayCount += 1;

  return {
    allowed: true,
    remainingHour: MAX_PER_HOUR - entry.hourCount,
    remainingDay: MAX_PER_DAY - entry.dayCount,
  };
}

/**
 * Cheap eviction. Called only when a new caller appears, and only sorts when
 * the map is already over the ceiling.
 */
function evictIfNeeded(now: number) {
  if (buckets.size <= MAX_ENTRIES) return;
  for (const [k, v] of buckets) {
    if (now - v.dayStart >= DAY_MS) buckets.delete(k);
  }
  if (buckets.size <= MAX_ENTRIES) return;
  const oldest = [...buckets.entries()]
    .sort((a, b) => a[1].dayStart - b[1].dayStart)
    .slice(0, buckets.size - MAX_ENTRIES);
  for (const [k] of oldest) buckets.delete(k);
}
