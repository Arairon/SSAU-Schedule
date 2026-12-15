import { createHash, randomBytes } from "crypto"
import { db } from "@/server/db"
import type { Prisma } from "@/server/generated/prisma/client"

/** Refresh token TTL granted on every issuance/rotation (sliding). */
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 3600_000
/** Hard cap on a rotation family, measured from its founder's creation. */
export const REFRESH_TOKEN_FAMILY_TTL_MS = 90 * 24 * 3600_000
/**
 * A rotated token presented within this window after its rotation is treated
 * as a benign parallel-request race (several in-flight requests sharing the
 * same stale cookie), not as token theft.
 */
export const REFRESH_TOKEN_REUSE_GRACE_MS = 30_000

const REFRESH_TOKEN_PREFIX = "schedrt_"

export type RefreshAuth = {
  userId: number
  tgId: string
}

export type RefreshResult =
  | {
      kind: "ok"
      auth: RefreshAuth
      /** Fresh token to deliver to the client (via cookie). */
      token: string
      expiresAt: Date
    }
  // Benign race: authenticate without touching refresh state.
  | { kind: "grace"; auth: RefreshAuth }
  // Stolen/abused token: the family must be revoked.
  | { kind: "reuse"; familyId: string }
  | { kind: "invalid" }

/** Unlike user-chosen secrets, a 256-bit random secret needs no slow hash. */
export function hashRefreshTokenSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex")
}

export function formatRefreshToken(publicPart: string, secret: string): string {
  return `${REFRESH_TOKEN_PREFIX}${publicPart}:${secret}`
}

export function parseRefreshToken(raw: string | null | undefined) {
  if (!raw) {
    return null
  }
  // Defensive: strip a cookie-signature suffix if one is ever applied.
  const value = raw.split(".")[0] ?? ""
  if (!value.startsWith(REFRESH_TOKEN_PREFIX)) {
    return null
  }
  const [publicPart = "", secret = ""] = value
    .slice(REFRESH_TOKEN_PREFIX.length)
    .split(":")
  if (!publicPart || !secret) {
    return null
  }
  return { publicPart, secret }
}

async function generateUniquePublicPart(client: Prisma.TransactionClient) {
  let publicPart = randomBytes(16).toString("hex")
  while (await client.userRefreshToken.findUnique({ where: { publicPart } })) {
    // Handle collisions
    publicPart = randomBytes(20).toString("hex")
  }
  return publicPart
}

/**
 * Issues the first token of a new rotation family. The founder references
 * itself via familyId, successors copy it down the chain.
 */
export async function createRefreshTokenFamily(userId: number) {
  const publicPart = await generateUniquePublicPart(db)
  const secret = randomBytes(32).toString("hex")

  const now = new Date()
  const familyExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_FAMILY_TTL_MS)

  const row = await db.userRefreshToken.create({
    data: {
      userId,
      familyId: publicPart,
      publicPart,
      tokenHash: hashRefreshTokenSecret(secret),
      expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      familyExpiresAt,
    },
  })

  return { row, token: formatRefreshToken(publicPart, secret) }
}

async function createSuccessorToken(
  client: Prisma.TransactionClient,
  parent: {
    userId: number
    familyId: string
    familyExpiresAt: Date
  },
) {
  const publicPart = await generateUniquePublicPart(client)
  const secret = randomBytes(32).toString("hex")

  const now = new Date()
  const row = await client.userRefreshToken.create({
    data: {
      userId: parent.userId,
      familyId: parent.familyId,
      publicPart,
      tokenHash: hashRefreshTokenSecret(secret),
      expiresAt: new Date(
        Math.min(
          now.getTime() + REFRESH_TOKEN_TTL_MS,
          parent.familyExpiresAt.getTime(),
        ),
      ),
      familyExpiresAt: parent.familyExpiresAt,
    },
  })

  return { row, token: formatRefreshToken(publicPart, secret) }
}

/** Revokes every still-live token of a rotation family. */
export async function revokeRefreshTokenFamily(familyId: string) {
  return (
    await db.userRefreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  ).count
}

/**
 * Validates a raw refresh token. On success rotates it: the presented token
 * is revoked inside a transaction together with minting its successor, so
 * exactly one concurrent request can claim it. Losers of that race, and any
 * request presenting a just-rotated token within the grace window, are
 * authenticated without new refresh state. A rotated token presented outside
 * the window signals reuse/theft: revoke its whole family.
 */
export async function validateAndRotateRefreshToken(
  raw: string | null | undefined,
): Promise<RefreshResult> {
  const parsed = parseRefreshToken(raw)
  if (!parsed) {
    return { kind: "invalid" }
  }

  const tokenHash = hashRefreshTokenSecret(parsed.secret)
  const token = await db.userRefreshToken.findUnique({
    where: { publicPart: parsed.publicPart },
    include: { user: true },
  })
  // Unknown publicPart, forged secret, or an expired token.
  if (token === null) {
    return { kind: "invalid" }
  }
  if (token.tokenHash !== tokenHash || token.expiresAt <= new Date()) {
    return { kind: "invalid" }
  }

  const now = new Date()

  if (token.revokedAt === null) {
    // Atomic claim: only one concurrent request may rotate the token.
    const rotated = await db.$transaction(async (tx) => {
      const claim = await tx.userRefreshToken.updateMany({
        where: { id: token.id, tokenHash: token.tokenHash, revokedAt: null },
        data: { revokedAt: now, lastUsedAt: now },
      })
      if (claim.count === 0) {
        return null
      }
      const successor = await createSuccessorToken(tx, token)
      await tx.userRefreshToken.update({
        where: { id: token.id },
        data: { rotatedToId: successor.row.id },
      })
      return successor
    })

    if (rotated) {
      return {
        kind: "ok",
        auth: {
          userId: token.userId,
          tgId: token.user.tgId.toString(),
        },
        token: rotated.token,
        expiresAt: rotated.row.expiresAt,
      }
    }
  }

  // The token was already rotated (or we just lost the claim race). Fetch the
  // fresh row to decide between a benign race and theft.
  const current = await db.userRefreshToken.findUnique({
    where: { id: token.id },
    include: { user: true },
  })
  if (!current) {
    return { kind: "invalid" }
  }
  const revokedAt = current.revokedAt
  const rotatedToId = current.rotatedToId
  if (
    revokedAt !== null &&
    rotatedToId !== null &&
    now.getTime() - revokedAt.getTime() <= REFRESH_TOKEN_REUSE_GRACE_MS
  ) {
    return {
      kind: "grace",
      auth: {
        userId: current.userId,
        tgId: current.user.tgId.toString(),
      },
    }
  }

  return { kind: "reuse", familyId: token.familyId }
}
