import { db } from "@/server/db"
import { findGroup } from "@/server/ssau/search"
import { schedule } from "@/server/schedule/requests"
import { stringBool } from "@/server/lib/misc"
import { detectImageMimeType } from "@ssau-schedule/shared/utils"
import { getYearIdFromRealYear } from "@ssau-schedule/shared/date"
import { rateLimit } from "@/server/lib/rateLimit"
import type { WithAuth } from "./auth"
import Elysia from "elysia"
import z from "zod"
import type { TimetableWithDiff } from "@ssau-schedule/shared/timetable"

export const app = new Elysia<"/schedule", WithAuth>({ prefix: "/schedule" })
  .get(
    "/",
    async ({ query, auth, status }) => {
      if (!auth) {
        return status(403, "Unauthorized")
      }

      const user = (await db.user.findUnique({ where: { id: auth.userId } }))!

      if (query.teacherId) {
        // Teacher schedules are always non-personal (built from common
        // group weeks), so no military/subgroup/IET personalization applies.
        const timetable = await schedule.getTeacherTimetable(
          user,
          query.week,
          query.teacherId,
          { ignoreCached: query.ignoreCached },
        )
        return timetable
      }

      let groupId: number | undefined = undefined
      if (query.groupId || query.group) {
        if (query.groupId) {
          groupId = (
            await findGroup({
              groupId: query.groupId,
            })
          )?.id
        } else if (query.group) {
          groupId = (
            await findGroup({
              groupName: query.group,
            })
          )?.id
        }
      }

      const timetable = await schedule.getTimetable(user, query.week, {
        ignoreCached: query.ignoreCached,
        groupId: (groupId ?? 0) || undefined,
        year:
          query.year !== undefined
            ? getYearIdFromRealYear(query.year)
            : undefined,
      })

      return timetable as TimetableWithDiff
    },
    {
      beforeHandle: rateLimit({
        bucket: "schedule",
        limit: 60,
        windowMs: 60_000,
      }),
      query: z.object({
        week: z.coerce.number().optional().default(0),
        group: z.string().optional(),
        groupId: z.coerce.number().optional(),
        teacherId: z.coerce.number().optional(), // Mutually exclusive with group/groupId; wins if both are sent
        year: z.coerce.number().optional(), // Real year, e.g. 2025
        ignoreCached: stringBool, // Custom lessons invalidate the cache on change, so caching is safe by default
      }).refine((obj) => {
        return !(
          (obj.group || obj.groupId) && (obj.teacherId)
        )
      }, { error: "Passing teacherId is not allowed when group/groupId is passed" }),
    },
  )
  .get(
    "/image/:hash/:stylemap",
    async ({ params, status, set }) => {
      const image = await db.weekImage.findUnique({
        where: {
          stylemap_timetableHash: {
            stylemap: params.stylemap,
            timetableHash: params.hash,
          },
          validUntil: { gt: new Date() },
        },
      })

      if (!image) {
        return status(404, "Image not found")
      }

      const imageBuffer = Buffer.from(image.data, "base64")
      set.headers["content-type"] = detectImageMimeType(imageBuffer)
      return imageBuffer
    },
    { params: z.object({ hash: z.string(), stylemap: z.string() }) },
  )
