import jwt, { type SignOptions } from "jsonwebtoken"
import type { Cookie } from "elysia"
import { env } from "@/server/env"

/**
 * Shared access-token cookie settings. Scoped to /api/v0 and signed with the
 * JWT secret so the value cannot be tampered with client-side.
 */
export const accessTokenCookieOptions = {
  path: "/api/v0",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env.NODE_ENV === "production",
  secrets: env.SCHED_SERVER_JWT_SECRET,
}

export function issueAccessTokenCookie(
  accessToken: Cookie<unknown>,
  auth: { userId: number; tgId: string },
  expiresIn: SignOptions["expiresIn"],
) {
  accessToken.set({
    value: jwt.sign(auth, env.SCHED_SERVER_JWT_SECRET, { expiresIn }),
    ...accessTokenCookieOptions,
  })
}
