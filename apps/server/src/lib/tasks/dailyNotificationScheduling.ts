import { LessonType, type User } from "@/server/generated/prisma/client"
import log from "@/server/logger"
import { getWeekFromDate } from "@ssau-schedule/shared/date"
import { TimeSlotMap } from "@ssau-schedule/shared/timeSlotMap"
import {
  generateTextLesson,
  generateTextLessonList,
} from "@ssau-schedule/shared/misc"
import { DayString, getUserPreferences } from "@ssau-schedule/shared/utils"
import { db } from "@/server/db"
import { schedule } from "@/server/schedule/requests"
import { botApi } from "@/server/lib/botApiClient"
import type {
  DbScheduledMessage,
  ScheduledMessage,
} from "@/server/lib/notifications"

/**
 * Composing the per-user daily notification queue: before-lessons digest,
 * next-lesson, next-day and next-week notifications.
 */
export async function scheduleDailyNotificationsForAll() {
  const now = new Date()
  const weekNumber = getWeekFromDate(now) + (now.getDay() === 0 ? 1 : 0) // if sunday - update next week
  const users = await db.user.findMany({
    where: {
      groupId: { not: null },
    },
  })
  let count = 0
  for (const user of users) {
    try {
      const res = await scheduleDailyNotificationsForUser(user, weekNumber)
      if (!res) continue
      count += res.count
    } catch (e) {
      log.error(
        `Failed to schedule messages for ${weekNumber}@${user.id}: ${e as Error}`,
        {
          user: "dailyNotificationsForAll",
        },
      )
    }
  }
  return count
}

export async function scheduleDailyNotificationsForUser(
  user: User,
  week?: number,
  year?: number, // SSAU academic year id
) {
  // const today = new Date(Date.now() + 6 * 3600_000); // add 6h to ensure 'today' and not 'tonight'
  const today = new Date()
  today.setHours(7, 0) // 7 AM in TZ (Europe/Samara)
  const weekNumber = week ?? getWeekFromDate(today)
  const preferences = getUserPreferences(user)

  if (
    !(
      preferences.notifyBeforeLessons ||
      preferences.notifyAboutNextLesson ||
      preferences.notifyAboutNextDay ||
      preferences.notifyAboutNextWeek
    )
  ) {
    log.debug(
      `User ${user.id} has no notification preferences enabled. Skipping.`,
      { user: user.id, tag: "dNf" },
    )
    return { count: 0 }
  } else {
    log.info(`Scheduling daily notifications for week ${week ?? "current"}`, {
      user: user.id,
      tag: "dNf",
    })
  }

  if (today.getDay() === 0) {
    // sunday
    return
  }

  const timetable = await schedule.getTimetable(user, weekNumber, {
    year,
    loggingTag: "dNf",
  })
  timetable.days.map(
    (d) =>
      (d.lessons = d.lessons.filter((i) => {
        if (i.customized?.hidden) return false
        if (i.type === LessonType.Military) {
          if (!preferences.showMilitary) return false
          if (i.dayTimeSlot !== 1) return false // ignore non-first military lessons, since they are just fillers
        }
        return true
      })),
  )
  const day = timetable.days[today.getDay() - 1]

  if (!day || day.lessons.length === 0) {
    // sunday or no lessons
    return { count: 0 }
  }

  const notifications: ScheduledMessage[] = []

  if (preferences.notifyBeforeLessons) {
    const deltaMinutes = Math.round(preferences.notifyBeforeLessons / 60)
    const hours = Math.floor(deltaMinutes / 60)
    const minutes = deltaMinutes % 60
    const windowSpanStr =
      (hours ? `${hours} час${hours === 1 ? "" : "а"} ` : "") +
      (minutes ? `${minutes} минут` : "")

    notifications.push({
      chatId: `${user.tgId}`,
      sendAt: new Date(
        day.beginTime.getTime() - preferences.notifyBeforeLessons * 1000,
      ),
      text: `\
Доброе утро!
Через ${windowSpanStr} начнутся занятия.

Первая пара:
${generateTextLesson(day.lessons[0])}
`,
      source: "daily/daystart",
    })
    // if first notification is 20+ minutes before lesson, send another one
    if (preferences.notifyBeforeLessons >= 1200) {
      notifications.push({
        chatId: `${user.tgId}`,
        sendAt: new Date(day.lessons[0].beginTime.getTime() - 600_000), // 10 minutes before
        text: `Сейчас будет:\n${generateTextLesson(day.lessons[0])}`,
        source: "daily/daystart",
      })
    }
  }

  day.lessons.slice(0, -1).map((lesson, index) => {
    if (preferences.notifyAboutNextLesson) {
      const nextLesson = day.lessons[index + 1]
      if (nextLesson.dayTimeSlot - lesson.dayTimeSlot > 1) {
        const windowSpan =
          TimeSlotMap[nextLesson.dayTimeSlot].beginDelta -
          TimeSlotMap[lesson.dayTimeSlot].endDelta
        const hours = Math.floor(windowSpan / 3600_000)
        const minutes = Math.floor(windowSpan / 60_000) % 60
        const windowSpanStr =
          (hours ? `${hours} час${hours === 1 ? "" : "а"} ` : "") +
          (minutes ? `${minutes} минут` : "")
        notifications.push({
          chatId: `${user.tgId}`,
          sendAt: lesson.endTime,
          text: `\
Сейчас будет окно в ${windowSpanStr}

Затем:
${generateTextLesson(nextLesson)}`,
          source: "daily/nextLesson",
        })
        notifications.push({
          chatId: `${user.tgId}`,
          sendAt: new Date(nextLesson.beginTime.getTime() - 600_000), // 10 minutes before
          text: `Сейчас будет:\n${generateTextLesson(nextLesson)}`,
          source: "daily/nextLesson",
        })
      } else {
        notifications.push({
          chatId: `${user.tgId}`,
          sendAt: lesson.endTime,
          text: `Сейчас будет:\n${generateTextLesson(nextLesson)}`,
          source: "daily/nextLesson",
        })
      }
    }
  })

  const nextStudyDay = timetable.days
    .slice(day.weekday)
    .find((day) => day.lessons.length > 0)
  if (preferences.notifyAboutNextDay && day.weekday < 6) {
    if (nextStudyDay) {
      notifications.push({
        chatId: `${user.tgId}`,
        sendAt: day.endTime,
        text: `\
Сегодня больше ничего нет
Следующие занятия ${DayString[nextStudyDay.weekday].in}, ${nextStudyDay.beginTime.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}:

${generateTextLessonList(nextStudyDay.lessons, { showWindows: true })}
`,
        source: "daily/nextDay",
      })
    }
  }

  if (preferences.notifyAboutNextWeek && !nextStudyDay) {
    const { timetable, image } = await schedule.getTimetableWithImage(
      user,
      weekNumber + 1,
    )
    try {
      let tgId = image.tgId
      if (!image.tgId) {
        const uploadedImage = await botApi.images
          .post([
            {
              ...image,
              data: image.data.toBase64(),
              caption: `notifyAboutNextWeek for ${user.id} #${timetable.weekId}\n${timetable.hash}/${image.stylemap}`,
            },
          ])
          .then((res) => res.data?.[0])
        if (!uploadedImage?.success) {
          log.error(
            `Failed to upload for next week notification. ${uploadedImage ? "Response: " + JSON.stringify(uploadedImage) : "No response from bot"}`,
            { user: user.id, tag: "dailyNW" },
          )
          throw new Error(
            `Failed to upload image for next week notification: ${uploadedImage ? "Response: " + JSON.stringify(uploadedImage) : "No response from bot"}`,
          )
        }
        tgId = uploadedImage.tgId
        await db.weekImage.update({
          where: { id: image.id },
          data: { tgId: tgId },
        })
      }
      if (!tgId)
        throw new Error("Failed to upload image for next week notification")
      notifications.push({
        chatId: `${user.tgId}`,
        sendAt: day.endTime,
        text: "На этой неделе больше ничего нет\nНа фото расписание на следующую неделю",
        image: tgId,
        source: "daily/nextWeek",
      })
    } catch {
      log.warn(
        `Failed to upload next week image for user. Sending text-only notification.`,
        { user: user.id, tag: "dailyNW" },
      )
      const nextStudyDay = timetable.days.find((day) => day.lessons.length > 0)
      if (nextStudyDay) {
        notifications.push({
          chatId: `${user.tgId}`,
          sendAt: day.endTime,
          text: `\
Сегодня больше ничего нет
Следующие занятия ${DayString[nextStudyDay.weekday].in}, ${nextStudyDay.beginTime.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}:

${generateTextLessonList(nextStudyDay.lessons, { showWindows: true })}
`,
          source: "daily/nextWeek",
        })
      } else {
        notifications.push({
          chatId: `${user.tgId}`,
          sendAt: day.endTime,
          text: `\
Сегодня больше ничего нет
На следующей неделе занятий тоже нет :D
`,
          source: "daily/nextWeek",
        })
      }
    }
  }

  const now = new Date()
  const result = await db.scheduledMessage.createMany({
    data: notifications.filter((i) => i.sendAt > now) as DbScheduledMessage[],
  })
  log.debug(
    `Scheduled ${result.count}/${notifications.length} notifications for user ${user.id}`,
    {
      user: "dailyNotifs",
    },
  )
  return result
}
