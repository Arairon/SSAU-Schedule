import type { User } from "@/server/generated/prisma/client"
import axios from "axios"
import log from "@/server/logger"
import { getYearIdFromRealYear } from "@ssau-schedule/shared/date"
import type { WeekObject } from "@/server/lib/week"
import { WeekResponseSchema } from "../schemas/schedule"

/**
 * Fetch a week's schedule from the LK proxy endpoint and validate it
 * against the response schema. The most fragile part of the LK update
 * pipeline — kept separate so it can be tested against saved fixtures.
 */
export async function fetchLkWeekSchedule(
  user: User,
  week: WeekObject,
  opts?: { loggingTag?: string },
) {
  const res = await axios.get(
    "https://lk.ssau.ru/api/proxy/timetable/get-timetable",
    {
      headers: {
        Cookie: user.authCookie, // lkUser
      },
      params: {
        yearId: getYearIdFromRealYear(week.year),
        week: week.number,
        groupId: week.groupId,
        userType: "student",
      },
      timeout: 30_000,
    },
  )
  const {
    //success,
    error,
    data: weekSched,
  } = WeekResponseSchema.safeParse(res.data)
  if (error) {
    log.error(
      `Error receiving schedule. ${week.id} (${week.owner}/${week.groupId}/${week.year}/${week.number})`,
      { user: user.id, tag: opts?.loggingTag, object: error },
    )
    throw new Error("Schedule parsing error")
  }

  if (!weekSched) {
    log.error(
      `No schedule, despite no errors in parsing ${week.id} (${week.owner}/${week.groupId}/${week.year}/${week.number})`,
      { user: user.id, tag: opts?.loggingTag },
    )
    throw new Error("Schedule parsing error")
  }

  return weekSched
}
