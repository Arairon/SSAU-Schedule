import { randomUUID } from "node:crypto"
import { db } from "@/server/db"
import log from "@/server/logger"
import { getUserIcsByUserId, getUserIcsByUUID } from "@/server/schedule/ics"
import type { WithAuth } from "./auth"
import Elysia from "elysia"
import z from "zod"

export const app = new Elysia<"", WithAuth>()
  .get("/ics", async ({ auth, status, set }) => {
    if (!auth) return status(403, "Unauthorized")
    const cal = await getUserIcsByUserId(auth.userId)
    if (!cal) return status(500, "Could not generate Calendar")

    set.headers["content-type"] = "text/calendar; charset=utf-8"
    return cal.data
  })
  .get(
    "/ics/:icsUUID",
    async ({ params, status, set }) => {
      const cal = await getUserIcsByUUID(params.icsUUID)
      if (!cal) return status(404, "Not found")

      set.headers["content-type"] = "text/calendar; charset=utf-8"
      return cal.data
    },
    { params: z.object({ icsUUID: z.uuid() }) },
  )
  .post(
    "/ics/rotate",
    async ({ auth, status }) => {
      if (!auth) return status(403, "Unauthorized")

      const cal = await db.userIcs.findUnique({ where: { id: auth.userId } })
      if (!cal) {
        return status(404, "No calendar feed exists yet for this user")
      }

      const uuid = randomUUID()
      await db.userIcs.update({ where: { id: auth.userId }, data: { uuid } })
      log.info("Rotated ics feed uuid", { user: auth.userId })
      return { uuid }
    },
    {
      detail: {
        description:
          "Regenerates the public ICS feed UUID, invalidating all previously issued feed URLs.",
      },
    },
  )
