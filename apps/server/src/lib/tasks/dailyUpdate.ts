import type { User } from "@/server/generated/prisma/client"
import log from "@/server/logger"
import { getCurrentYearId, getWeekFromDate } from "@ssau-schedule/shared/date"
import { formatBigInt } from "@ssau-schedule/shared/utils"
import { formatTimetableDiff } from "@ssau-schedule/shared/misc"
import type {
  TimetableDiff,
  TimetableLesson,
} from "@ssau-schedule/shared/timetable"
import { db } from "@/server/db"
import { lk } from "@/server/ssau/lk"
import { schedule } from "@/server/schedule/requests"
import { scheduleMessage } from "@/server/lib/misc"
import { scheduleDailyNotificationsForUser } from "./dailyNotificationScheduling"

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The daily 2 AM job: refresh current/next weeks for every user, pregenerate
 * images, notify about changes and queue the day's notifications.
 */
export async function dailyUpdate() {
  log.info(`Starting dailyUpdate`, {
    user: "dailyUpdate",
  })

  const now = new Date()
  // const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000);
  // const monthAgo = new Date(Date.now() - 30 * 24 * 3600_000);
  const today = new Date(Date.now() + 42200_000) // add half a day to ensure 'today' and not 'tonight'
  today.setHours(7, 0) // 7 AM in Europe/Samara
  const year = getCurrentYearId() // Pin the academic year for the whole run
  const rawWeekNumber =
    getWeekFromDate(now, { unclamped: true }) + (now.getDay() === 0 ? 1 : 0) // sunday is considered next week
  const shouldScheduleDailyNotifications =
    rawWeekNumber >= 1 && rawWeekNumber <= 52
  const weekNumber = Math.min(Math.max(rawWeekNumber, 1), 52) // clamp to 1-52
  await db.week.updateMany({ data: { cachedUntil: now } }) // Invalidate week timetable caches to avoid confusion
  const users = await db.user.findMany({
    where: {
      groupId: { not: null },
    },
    orderBy: { id: "asc" },
  })

  log.info(`Proceeding with:`, {
    user: "dailyUpdate",
    object: {
      userCount: users.length,
      weekNumber,
    },
    objectPretty: true,
  })

  const newLessons: TimetableLesson[] = []
  const removedLessons: TimetableLesson[] = []

  // Authed users go first, since unauthed users will likely use common weeks
  users.sort((a, b) => {
    if (a.authCookie && !b.authCookie) return -1
    if (!a.authCookie && b.authCookie) return 1
    return 0
  })

  for (const user of users) {
    try {
      log.info(`Running daily update for user ${user.tgId}`, {
        user: user.id,
        tag: "dUpd",
        object: {
          user: {
            id: user.id,
            tgId: user.tgId,
            isAuthed: !!user.authCookie,
            groupId: user.groupId,
          },
        },
      })
      const userUpdateStart = Date.now()

      // // Needs reworking
      // const isActive = user.lastActive > monthAgo;
      // if (!isActive) {
      //   log.warn(`Found inactive user: #${user.id}/${user.tgId.toString()}`, {
      //     user: "dailyUpdate",
      //   });
      //   continue;
      // }

      let isAuthed = false
      if (user.authCookie) {
        try {
          isAuthed = await lk.ensureAuth(user)
          if (!isAuthed) {
            log.warn(
              `Failed to ensure auth for user ${user.id}. Probably a lost session`,
              { user: "dailyUpdate" },
            )
            // await scheduleDailyNotificationsForUser(user, weekNumber);
            // continue;
          }
        } catch (e) {
          log.error(`Failed to ensure auth for user ${user.id}`, {
            user: "dailyUpdate",
            object: e as object,
          })
          // await scheduleDailyNotificationsForUser(user, weekNumber);
          // continue;
        }
      }

      // Update current and next weeks
      const currentWeek = await schedule.getTimetableWithImage(
        user,
        weekNumber,
        { year, forceUpdate: isAuthed, loggingTag: "dUpd" },
      )
      const nextWeek = await schedule.getTimetableWithImage(
        user,
        weekNumber + 1,
        { year, forceUpdate: isAuthed, loggingTag: "dUpd" },
      )

      await schedule.pregenerateImagesForUser(user, weekNumber + 2, 6, {
        year,
        loggingTag: "dUpd",
      }) // For now generously pregenerate whole 2 months
      await schedule.pregenerateImagesForUser(user, weekNumber - 1, -2, {
        year,
        loggingTag: "dUpd",
      }) // and 2 previous weeks for smoother scroll

      const diff = {
        added: [
          ...(currentWeek.timetable.diff?.added ?? []),
          ...(nextWeek.timetable.diff?.added ?? []),
        ],
        removed: [
          ...(currentWeek.timetable.diff?.removed ?? []),
          ...(nextWeek.timetable.diff?.removed ?? []),
        ],
        modified: [
          ...(currentWeek.timetable.diff?.modified ?? []),
          ...(nextWeek.timetable.diff?.modified ?? []),
        ],
      }

      newLessons.push(...diff.added)
      removedLessons.push(...diff.removed)

      if (diff.added.length > 0 || diff.removed.length > 0) {
        await scheduleLessonChangeNotifications(user, diff)
      }

      if (shouldScheduleDailyNotifications) {
        // DailyUpd bumps week number to 1 even if it's 0, which will cause double notifications on the first week of the year.
        await scheduleDailyNotificationsForUser(user, weekNumber, year)
      } else {
        log.debug(
          `Skipping daily notifications because week number is actually ${rawWeekNumber} and not ${weekNumber}`,
          { user: user.id, tag: "dUpd" },
        )
      }

      log.debug(
        `Finished daily update for user ${user.tgId}. Took ${formatBigInt(Date.now() - userUpdateStart)}ms`,
        {
          user: user.id,
        },
      )

      if (isAuthed) await sleep(3000) // To prevent any fun stuff on ssau's end
    } catch (e) {
      log.error(`Failed to run daily update for user #${user.id}:`, {
        user: "dailyUpdate",
        object: e as Error,
      })
    }
  }

  log.info(
    `Daily update completed. Took ${formatBigInt(Date.now() - now.getTime())}ms. Total changes: +${newLessons.length}, -${removedLessons.length}`,
    { user: "dailyUpdate" },
  )
}

async function scheduleLessonChangeNotifications(
  user: User,
  diff: TimetableDiff,
) {
  const today = new Date()
  if (today.getHours() <= 6) {
    today.setHours(6, 0, 0, 0)
  }
  if (diff.added.length + diff.removed.length === 0) {
    log.debug(`User ${user.id} has no schedule changes.`, {
      user: "scheduleChangeNotifications",
    })
    return
  }
  log.debug(
    `User ${user.id} has (+${diff.added.length}, -${diff.removed.length}) schedule changes.`,
    {
      user: "scheduleChangeNotifications",
    },
  )
  await scheduleMessage(
    user.tgId,
    today,
    `Обнаружены изменения в расписании!\n\n${formatTimetableDiff(diff, "short", 0)}`,
    { source: "dailyupd/changes" },
  )
}
