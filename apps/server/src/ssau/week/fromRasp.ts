import {
  LessonType,
  type Lesson,
  type User,
} from "@/server/generated/prisma/client"
import { getWeekLessons, type WeekObject } from "@/server/lib/week"
import log from "@/server/logger"
import {
  getCurrentYearId,
  getRealYearFromId,
  getLessonDate,
} from "@ssau-schedule/shared/date"
import {
  formatSentence,
  formatBigInt,
  md5int,
} from "@ssau-schedule/shared/utils"
import { ensureGroupExists, ensureTeacherExists } from "@/server/lib/misc"
import { db } from "@/server/db"
import { getGroupWeekFromSsauRasp } from "../rasp"

export async function updateWeekFromRasp(
  user: User,
  week: WeekObject,
  opts?: { groupId?: number; year?: number; loggingTag?: string },
) {
  const now = new Date()
  if (week.year !== getCurrentYearId())
    throw new Error("Unable to request Rasp update for a different year")
  const weekNumber = week.number
  const weekIsCommon = week.owner === 0
  const res = await getGroupWeekFromSsauRasp({
    groupId: week.groupId,
    selectedWeek: week.number,
  })
  if (res.isErr()) {
    log.error(
      `Error receiving schedule from rasp. ${week.id} (${week.owner}/${week.groupId}/${week.year}/${week.number})`,
      { user: user.id, tag: opts?.loggingTag, object: res.error },
    )
    throw new Error("Schedule parsing error from rasp")
  }
  const data = res.value

  const knownLessons = await getWeekLessons(user, weekNumber, week.groupId, {
    year: week.year,
    ignoreIet: true,
    ignorePreferences: true,
  })
  const updatedTeachers: number[] = []
  const updatedGroups: number[] = []
  const updatedLessons: Lesson[] = []
  const lessonValidUntilDate = new Date(Date.now() + 2592000_000)

  for (const [id, name] of Object.entries(data.groups)) {
    const groupId = Number(id)
    if (!updatedGroups.includes(groupId)) {
      await ensureGroupExists({ id: groupId, name })
      updatedGroups.push(groupId)
    }
  }

  const flattenAlternatives = <T extends { alts: T[] }>(lesson: T): T[] => [
    lesson,
    ...lesson.alts.flatMap(flattenAlternatives),
  ]

  for (const day of data.days) {
    for (const listedLesson of day.lessons) {
      for (const lesson of flattenAlternatives(listedLesson)) {
        const discipline = formatSentence(lesson.discipline)
        const groups =
          lesson.groups.length > 0
            ? lesson.groups
            : [
                {
                  id: week.groupId,
                  name: data.groups[week.groupId] ?? "",
                },
              ]

        for (const group of groups) {
          if (!updatedGroups.includes(group.id)) {
            await ensureGroupExists(group)
            updatedGroups.push(group.id)
          }
        }

        const teacher = lesson.teacher ?? {
          id: -md5int("ssau-rasp-unknown-teacher"),
          name: "Unknown",
        }
        if (!updatedTeachers.includes(teacher.id)) {
          const res = await ensureTeacherExists(teacher, { noUpdate: true })
          teacher.id = res.id
          updatedTeachers.push(teacher.id)
        }

        const infoId = -md5int(
          JSON.stringify([
            day.week,
            day.weekday,
            lesson.dayTimeSlot,
            discipline,
            lesson.type,
          ]),
          32,
        )
        if (
          ["Военная подготовка", "Военная кафедра"].includes(lesson.discipline)
        ) {
          lesson.type = LessonType.Military
        }
        const lessonInfo = {
          ssauId: null,
          infoId,
          discipline,
          type: lesson.type,
          isIet: false,
          teacherId: teacher.id,
          dayTimeSlot: lesson.dayTimeSlot,
          subgroup: lesson.subgroup,
          isOnline: lesson.isOnline,
          building: lesson.building,
          room: lesson.room,
          weekNumber: day.week,
          weekday: day.weekday,
          year: week.year,
          date: getLessonDate(
            day.week,
            day.weekday,
            getRealYearFromId(week.year),
          ),
          beginTime: lesson.beginTime,
          endTime: lesson.endTime,
          validUntil: lessonValidUntilDate,
          week: { connect: { id: week.id } },
        }
        const { week: lessonWeek, ...lessonData } = lessonInfo
        const updatedLesson = await db.lesson.upsert({
          where: {
            year_discipline_type_weekNumber_weekday_dayTimeSlot_teacherId: {
              year: week.year,
              discipline,
              type: lesson.type,
              weekNumber: day.week,
              weekday: day.weekday,
              dayTimeSlot: lesson.dayTimeSlot,
              teacherId: teacher.id,
            },
          },
          create: {
            ...lessonData,
            week: lessonWeek,
            groups: { connect: groups.map(({ id }) => ({ id })) },
          },
          update: {
            ...lessonData,
            week: lessonWeek,
            groups: { set: groups.map(({ id }) => ({ id })) },
          },
        })
        updatedLessons.push(updatedLesson)
      }
    }
  }

  await db.week.update({
    where: { id: week.id },
    data: { updatedAt: now, cachedUntil: now },
  })

  if (!weekIsCommon) {
    await db.week.upsert({
      where: {
        owner_groupId_year_number: {
          owner: 0,
          groupId: week.groupId,
          year: week.year,
          number: week.number,
        },
      },
      create: {
        owner: 0,
        groupId: week.groupId,
        year: week.year,
        number: week.number,
        updatedAt: now,
        lessons: { connect: updatedLessons.map(({ id }) => ({ id })) },
      },
      update: {
        updatedAt: now,
        lessons: { connect: updatedLessons.map(({ id }) => ({ id })) },
      },
    })
  }

  const newLessons = updatedLessons.filter(
    (updatedLesson) =>
      !knownLessons.all.some(
        (knownLesson) => knownLesson.id === updatedLesson.id,
      ),
  )
  const updatedLessonIds = updatedLessons.map(({ id }) => id)
  const missingLessonsInfoId = knownLessons.all
    .filter((knownLesson) => !updatedLessonIds.includes(knownLesson.id))
    .map(({ infoId }) => infoId)

  const orphanedLessons = await db.lesson.updateManyAndReturn({
    where: {
      week: { none: {} },
      validUntil: { gt: now },
    },
    data: { validUntil: now },
  })
  missingLessonsInfoId.push(...orphanedLessons.map(({ infoId }) => infoId))

  const removedLessons = await db.lesson.updateManyAndReturn({
    where: {
      infoId: { in: missingLessonsInfoId },
      id: { notIn: newLessons.map(({ id }) => id) },
      validUntil: { gt: now },
      groups: { some: { id: week.groupId } }, // Don't invalidate other groups' lessons sharing the same infoId
    },
    data: { validUntil: now },
  })

  if (missingLessonsInfoId.length) {
    log.debug(`Invalidating infoIds: [${missingLessonsInfoId.join()}]`, {
      user: user.id,
      tag: opts?.loggingTag,
    })
  }
  if (removedLessons.length) {
    log.debug(
      `Invalidated missing lessons: ${removedLessons.map(({ id }) => id).join()} and orphaned: ${orphanedLessons.map(({ id }) => id).join()}`,
      { user: user.id, tag: opts?.loggingTag },
    )
  }

  removedLessons.push(...orphanedLessons)
  const filteredNewLessons = newLessons.filter(
    ({ weekNumber: lessonWeekNumber }) =>
      lessonWeekNumber === week.number || lessonWeekNumber === week.number + 1,
  )
  const filteredRemovedLessons = removedLessons.filter(
    ({ weekNumber: lessonWeekNumber }) =>
      lessonWeekNumber === week.number || lessonWeekNumber === week.number + 1,
  )
  log.debug(
    `Updated week. Took ${formatBigInt(Date.now() - now.getTime())}ms. Added: [${filteredNewLessons.map(({ id }) => id).join()}] (${newLessons.length}) Removed: [${filteredRemovedLessons.map(({ id }) => id).join()}] (${removedLessons.length})`,
    { user: user.id, tag: opts?.loggingTag },
  )

  return {
    week,
    new: newLessons.filter(
      ({ weekNumber: lessonWeekNumber }) => lessonWeekNumber === week.number,
    ),
    removed: removedLessons.filter(
      ({ weekNumber: lessonWeekNumber }) => lessonWeekNumber === week.number,
    ),
  }
}
