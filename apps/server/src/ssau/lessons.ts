import {
  LessonType,
  type Lesson,
  type User,
} from "@/server/generated/prisma/client"
import { lk } from "./lk"
import {
  getCurrentYearId,
  getLessonDate,
  getRealYearFromId,
  getWeekFromDate,
  getYearIdFromRealYear,
} from "@ssau-schedule/shared/date"
import { getWeek, getWeekLessons, WeekObject } from "@/server/lib/week"
import log from "@/server/logger"
import axios from "axios"
import { WeekResponseSchema } from "./schemas/schedule"
import {
  formatBigInt,
  formatSentence,
  md5int,
} from "@ssau-schedule/shared/utils"
import { getLessonTypeEnum } from "./types"
import {
  ensureFlowExists,
  ensureGroupExists,
  ensureTeacherExists,
  scheduleMessage,
} from "@/server/lib/misc"
import { TimeSlotMap } from "@ssau-schedule/shared/timeSlotMap"
import { db } from "@/server/db"
import { sendScheduledNotifications } from "../lib/tasks"
import { getGroupWeekFromSsauRasp } from "./rasp"

Object.assign(axios.defaults.headers, {
  "Cache-Control": "no-cache",
  Pragma: "no-cache",
  Expires: "0",
})

export async function updateWeekForUser(
  user: User,
  weekN: number,
  opts?: { groupId?: number; year?: number; loggingTag?: string },
) {
  const now = new Date()
  const weekNumber = weekN || getWeekFromDate(now)
  const year = (opts?.year ?? 0) || getCurrentYearId()
  const someoneElsesGroup = opts?.groupId && opts.groupId !== user.groupId
  const groupId = (someoneElsesGroup ? opts.groupId : user.groupId) ?? undefined

  const week = await getWeek(user, weekNumber, { groupId, year })

  log.info(
    `[SSAU] Updating week #${week.id} (${week.owner}/${week.groupId}/${week.year}/${week.number})`,
    { user: user.id, tag: opts?.loggingTag },
  )

  if (!user.authCookie && user.username) await lk.ensureAuth(user)
  const userIsAuthed = !!user.authCookie
  // let lkUser = userIsAuthed ? user : await lk.getProxyUser()

  // if (!lkUser) {
  //   log.warn(`User ${user.id} has no auth and no proxy user available`, {
  //     user: user.id,
  //     tag: opts?.loggingTag,
  //   })
  //   throw new Error("Auth error")
  // }

  // let attemptsLeft = 3
  // while (!(await lk.ensureAuth(lkUser))) {
  //   log.debug(
  //     `Failed to auth user ${lkUser.id}, trying another account. Attempts left: ${attemptsLeft}`,
  //     { user: user.id, tag: opts?.loggingTag },
  //   )
  //   lkUser = await lk.getProxyUser()
  //   if (!lkUser) {
  //     log.warn(`No proxy user available for ${user.id}`, {
  //       user: user.id,
  //       tag: opts?.loggingTag,
  //     })
  //     throw new Error("Auth error")
  //   }
  //   attemptsLeft--
  //   if (attemptsLeft <= 0) {
  //     log.warn(`Failed to auth user ${lkUser.id} after multiple attempts`, {
  //       user: user.id,
  //       tag: opts?.loggingTag,
  //     })
  //     throw new Error("Auth error")
  //   }
  // }

  // const isUsingProxyUser = lkUser.id !== user.id
  // if (isUsingProxyUser) {
  //   log.debug(`Using proxy user ${lkUser.id} for ${user.id}`, {
  //     user: user.id,
  //     tag: opts?.loggingTag,
  //   })
  if (userIsAuthed && !user.authCookie) {
    // User was authed, but cookie was invalid and got erased by ensureAuth
    log.warn(`User lost session, scheduling a notification`, {
      user: user.id,
      tag: opts?.loggingTag,
    })
    void scheduleMessage(
      user.tgId,
      new Date(),
      `⚠️ Произошла ошибка при попытке обновить сессию. Пожалуйста, авторизуйтесь заново через /login чтобы восстановить доступ к ИОТам`,
    ).then(() => sendScheduledNotifications())
  }
  // }

  if (userIsAuthed && !someoneElsesGroup)
    return updateWeekFromLk(user, week, opts)
  else
    return updateWeekFromRasp(user, week, opts)
}

async function updateWeekFromRasp(
  user: User,
  week: WeekObject,
  opts?: { groupId?: number; year?: number; loggingTag?: string },
) {
  const now = new Date()
  const someoneElsesGroup = opts?.groupId && opts.groupId !== user.groupId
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

        const infoId = -(md5int(
          JSON.stringify([
            day.week,
            day.weekday,
            lesson.dayTimeSlot,
            discipline,
            lesson.type,
          ]), 32
        ))
        if (["Военная подготовка", "Военная кафедра"].includes(lesson.discipline)) {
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
              teacherId: teacher.id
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
      !knownLessons.all.some((knownLesson) => knownLesson.id === updatedLesson.id),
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
      lessonWeekNumber === week.number ||
      lessonWeekNumber === week.number + 1,
  )
  const filteredRemovedLessons = removedLessons.filter(
    ({ weekNumber: lessonWeekNumber }) =>
      lessonWeekNumber === week.number ||
      lessonWeekNumber === week.number + 1,
  )
  log.debug(
    `Updated week. Took ${formatBigInt(Date.now() - now.getTime())}ms. Added: [${filteredNewLessons.map(({ id }) => id).join()}] (${newLessons.length}) Removed: [${filteredRemovedLessons.map(({ id }) => id).join()}] (${removedLessons.length})`,
    { user: user.id, tag: opts?.loggingTag },
  )

  return {
    week,
    new: newLessons.filter(({ weekNumber: lessonWeekNumber }) =>
      lessonWeekNumber === week.number,
    ),
    removed: removedLessons.filter(({ weekNumber: lessonWeekNumber }) =>
      lessonWeekNumber === week.number,
    ),
  }
}

async function updateWeekFromLk(user: User, week: WeekObject, opts?: { groupId?: number; year?: number; loggingTag?: string }) {
  const now = new Date()
  const someoneElsesGroup = opts?.groupId && opts.groupId !== user.groupId
  if (someoneElsesGroup) throw new Error("Updating groups that don't belong to the user is no longer supported")
  const weekNumber = week.number
  const weekIsCommon = week.owner === 0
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

  // Process week
  const knownLessons = await getWeekLessons(user, weekNumber, undefined, {
    year: week.year,
    ignoreIet: false, // Get known lessons regardless of iet. They will be filtered out later
    ignorePreferences: true,
  })
  const updatedTeachers: number[] = []
  const updatedGroups: number[] = []
  const updatedFlows: number[] = []
  const updatedLessons: Lesson[] = []

  log.debug("Updating lessons", { user: user.id, tag: opts?.loggingTag })
  //console.log("KNOWN", knownLessons);

  const lessonValidUntilDate = new Date(Date.now() + 2592000_000) // 30 days from now
  //#region Update normal lessons
  for (const lessonList of weekSched.lessons) {
    // Create shared info for all lessons in list
    const info = {
      infoId: lessonList.id,
      discipline: formatSentence(lessonList.discipline.name),
      conferenceUrl: lessonList.conference?.url,
      weekday: lessonList.weekday.id,
      teacherId: lessonList.teachers[0].id,
      type: getLessonTypeEnum(lessonList.type.id),
      isIet: false,
      dayTimeSlot: lessonList.time.id,
      subgroup: lessonList.groups[0].subgroup,
      groups: lessonList.groups.map((group) => {
        return { id: group.id }
      }),
    }
    // lessonList.discipline.name.trim().toLowerCase() === "военная кафедра" // || "военная подготовка"
    if ([13173, 12845].includes(lessonList.discipline.id)) {
      info.type = LessonType.Military
    }
    // Ensure all groups exist in db. Also check for ssau fuckery
    for (const group of lessonList.groups) {
      if (!updatedGroups.includes(group.id)) {
        await ensureGroupExists(group)
        updatedGroups.push(group.id)
      }

      // Debug-ish
      if (group.subgroup !== info.subgroup) {
        log.error(
          `SSAU Strikes again! Apparently there can be different subgroups on a lesson: ${JSON.stringify(lessonList)}`,
          { user: user.id, tag: opts?.loggingTag },
        )
        info.subgroup = null
      }
    }

    // Identify more lesson types, since i have no idea which id some types have
    if (info.type === LessonType.Unknown) {
      log.error(
        `Unknown type: "${lessonList.type.id}: ${lessonList.type.name}"`,
        { user: user.id, tag: opts?.loggingTag },
      )
    }

    // I've never seen multiple teachers in one lesson, so idk.
    if (lessonList.teachers.length > 1) {
      log.error(
        `SSAU Strikes again! Apparently there can be multiple teachers on a lesson: ${JSON.stringify(lessonList)}`,
        { user: user.id, tag: opts?.loggingTag },
      )
    }

    if (!updatedTeachers.includes(info.teacherId)) {
      await ensureTeacherExists(lessonList.teachers[0])
      updatedTeachers.push(info.teacherId)
    }

    for (const lessonInfo of lessonList.weeks) {
      const date = getLessonDate(
        lessonInfo.week,
        info.weekday,
        getRealYearFromId(week.year),
      )
      const timeslot = TimeSlotMap[info.dayTimeSlot]
      const weekInfo = {
        ssauId: lessonInfo.id,
        isOnline: !!lessonInfo.isOnline,
        building: lessonInfo.building?.name,
        room: lessonInfo.room?.name,
        weekNumber: lessonInfo.week,
        year: week.year,
        date: date,
        beginTime: new Date(date.getTime() + timeslot.beginDelta),
        endTime: new Date(date.getTime() + timeslot.endDelta),
        validUntil: lessonValidUntilDate, // 30 days from now
        week:
          lessonInfo.week !== week.number // Create placeholder for other weeks
            ? {
              connectOrCreate: {
                where: {
                  owner_groupId_year_number: {
                    owner: week.owner,
                    groupId: week.groupId,
                    year: week.year,
                    number: lessonInfo.week,
                  },
                },
                create: {
                  owner: week.owner,
                  groupId: week.groupId,
                  year: week.year,
                  number: lessonInfo.week,
                },
              },
            }
            : { connect: { id: week.id } },
      }
      const lesson = Object.assign({}, weekInfo, info)

      const { groups, ...obj } = lesson
      const updatedLesson = await db.lesson.upsert({
        where: {
          year_discipline_type_weekNumber_weekday_dayTimeSlot_teacherId: {
            year: lesson.year,
            discipline: lesson.discipline,
            type: lesson.type,
            weekNumber: lesson.weekNumber,
            weekday: lesson.weekday,
            dayTimeSlot: lesson.dayTimeSlot,
            teacherId: lesson.teacherId
          }
        },
        create: Object.assign({}, obj, { groups: { connect: groups } }),
        update: Object.assign({}, obj, { groups: { connect: groups } }), // not set, since groups are now borked
      })

      updatedLessons.push(updatedLesson)
    }
  }
  //#endregion

  //#region Update IET lessons
  if (week.owner !== 0 && !someoneElsesGroup) { // proxy check
    log.debug("Updating iet lessons", { user: user.id })
    //const flowsToJoin: number[] = [];
    for (const lessonList of weekSched.ietLessons) {
      // Create shared info for all lessons in list
      const info = {
        infoId: lessonList.id,
        discipline: formatSentence(lessonList.flows[0].discipline.name),
        conferenceUrl: lessonList.conference?.url,
        weekday: lessonList.weekday.id,
        teacherId: lessonList.teachers[0].id,
        type: getLessonTypeEnum(lessonList.type.id),
        isIet: true,
        dayTimeSlot: lessonList.time.id,
        subgroup: lessonList.flows[0].subgroup,
        flows: lessonList.flows.map((flow) => {
          return { id: flow.id }
        }),
      }
      // Ensure all flows exist in db. Also check for ssau fuckery
      for (const flow of lessonList.flows) {
        if (!updatedFlows.includes(flow.id)) {
          await ensureFlowExists(flow)
          updatedFlows.push(flow.id)
        }

        // Debug-ish
        if (flow.subgroup !== info.subgroup) {
          log.error(
            `SSAU Strikes again! Apparently there can be different subgroups on a lesson: ${JSON.stringify(lessonList)}`,
            { user: user.id, tag: opts?.loggingTag },
          )
          info.subgroup = null
        }
      }

      if (lessonList.flows.length > 1) {
        log.debug(
          `Lesson uses multiple flows: ${lessonList.flows.map((f) => f.id).join(", ")}. Connecting all to user`,
          { user: user.id, tag: opts?.loggingTag },
        )
      }

      // Identify more lesson types, since i have no idea which id some types have
      if (info.type === LessonType.Unknown) {
        log.error(
          `Unknown type: "${lessonList.type.id}: ${lessonList.type.name}"`,
          { user: user.id, tag: opts?.loggingTag },
        )
      }

      // I've never seen multiple teachers in one lesson, so idk.
      if (lessonList.teachers.length > 1) {
        log.error(
          `SSAU Strikes again! Apparently there can be multiple teachers on a lesson: ${JSON.stringify(lessonList)}`,
          { user: user.id },
        )
      }

      if (!updatedTeachers.includes(info.teacherId)) {
        await ensureTeacherExists(lessonList.teachers[0])
        updatedTeachers.push(info.teacherId)
      }

      for (const lessonInfo of lessonList.weeks) {
        const date = getLessonDate(
          lessonInfo.week,
          info.weekday,
          getRealYearFromId(week.year),
        )
        const timeslot = TimeSlotMap[info.dayTimeSlot]
        const individualInfo = {
          ssauId: lessonInfo.id,
          isOnline: !!lessonInfo.isOnline,
          building: lessonInfo.building?.name,
          room: lessonInfo.room?.name,
          weekNumber: lessonInfo.week,
          year: week.year,
          date: date,
          beginTime: new Date(date.getTime() + timeslot.beginDelta),
          endTime: new Date(date.getTime() + timeslot.endDelta),
          validUntil: lessonValidUntilDate, // 30 days. Let Week updates and others handle invalidation
          week:
            lessonInfo.week !== week.number // Create placeholder for other weeks
              ? {
                connectOrCreate: {
                  where: {
                    owner_groupId_year_number: {
                      owner: week.owner,
                      groupId: week.groupId,
                      year: week.year,
                      number: lessonInfo.week,
                    },
                  },
                  create: {
                    owner: week.owner,
                    groupId: week.groupId,
                    year: week.year,
                    number: lessonInfo.week,
                  },
                },
              }
              : { connect: { id: week.id } },
        }
        const lesson = Object.assign({}, individualInfo, info)

        const { flows, ...obj } = lesson
        const updatedLesson = await db.lesson.upsert({
          where: {
            year_discipline_type_weekNumber_weekday_dayTimeSlot_teacherId: {
              year: lesson.year,
              discipline: lesson.discipline,
              type: lesson.type,
              weekNumber: lesson.weekNumber,
              weekday: lesson.weekday,
              dayTimeSlot: lesson.dayTimeSlot,
              teacherId: lesson.teacherId
            }
          },
          create: Object.assign({}, obj, { flows: { connect: flows } }),
          update: Object.assign({}, obj, { flows: { connect: flows } }),
        })

        updatedLessons.push(updatedLesson)
      }
    }
  } else {
    log.debug(`Skipping iet lessons for 'common' owned week or a proxy user`, {
      user: user.id,
      tag: opts?.loggingTag,
    })
  }
  //#endregion

  await db.week.update({
    where: { id: week.id },
    data: {
      updatedAt: now,
      cachedUntil: now,
    },
  })

  if (!weekIsCommon) {
    log.debug(
      `Also updating common week for ${week.groupId}/${week.year}/${week.number}`,
      { user: user.id, tag: opts?.loggingTag },
    )
    const lessonsForThisWeek = updatedLessons
      .filter((lesson) => lesson.weekNumber === week.number)
      .map((lesson) => ({ id: lesson.id }))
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
        lessons: { connect: lessonsForThisWeek },
        updatedAt: now,
      },
      update: {
        lessons: { connect: lessonsForThisWeek },
        updatedAt: now,
      },
    })
  }

  if (updatedFlows.length > 0) {
    await db.user.update({
      where: { id: user.id },
      data: {
        flows: {
          connect: updatedFlows.map((id) => {
            return { id }
          }),
        },
      },
    })
  }

  const newLessons: Lesson[] = []
  const knownLessonsIds = knownLessons.all.map((i) => i.id)
  for (const updatedLesson of updatedLessons) {
    if (!knownLessonsIds.includes(updatedLesson.id)) {
      // TODO: should also check if updated is iet...
      if (someoneElsesGroup) {
        //ignore
      } else {
        newLessons.push(updatedLesson)
      }
    }
  }
  const missingLessonsInfoId: number[] = []
  //const movedInfoIds: number[] = [];
  const updatedLessonIds = updatedLessons.map((i) => i.id)
  for (const knownLesson of knownLessons.all) {
    if (!updatedLessonIds.includes(knownLesson.id)) {
      if (someoneElsesGroup && knownLesson.isIet) {
        //ignore
      } else {
        //if (newLessons.map((i) => i.infoId).includes(knownLesson.infoId)) {
        //  movedInfoIds.push(knownLesson.infoId);
        //} else {
        missingLessonsInfoId.push(knownLesson.infoId)
        //}
      }
    }
  }

  const orphanedLessons = await db.lesson.updateManyAndReturn({
    where: {
      week: { none: {} }, // No week
      validUntil: { gt: now },
    },
    data: { validUntil: now },
  })
  missingLessonsInfoId.push(...orphanedLessons.map((i) => i.infoId))
  // missingLessonsInfoId.push(
  //  ...orphanedLessons
  //    .map((i) => i.infoId)
  //    .filter((i) => !movedInfoIds.includes(i)),
  // );

  const removedLessons = await db.lesson.updateManyAndReturn({
    where: {
      infoId: { in: missingLessonsInfoId },
      id: { notIn: newLessons.map((i) => i.id) },
      validUntil: { gt: now },
      //updatedAt: { lt: now },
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
      `Invalidated missing lessons: ${removedLessons.map((i) => i.id).join()} and orphaned: ${orphanedLessons.map((i) => i.id).join()}`,
      { user: user.id, tag: opts?.loggingTag },
    )
  }

  // Invalidate cache for weeks that have had their lessons changed
  // Broken, since i am checking against current week. Invalidates everything
  // const invalidatedWeeks = await db.week.updateManyAndReturn({
  //   where: {
  //     groupId: week.groupId,
  //     lessons: { some: { id: { in: [...missingLessons, ...newLessons] } } },
  //     cachedUntil: { gt: now },
  //   },
  //   data: { cachedUntil: now },
  // });

  //const invalidatedWeekIds = invalidatedWeeks.map((i) => i.id);

  // TODO Might need to add change detection to individual lessons later
  removedLessons.push(...orphanedLessons)
  const filteredNewLessons = newLessons.filter(
    (i) => i.weekNumber === week.number || i.weekNumber === week.number + 1,
  )
  const filteredRemovedLessons = removedLessons.filter(
    (i) => i.weekNumber === week.number || i.weekNumber === week.number + 1,
  )
  log.debug(
    `Updated week. Took ${formatBigInt(Date.now() - now.getTime())}ms. Added: [${filteredNewLessons.map((i) => i.id).join()}] (${newLessons.length}) Removed: [${filteredRemovedLessons.map((i) => i.id).join()}] (${removedLessons.length})`,
    { user: user.id, tag: opts?.loggingTag },
  )

  // I wonder if these are needed, since weeks cache now lives only 1h
  // if (
  //   newLessons.length +
  //   removedLessons.filter((i) => i.weekNumber === week.number).length
  // ) {
  //   // Invalidate all week caches if detected changes
  //   await db.week.updateMany({ data: { cachedUntil: now } });
  // }

  return {
    week,
    new: newLessons.filter((i) => i.weekNumber === week.number),
    removed: removedLessons.filter((i) => i.weekNumber === week.number),
  }
}

export async function updateWeekRangeForUser(
  opts: {
    weeks: number[]
    user?: User
    userId?: number
    groupId?: number
  } & ({ user: User } | { userId: number }),
) {
  const user =
    opts.user ?? (await db.user.findUnique({ where: { id: opts.userId } }))
  if (!user) throw new Error("User not found")
  if (!user.groupId) {
    if (user.authCookie) await lk.updateUserInfo(user)
    else throw new Error("User has no groupId and is not authed")
  }

  const overrideGroup = opts.groupId // undefined is fine
  for (const week of opts.weeks) {
    await updateWeekForUser(user, week, { groupId: overrideGroup })
  }
}
