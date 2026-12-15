import jwt, { type SignOptions } from "jsonwebtoken"
import type { Cookie } from "elysia"
import { env } from "@/server/env"

/**
 * Transport attributes shared by both auth cookies. Deletion must re-send
 * these: the browser only deletes a cookie when name + domain + path match
 * the originally stored one.
 */
const authCookieTransportOptions = {
  path: "/api/v0",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env.NODE_ENV === "production",
}

/**
 * Shared access-token cookie settings. Scoped to /api/v0 and signed with the
 * JWT secret so the value cannot be tampered with client-side.
 */
export const accessTokenCookieOptions = {
  ...authCookieTransportOptions,
  secrets: env.SCHED_SERVER_JWT_SECRET,
}

/**
 * Refresh-token cookie settings. Not signed: the token is a 256-bit random
 * secret verified against its DB hash, a cookie signature would add nothing.
 */
export const refreshTokenCookieOptions = { ...authCookieTransportOptions }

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

export function issueRefreshTokenCookie(
  refreshToken: Cookie<unknown>,
  token: string,
  expiresAt: Date,
) {
  refreshToken.set({
    value: token,
    expires: expiresAt,
    ...refreshTokenCookieOptions,
  })
}

/**
 * Expire the auth cookies in the response.
 *
 * Elysia's Cookie.remove() takes no options and emits a pathless Set-Cookie,
 * which the browser scopes to the request's default path (e.g. /api/v0/auth)
 * — it cannot delete a cookie stored at Path=/api/v0. So we must send the
 * deletion ourselves with the same attributes the cookies were issued with:
 * name + domain + path have to match for the browser to delete them.
 */
export function clearAccessTokenCookie(accessToken: Cookie<unknown>) {
  // secrets only matters when issuing (it signs the value); a deletion
  // cookie's value is irrelevant.
  accessToken.set({
    value: "",
    expires: new Date(0),
    maxAge: 0,
    ...authCookieTransportOptions,
  })
}

export function clearRefreshTokenCookie(refreshToken: Cookie<unknown>) {
  refreshToken.set({
    value: "",
    expires: new Date(0),
    maxAge: 0,
    ...authCookieTransportOptions,
  })
}
