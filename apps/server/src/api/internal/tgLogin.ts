import { createTgLoginCode, claimTgLoginCode } from "@/server/lib/tgLoginCodes"
import Elysia from "elysia"
import z from "zod"

export const app = new Elysia()
  .post(
    "/create",
    async ({ body, status }) => {
      const created = createTgLoginCode({ tgId: body.tgId })
      if (!created) {
        return status(503, "Too many pending login codes")
      }
      return {
        code: created.code,
        expiresIn: created.expiresIn,
      }
    },
    {
      body: z.object({ tgId: z.coerce.bigint() }),
      detail: {
        description:
          "Mints a pre-authorized login code for a tgId (used by /app to hand the user a login link)",
      },
    },
  )
  .post(
    "/claim",
    async ({ body, status }) => {
      const res = claimTgLoginCode(body.code, body.tgId)
      switch (res) {
        case "ok":
          return { ok: true }
        case "notFound":
          return status(404, "Code not found or already used")
        case "expired":
          return status(410, "Code expired")
        case "alreadyClaimed":
          return status(409, "Code already claimed by another user")
      }
    },
    {
      body: z.object({
        code: z.string().min(1),
        tgId: z.coerce.bigint(),
      }),
      detail: {
        description:
          "Binds the sender's tgId to a pending login code (used on /start <code>)",
      },
    },
  )
