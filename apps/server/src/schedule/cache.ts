import type { User } from "@/server/generated/prisma/client"
import log from "@/server/logger"
import { updateWeekForUser } from "@/server/ssau/lessons"
import type { RequestStateUpdate } from "@ssau-schedule/shared/misc"
import type { Timetable, TimetableDiff } from "@ssau-schedule/shared/timetable"

export type TimetableWeekLike = {
  timetable: Timetable | null
  cachedUntil: Date
}

export type UpdatableWeekLike = {
  updatedAt: Date
}

export type UpdateWeekResult = {
  updated: boolean
  reason: string
}

export type TimetableWithDiff = Timetable & { diff?: TimetableDiff }

export function hydrateTimetableDates(timetable: Timetable): Timetable {
  timetable.days.forEach((day) => {
    day.beginTime = new Date(day.beginTime)
    day.endTime = new Date(day.endTime)
    day.lessons.forEach((lesson) => {
      lesson.beginTime = new Date(lesson.beginTime)
      lesson.endTime = new Date(lesson.endTime)
      lesson.alts.forEach((alt) => {
        alt.beginTime = new Date(alt.beginTime)
        alt.endTime = new Date(alt.endTime)
      })
    })
  })
  return timetable
}

export function extractCachedTimetable(
  week: TimetableWeekLike,
  userId: number,
  opts?: { loggingTag?: string },
): Timetable | null {
  const now = new Date()
  if (!week.timetable) return null

  if (week.cachedUntil > now) {
    log.debug("Timetable good enough. Returning cached", {
      user: userId,
      tag: opts?.loggingTag,
    })
    return hydrateTimetableDates(week.timetable)
  }

  log.debug("Cached timetable expired.", {
    user: userId,
    tag: opts?.loggingTag,
  })
  return null
}

export async function updateWeekIfNeeded(
  user: User,
  week: UpdatableWeekLike,
  weekNumber: number,
  year: number,
  groupId: number,
  opts: {
    ignoreUpdate?: boolean
    forceUpdate?: boolean
    loggingTag?: string
  },
  updateState: (update: RequestStateUpdate<"updatingWeek" | "error">) => void,
): Promise<UpdateWeekResult> {
  if (opts.ignoreUpdate) {
    log.debug(
      `Ignoring updates and generating purely based on current db info`,
      {
        user: user.id,
        tag: opts.loggingTag,
      },
    )
    return { updated: false, reason: "ignoreUpdate" }
  }

  if (opts.forceUpdate) {
    log.debug("Requested forceUpdate. Updating week", {
      user: user.id,
      tag: opts.loggingTag,
    })
    updateState({
      state: "updatingWeek",
      message: "Updating week from SSAU",
    })
    try {
      await updateWeekForUser(user, weekNumber, {
        year,
        groupId,
        loggingTag: opts.loggingTag,
      })
      return { updated: true, reason: "forceUpdate" }
    } catch (e) {
      log.warn(`Failed to update week during forceUpdate.`, {
        user: user.id,
        tag: opts.loggingTag,
        object: { error: e },
      })
      updateState({
        state: "error",
        message:
          "Не удалось обновить расписание. Используется устаревшее расписание из базы данных.",
      })
      return { updated: false, reason: "error" }
    }
  }

  if (Date.now() - week.updatedAt.getTime() > 86400_000) {
    // 1 day
    log.debug("Week updatedAt too old. Updating week", {
      user: user.id,
      tag: opts.loggingTag,
    })
    updateState({
      state: "updatingWeek",
      message: "Updating week from SSAU",
    })
    try {
      await updateWeekForUser(user, weekNumber, {
        year,
        groupId,
        loggingTag: opts.loggingTag,
      })
      return { updated: true, reason: "weekTooOld" }
    } catch (error) {
      log.warn(`Failed to update week.`, {
        user: user.id,
        tag: opts.loggingTag,
        object: { error },
      })
      updateState({
        state: "error",
        message:
          "Не удалось обновить расписание. Используется устаревшее расписание из базы данных.",
      })
      return { updated: false, reason: "error" }
    }
  }

  log.debug("Week updatedAt looks good. Not updating from ssau", {
    user: user.id,
    tag: opts.loggingTag,
  })
  return { updated: false, reason: "weekUpToDate" }
}
