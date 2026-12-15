import { db } from "@/server/db"
import log from "@/server/logger"
import {
  issueAccessTokenCookie,
  issueRefreshTokenCookie,
} from "@/server/lib/authCookie"
import { createRefreshTokenFamily } from "@/server/lib/refreshToken"
import { rateLimit } from "@/server/lib/rateLimit"
import {
  consumeTgLoginCode,
  createTgLoginCode,
} from "@/server/lib/tgLoginCodes"
import Elysia from "elysia"
import z from "zod"

/**
 * Telegram login codes for the standalone webapp ("login via bot" flow).
 *
 * The proof that a user controls the tgId they claim comes from the bot:
 * either the bot claims a webapp-minted code on `/start <code>`, or the bot
 * mints a pre-claimed code on command. See lib/tgLoginCodes.ts for the store.
 */
export const app = new Elysia({ prefix: "/tgLogin" })
  .post(
    "/start",
    async ({ status }) => {
      const created = createTgLoginCode()
      if (!created) {
        return status(503, "Too many pending login codes, try again later")
      }
      return {
        code: created.code,
        expiresIn: created.expiresIn,
      }
    },
    {
      beforeHandle: rateLimit({
        bucket: "tg-login-start",
        limit: 20,
        windowMs: 10 * 60_000,
      }),
      detail: {
        description:
          "Creates a one-time login code. Send it to the bot as /start <code> to log in.",
      },
    },
  )
  .get(
    "/poll/:code",
    async ({ params, status, cookie: { accessToken, refreshToken } }) => {
      const res = consumeTgLoginCode(params.code)
      if (res.status === "gone") {
        return status(410, "Login code expired or already used")
      }
      if (res.status === "pending") {
        return { status: "pending" as const }
      }

      const dbUser =
        (await db.user.findUnique({ where: { tgId: res.tgId } })) ??
        (await db.user.create({ data: { tgId: res.tgId } }))
      const auth = {
        userId: dbUser.id,
        tgId: dbUser.tgId.toString(),
      }
      issueAccessTokenCookie(accessToken, auth, "1h")
      const refresh = await createRefreshTokenFamily(dbUser.id)
      issueRefreshTokenCookie(
        refreshToken,
        refresh.token,
        refresh.row.expiresAt,
      )
      log.info("User logged in to the webapp via a telegram login code", {
        tag: "auth",
        user: auth.tgId,
      })
      return { status: "ok" as const, auth }
    },
    {
      params: z.object({ code: z.string().min(1) }),
      detail: {
        description:
          "Polls a login code until it is claimed by the bot. Sets the access-token cookie once it resolves.",
      },
    },
  )
