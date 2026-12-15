import log from "@/server/logger"

/**
 * Minimal in-memory fixed-window rate limiter for the public API.
 *
 * Keying:
 * - Authenticated requests are keyed by userId.
 * - Unauthenticated requests are keyed by client IP: the rightmost
 *   X-Forwarded-For entry (appended by our own reverse proxy, so not
 *   spoofable), falling back to the peer address.
 *
 * Buckets are per `bucket` name, so different endpoints get independent
 * limits. State is intentionally process-local and resets on restart.
 */

type Bucket = { count: number; resetAt: number }

const buckets = new Map<string, Bucket>()

const SWEEP_INTERVAL_MS = 60_000

function sweep() {
  const now = Date.now()
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) {
      buckets.delete(key)
    }
  }
}

const sweeper = setInterval(sweep, SWEEP_INTERVAL_MS)
sweeper.unref?.()

export function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now()
  let bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    sweep()
    bucket = { count: 0, resetAt: now + windowMs }
    buckets.set(key, bucket)
  }

  bucket.count += 1
  if (bucket.count > limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    }
  }

  return { allowed: true, retryAfterSec: 0 }
}

type RateLimitContext = {
  request: Request
  server: { requestIP(request: Request): { address: string } | null } | null
  set: { headers: Record<string, unknown> }
  auth?: { userId: number } | null
}

export type RateLimitOptions = {
  /** Namespace for the counters, e.g. "key-check" */
  bucket: string
  /** Maximum requests per window per identity */
  limit: number
  /** Window size in ms */
  windowMs: number
}

/**
 * Client identity for unauthenticated requests.
 *
 * The server sits behind a reverse proxy, so the raw peer address is the
 * proxy, not the client. Per the X-Forwarded-For convention, our own proxy
 * appends the address it received the connection from to the end of the
 * chain — so the RIGHTMOST entry is the only one a client cannot spoof
 * (earlier entries may be attacker-controlled and are ignored). Falls back
 * to the direct peer when the proxy does not set the header.
 */
function clientIdentity(context: RateLimitContext): string {
  const xff = context.request.headers.get("x-forwarded-for")
  if (xff) {
    const entries = xff
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
    const rightmost = entries[entries.length - 1]
    if (rightmost) {
      return rightmost
    }
  }
  return context.server?.requestIP(context.request)?.address ?? "unknown"
}

/**
 * Elysia `beforeHandle` factory applying the fixed-window limit above.
 *
 * Requests that carry an authenticated `auth` (present on `WithAuth`
 * instances) are keyed per user; everyone else per client IP. On rejection
 * a 429 with a `Retry-After` header is returned, short-circuiting the
 * route.
 */
export function rateLimit(opts: RateLimitOptions) {
  return (context: RateLimitContext): Response | undefined => {
    const identity =
      context.auth?.userId !== undefined
        ? `u:${context.auth.userId}`
        : `ip:${clientIdentity(context)}`

    const result = consumeRateLimit(
      `${opts.bucket}:${identity}`,
      opts.limit,
      opts.windowMs,
    )
    if (result.allowed) {
      return undefined
    }

    log.warn("Rate limit hit", {
      tag: "rateLimit",
      object: { bucket: opts.bucket, identity },
    })
    context.set.headers["retry-after"] = result.retryAfterSec
    return new Response("Too many requests", { status: 429 })
  }
}
