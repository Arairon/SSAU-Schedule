import { createHash, randomBytes } from "node:crypto"
import log from "@/server/logger"

/**
 * In-memory one-time login codes for authenticating the standalone webapp via
 * Telegram ("webapp -> bot" and "bot -> webapp" flows). Codes are deliberately
 * not stored in the database: they are short-lived (CODE_TTL_MS), one-time, and
 * restarting the server invalidating them all is acceptable.
 *
 * Codes are stored keyed by their sha256 hash so a memory dump does not
 * directly reveal usable login codes.
 */

const CODE_TTL_MS = 5 * 60 * 1000
/** Upper bound on live codes to keep the unauthenticated /start endpoint from exhausting memory */
const MAX_PENDING_CODES = 500
const SWEEP_INTERVAL_MS = 60_000

type PendingCode = {
  createdAt: number
  expiresAt: number
  /** tgId is set when minted by the bot (pre-authorized) or claimed by the bot later */
  tgId: bigint | null
  consumed: boolean
}

const pendingCodes = new Map<string, PendingCode>()

function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("base64url")
}

function sweep() {
  const now = Date.now()
  for (const [key, entry] of pendingCodes) {
    if (entry.consumed || entry.expiresAt <= now) {
      pendingCodes.delete(key)
    }
  }
}

const sweeper = setInterval(sweep, SWEEP_INTERVAL_MS)
sweeper.unref?.()

export type CreatedTgLoginCode = {
  code: string
  /** Unix ms */
  expiresAt: number
  /** Seconds until expiry, rounded down */
  expiresIn: number
}

export function createTgLoginCode(
  { tgId = null }: { tgId?: bigint | null } = {},
): CreatedTgLoginCode | null {
  sweep()
  if (pendingCodes.size >= MAX_PENDING_CODES) {
    log.warn("Refusing to create a tg login code: too many pending codes", {
      tag: "auth",
      user: "tg-login",
    })
    return null
  }

  const code = randomBytes(16).toString("base64url")
  const expiresAt = Date.now() + CODE_TTL_MS
  pendingCodes.set(hashCode(code), {
    createdAt: Date.now(),
    expiresAt,
    tgId,
    consumed: false,
  })

  return {
    code,
    expiresAt,
    expiresIn: Math.floor((expiresAt - Date.now()) / 1000),
  }
}

export type ClaimTgLoginCodeResult =
  | "ok"
  | "notFound"
  | "expired"
  | "alreadyClaimed"

/** Binds a tgId to a pending code ("webapp -> bot" flow, bot side) */
export function claimTgLoginCode(
  code: string,
  tgId: bigint,
): ClaimTgLoginCodeResult {
  const key = hashCode(code)
  const entry = pendingCodes.get(key)
  if (!entry || entry.consumed) return "notFound"
  if (entry.expiresAt <= Date.now()) {
    pendingCodes.delete(key)
    return "expired"
  }
  if (entry.tgId !== null) return "alreadyClaimed"

  entry.tgId = tgId
  return "ok"
}

export type ConsumeTgLoginCodeResult =
  | { status: "pending" }
  | { status: "ok"; tgId: bigint }
  | { status: "gone" }

/**
 * Resolves a code to the tgId that claimed it, consuming it. Codes minted by
 * the bot arrive pre-claimed, so the first consume succeeds right away.
 */
export function consumeTgLoginCode(code: string): ConsumeTgLoginCodeResult {
  const key = hashCode(code)
  const entry = pendingCodes.get(key)
  if (!entry || entry.consumed) return { status: "gone" }
  if (entry.expiresAt <= Date.now()) {
    pendingCodes.delete(key)
    return { status: "gone" }
  }
  if (entry.tgId === null) return { status: "pending" }

  pendingCodes.delete(key)
  return { status: "ok", tgId: entry.tgId }
}
