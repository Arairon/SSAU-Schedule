import { env } from "@/server/env"
import { getGroupWeekFromSsauRasp } from "@/server/ssau/rasp"
import { getWeekFromDate } from "@ssau-schedule/shared/date"
import { scrapeLoginRequest } from "@/server/ssau/loginScrape"
import Elysia from "elysia"
import z from "zod"

export const app = new Elysia()
  .guard({
    beforeHandle: async ({ status }) => {
      if (env.NODE_ENV !== "development") return status(403, "Forbidden")
    },
  })
  .post("/scrapeSsauLogin", async ({}) => {
    const req = await scrapeLoginRequest()

    return req
  })
  .get(
    "/rasp/schedule/json",
    async ({ query, status }) => {
      const week = query.week ?? getWeekFromDate(new Date())
      const raspSchedule = await getGroupWeekFromSsauRasp({
        groupId: query.groupId,
        selectedWeek: week,
      })

      if (raspSchedule.isErr()) {
        return status(500, "Failed to fetch schedule from SSAU RASP")
      }

      return raspSchedule.value
    },
    {
      query: z.object({
        groupId: z.coerce.number().int(),
        week: z.coerce.number().int().optional(),
      }),
    },
  )
