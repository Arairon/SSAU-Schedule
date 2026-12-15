import Elysia from "elysia"
import z from "zod"

import { findGroupsOrTeachersInSsau } from "@/server/ssau/search"
import { rateLimit } from "@/server/lib/rateLimit"
import type { WithAuth } from "./auth"

export const app = new Elysia<"/search", WithAuth>({ prefix: "/search" })
  .get(
    "/",
    async ({ query, auth, status }) => {
      if (!auth) {
        return status(403, "Unauthorized")
      }

      // Backed by ssau.ru/rasp/search with a 30-day in-memory cache and
      // in-flight dedup; results are upserted into the DB, so the returned
      // ids are immediately valid for the schedule endpoints.
      return await findGroupsOrTeachersInSsau(query.query)
    },
    {
      beforeHandle: rateLimit({
        bucket: "search",
        limit: 30,
        windowMs: 60_000,
      }),
      query: z.object({
        query: z.string().min(1),
      }),
    },
  )
