import Elysia from "elysia"
import z from "zod"

import { db } from "@/server/db"
import { schedule } from "@/server/schedule/requests"
import type {
  DrawableTimetable,
  Timetable,
  TimetableDiff,
  TimetableLesson,
} from "@ssau-schedule/shared/timetable"
import {
  convertLessonToTimetableLesson,
  groupContinousLessons,
  type RequestStateUpdate,
} from "@ssau-schedule/shared/misc"
import {
  getCurrentYearId,
  getWeekFromDate,
  getYearIdFromRealYear,
  semesters,
} from "@ssau-schedule/shared/date"
import { streamWithUpdates } from "@/server/lib/apiUpdateStream"
import { generateTimetableImageHtml } from "@/server/schedule/image"
import { stringBool } from "@/server/lib/misc"
import { getExampleTimetableImage } from "@/server/schedule/examples"

const scheduleRequestQuerySchema = z.object({
  userId: z.coerce.number().int(),
  week: z.coerce.number().int().default(0),

  groupId: z.coerce.number().int().optional(),
  year: z.coerce.number().int().optional(),
  // opts
  ignoreCached: stringBool,
  ignoreUpdate: stringBool,
  dontCache: stringBool,
  ignoreIet: stringBool,
  ignoreSubgroup: stringBool,
  forceUpdate: stringBool,
})

type scheduleRequestUpdateCallback = (
  update: RequestStateUpdate<"updatingWeek" | "generatingTimetable" | "error">,
) => void

// `year` in queries is a real year (e.g. 2025). Internally SSAU year ids are used.
function scheduleOpts(query: z.infer<typeof scheduleRequestQuerySchema>) {
  const { year, ...rest } = query
  return {
    ...rest,
    year: year !== undefined ? getYearIdFromRealYear(year) : undefined,
  }
}

type scheduleImageRequestUpdateCallback = (
  update: RequestStateUpdate<
    "updatingWeek" | "generatingTimetable" | "generatingImage" | "error"
  >,
) => void

type TimetableWithImageResponse = {
  timetable: Timetable & { diff?: TimetableDiff }
  image: {
    id: number
    tgId: string | null
    data: string
    timetableHash: string
    stylemap: string
  }
  requestInfo: {
    week: {
      number: number
      groupId: number
      year: number
      id: number
      createdAt: Date
      updatedAt: Date
      timetableHash: string | null
      owner: number
      cachedUntil: Date
      db_updatedAt: Date
    }
    imageFromCache: boolean
  }
}

type ImageGenerator = AsyncGenerator<
  Parameters<scheduleImageRequestUpdateCallback>[0] | TimetableWithImageResponse
>

async function* streamedScheduleResponse(ctx: {
  query: z.infer<typeof scheduleRequestQuerySchema>
  status: (code: number, message: string) => { code: number; response: string }
}) {
  const { query, status } = ctx
  const user = await db.user.findUnique({
    where: { id: query.userId },
  })

  if (!user) return status(404, "User not found")

  yield* streamWithUpdates<
    Parameters<scheduleRequestUpdateCallback>[0],
    Timetable & { diff?: TimetableDiff }
  >(
    (onUpdate) =>
      schedule.getTimetable(user, query.week, {
        ...scheduleOpts(query),
        onUpdate,
      }),
    (result) => result,
  )
}

export const app = new Elysia()
  .get(
    "/json",
    async ({ query, status }) => {
      const user = await db.user.findUnique({
        where: { id: query.userId },
      })
      if (!user) return status(404, "User not found")

      const timetable = await schedule.getTimetable(
        user,
        query.week,
        scheduleOpts(query),
      )
      return timetable as Timetable & { diff: TimetableDiff | null }
    },
    {
      query: scheduleRequestQuerySchema,
    },
  )
  .get("/json/stream", streamedScheduleResponse, {
    query: scheduleRequestQuerySchema,
  })
  .get(
    "/image",
    async ({ query, status }) => {
      const user = await db.user.findUnique({
        where: { id: query.userId },
      })
      if (!user) return status(404, "User not found")

      const { timetable, image, requestInfo } =
        await schedule.getTimetableWithImage(user, query.week, scheduleOpts(query))
      return {
        timetable,
        image: Object.assign(image, { data: image.data.toString("base64") }),
        requestInfo,
      } as TimetableWithImageResponse
    },
    {
      query: scheduleRequestQuerySchema.extend({
        stylemap: z.string().optional(),
      }),
    },
  )
  .get(
    "/image/stream",
    async function* ({ query, status, set }) {
      const user = await db.user.findUnique({
        where: { id: query.userId },
      })

      if (!user) return status(404, "User not found")

      set.headers["content-type"] = "text/event-stream"

      yield* streamWithUpdates<
        Parameters<scheduleImageRequestUpdateCallback>[0],
        Awaited<ReturnType<typeof schedule.getTimetableWithImage>>,
        TimetableWithImageResponse
      >(
        (onUpdate) =>
          schedule.getTimetableWithImage(user, query.week, {
            ...scheduleOpts(query),
            onUpdate,
          }),
        (result) => ({
          timetable: result.timetable,
          image: Object.assign(result.image, {
            data: result.image.data.toString("base64"),
          }),
          requestInfo: result.requestInfo,
        }),
      ) as ImageGenerator
    },
    {
      query: scheduleRequestQuerySchema.extend({
        stylemap: z.string().optional(),
      }),
    },
  )
  .get(
    "/image/html",
    async ({ query, status, set }) => {
      const user = await db.user.findUnique({
        where: { id: query.userId },
      })
      if (!user) return status(404, "User not found")

      const timetable = await schedule.getTimetable(
        user,
        query.week,
        scheduleOpts(query),
      )
      const html = await generateTimetableImageHtml(timetable, {
        stylemap: query.stylemap,
        showTeacher: query.showTeacher,
        showGrouplist: query.showGrouplist,
      })

      set.headers["content-type"] = "text/html"
      return html
    },
    {
      query: scheduleRequestQuerySchema.extend({
        stylemap: z.string().optional(),
        showTeacher: stringBool.default(true),
        showGrouplist: stringBool.default(false),
      }),
    },
  )
  .get(
    "/image/png",
    async ({ query, status, set }) => {
      const user = await db.user.findUnique({
        where: { id: query.userId },
      })
      if (!user) return status(404, "User not found")

      const { image } = await schedule.getTimetableWithImage(
        user,
        query.week,
        scheduleOpts(query),
      )

      set.headers["content-type"] = "image/png"
      return image.data
    },
    {
      query: scheduleRequestQuerySchema.extend({
        stylemap: z.string().optional(),
      }),
    },
  )
  .get(
    "/exams",
    async ({ query, status }) => {
      const user = await db.user.findUnique({
        where: { id: query.userId },
      })

      if (!user) return status(404, "User not found")
      if (!user.groupId) return status(400, "User has no groupId")

      const year = getCurrentYearId()
      const now = new Date()
      const currentWeek = getWeekFromDate(now)
      const semester =
        currentWeek < semesters.second.start
          ? semesters.first
          : semesters.second

      for (let i = 0; i < 5; i++) {
        const weekNumber = semester.end - i
        await schedule.getTimetable(user, weekNumber, { year })
      }

      const exams: TimetableLesson[] = (
        await db.lesson.findMany({
          where: {
            year,
            groups: {
              some: {
                id: user.groupId,
              },
            },
            type: {
              in: query.includeConsultations ? ["Exam", "Consult"] : ["Exam"],
            },
            weekNumber: {
              gte: semester.start,
              lte: semester.end,
            },
          },
          include: {
            teacher: true,
            groups: true,
          },
        })
      )
        .filter(
          (l) =>
            !!query.ignoreSubgroup ||
            !user.subgroup ||
            l.subgroup === null ||
            l.subgroup === user.subgroup,
        )
        .map(convertLessonToTimetableLesson)

      const grouped = groupContinousLessons(exams) // Since many exams span multiple lessons

      return grouped
    },
    {
      query: z.object({
        userId: z.coerce.number().int(),
        includeConsultations: z.coerce.boolean().default(false).optional(),
        ignoreSubgroup: z.coerce.boolean().default(false).optional(),
      }),
    },
  )
  .get(
    "/example",
    async ({ query }) => {
      const { stylemap } = query

      const image = await getExampleTimetableImage(stylemap)
      return image as {
        // unnecessary type assertion, calms down Elysia's type inference
        timetable: DrawableTimetable
        image: {
          id: number
          tgId: string | null
          data: string // base64
          timetableHash: string
          stylemap: string
        }
      }
    },
    {
      query: z.object({
        stylemap: z.string().default("default"),
      }),
    },
  )
