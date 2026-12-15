import type { User, WeekImage } from "@/server/generated/prisma/client"
import { getWeek, type WeekObject } from "@/server/lib/week"
import log from "@/server/logger"
import { updateWeekForUser } from "@/server/ssau/lessons"
import { lk } from "@/server/ssau/lk"
import { getCurrentYearId, getWeekFromDate } from "@ssau-schedule/shared/date"
import { formatBigInt } from "@ssau-schedule/shared/utils"
import {
  generateTeacherTimetable,
  generateTimetable,
  getTimetableHash,
  getTimetablesDiff,
} from "./timetable"
import { getUserPreferences } from "@ssau-schedule/shared/utils"
import { db } from "@/server/db"
import type {
  TeacherTimetable,
  Timetable,
  TimetableDiff,
} from "@ssau-schedule/shared/timetable"
import { generateTimetableImage } from "./image"
import { getTeacherWeekFromSsauRasp } from "@/server/ssau/rasp"
import type { RequestStateUpdate } from "@ssau-schedule/shared/misc"
import { ensureGroupExists } from "@/server/lib/misc"

type TimetableWeekLike = {
  timetable: Timetable | null
  cachedUntil: Date
}

type UpdatableWeekLike = {
  updatedAt: Date
}

function hydrateTimetableDates(timetable: Timetable): Timetable {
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

function extractCachedTimetable(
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

async function updateWeekIfNeeded(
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

type UpdateWeekResult = {
  updated: boolean
  reason: string
}

type TimetableWithDiff = Timetable & { diff?: TimetableDiff }

export async function getTimetable(
  user: User,
  weekN: number,
  opts?: {
    groupId?: number // User requests a group's schedule instead of personal.
    year?: number
    ignoreCached?: boolean // Ignore cached timetable even if it's still valid.
    ignoreUpdate?: boolean // Don't update week from SSAU even if it's old.
    forceUpdate?: boolean // Force update week from SSAU.
    dontCache?: boolean // Don't cache generated timetable to DB
    ignoreIet?: boolean
    ignoreSubgroup?: boolean
    loggingTag?: string // An optional tag to add to all logs for this request.
    onUpdate?: (
      update: RequestStateUpdate<
        "updatingWeek" | "generatingTimetable" | "error"
      >,
    ) => void
  },
): Promise<
  TimetableWithDiff & {
    requestInfo: { week: WeekObject & { timetable: null } }
  }
> {
  const now = new Date()
  const weekNumber = weekN || getWeekFromDate(now)
  const year = (opts?.year ?? 0) || getCurrentYearId()
  const groupId = opts?.groupId ?? user.groupId

  if (opts?.forceUpdate) {
    opts.ignoreCached = true
    opts.ignoreUpdate = false
  }

  if (!groupId) {
    log.error(`Groupless user @getWeekTimetable`, { user: user.id })
    void lk.updateUserInfo(user)
    throw new Error(`Groupless user @getWeekTimetable`)
  }

  function updateState(
    update: RequestStateUpdate<
      "updatingWeek" | "generatingTimetable" | "error"
    >,
  ) {
    if (opts?.onUpdate) opts.onUpdate(update)
  }

  const week = await getWeek(user, weekN, {
    year,
    groupId,
    nonPersonal: !!opts?.groupId,
  })

  // TODO: Review which opts cannot be cached (or cache them separately) instead of ignoring cache entirely.

  if (!opts?.ignoreCached) {
    const cachedTimetable = extractCachedTimetable(week, user.id, {
      loggingTag: opts?.loggingTag,
    })
    if (cachedTimetable) {
      return {
        ...cachedTimetable,
        requestInfo: { week: { ...week, timetable: null } },
      }
    }
  }

  const weekUpdate = await updateWeekIfNeeded(
    user,
    week,
    weekNumber,
    year,
    groupId,
    opts ?? {},
    updateState,
  )

  if (weekUpdate.updated) {
    week.updatedAt = new Date()
  }

  updateState({
    state: "generatingTimetable",
    message: "Generating timetable",
  })

  const timetable = await generateTimetable(user, week.number, {
    groupId: opts?.groupId,
    year: opts?.year,
    ignoreIet: opts?.ignoreIet,
    ignoreSubgroup: opts?.ignoreSubgroup,
  })

  return {
    ...timetable,
    diff:
      week.timetable && week.timetableHash !== timetable.hash
        ? (getTimetablesDiff(week.timetable, timetable) ?? undefined)
        : undefined,
    requestInfo: { week: { ...week, timetable: null } },
  }
}

async function getTimetableWithImage(
  user: User,
  weekN: number,
  opts?: {
    groupId?: number
    year?: number
    stylemap?: string
    ignoreCached?: boolean // Ignore cached timetable even if it's still valid.
    ignoreUpdate?: boolean // Don't update week from SSAU even if it's old.
    forceUpdate?: boolean // Force update week from SSAU.
    dontCache?: boolean // Don't cache generated timetable to DB
    ignoreIet?: boolean
    ignoreSubgroup?: boolean
    loggingTag?: string // An optional tag to add to all logs for this request.
    onUpdate?: (
      update: RequestStateUpdate<
        "updatingWeek" | "generatingTimetable" | "generatingImage" | "error"
      >,
      // Possible idea for future
      // | RequestStateUpdateWithData<"foundOldImage", { tgId: string, timetableHash: string, stylemap: string }>,
    ) => void
  },
): Promise<{
  timetable: TimetableWithDiff
  image: Omit<WeekImage, "data"> & { data: Buffer }
  requestInfo: {
    week: WeekObject & { timetable: null }
    imageFromCache: boolean
  }
}> {
  const year = (opts?.year ?? 0) || getCurrentYearId()
  const groupId = opts?.groupId ?? user.groupId
  const preferences = getUserPreferences(user)
  const stylemap = opts?.stylemap ?? preferences.theme ?? "default"
  if (opts?.forceUpdate) {
    opts.ignoreCached = true
    opts.ignoreUpdate = false
  }

  if (!groupId) {
    log.error(`Groupless user @getWeekTimetable`, {
      user: user.id,
      tag: opts?.loggingTag,
    })
    void lk.updateUserInfo(user)
    throw new Error(`Groupless user @getWeekTimetable`)
  }

  function updateState(
    update: RequestStateUpdate<
      "updatingWeek" | "generatingTimetable" | "generatingImage" | "error"
    >,
  ) {
    if (opts?.onUpdate) opts.onUpdate(update)
  }

  const week = await getWeek(user, weekN, {
    year,
    groupId,
    nonPersonal: !!opts?.groupId,
  })

  log.info(
    `Requested Image ${stylemap}/${week.groupId}/${week.year}/${week.number}`,
    {
      user: user.id,
      tag: opts?.loggingTag,
      object: {
        opts: {
          ...opts,
          onUpdate: !!opts?.onUpdate,
        },
      },
    },
  )

  const timetable = await getTimetable(user, week.number, {
    ...opts,
    onUpdate: updateState,
  })

  const timetableHash = getTimetableHash(timetable)

  if (!opts?.ignoreCached && timetableHash) {
    const existingImage = await db.weekImage.findUnique({
      where: {
        stylemap_timetableHash: {
          stylemap,
          timetableHash,
        },
      },
    })
    if (existingImage) {
      log.debug(`Found a valid image with same timetable hash. Returning`, {
        user: user.id,
        tag: opts?.loggingTag,
      })
      await db.weekImage.update({
        where: { id: existingImage.id },
        data: {
          validUntil: new Date(Date.now() + 4 * 604800_000), // 4 weeks
        },
      })
      return {
        timetable: {
          ...timetable,
          diff:
            week.timetable && week.timetableHash !== timetable.hash
              ? (getTimetablesDiff(week.timetable, timetable) ?? undefined)
              : undefined,
        },
        image: Object.assign(existingImage, {
          data: Buffer.from(existingImage.data, "base64"),
        }),
        requestInfo: {
          week: timetable.requestInfo.week,
          imageFromCache: true,
        },
      }
    } else {
      log.debug(
        `Could not find a valid image with same hash. Generating new. (hash:${timetableHash})`,
        { user: user.id, tag: opts?.loggingTag },
      )
    }
  }

  updateState({
    state: "generatingImage",
    message: "Generating timetable image",
  })
  const image = await generateTimetableImage(timetable, {
    stylemap,
    showTeacher: true,
    showGrouplist: false,
  })

  const createdImage = await db.weekImage.upsert({
    where: {
      stylemap_timetableHash: {
        stylemap: stylemap,
        timetableHash: timetableHash,
      },
    },
    create: {
      stylemap: stylemap,
      timetableHash: timetableHash,
      data: image.toString("base64"),
      validUntil: new Date(Date.now() + 4 * 604800_000), // 4 weeks
    },
    update: {
      data: image.toString("base64"),
      validUntil: new Date(Date.now() + 4 * 604800_000), // 4 weeks
    },
  })

  return {
    timetable: {
      ...timetable,
      diff:
        week.timetable && week.timetableHash !== timetable.hash
          ? (getTimetablesDiff(week.timetable, timetable) ?? undefined)
          : undefined,
    },
    image: Object.assign(createdImage, { data: image }),
    requestInfo: {
      week: timetable.requestInfo.week,
      imageFromCache: false,
    },
  }
}

async function pregenerateImagesForUser(
  user: User,
  week: number,
  count?: number,
  opts?: { groupId?: number; year?: number; loggingTag?: string },
) {
  const startTime = process.hrtime.bigint()
  const requestedCount = count ?? 1
  const direction = requestedCount < 0 ? -1 : 1
  const totalToGenerate = Math.abs(requestedCount)
  const startingWeek = Math.max(1, week)
  let generatedCount = 0

  log.info(
    `Pregenerating #${startingWeek}: ${requestedCount} images for user.`,
    {
      user: user.id,
      tag: opts?.loggingTag,
    },
  )
  for (let i = 0; i < totalToGenerate; i++) {
    const weekNumber = startingWeek + i * direction
    if (weekNumber < 1) break

    const week = await getWeek(user, weekNumber, {
      groupId: opts?.groupId,
      year: opts?.year,
    })
    await getTimetableWithImage(
      user,
      week.number,
      Object.assign({}, opts, { ignoreUpdate: true }),
    )
    generatedCount += 1
  }
  const endTime = process.hrtime.bigint()
  log.info(
    `Pregenerated #${startingWeek}: ${generatedCount}/${totalToGenerate} images for user. Took: ${formatBigInt(endTime - startTime)}ns`,
    { user: user.id, tag: opts?.loggingTag },
  )
}

type Group = {
  id: number
  name: string
}

function selectGroupsToQuery(
  lessons: ReadonlyArray<{ groups: ReadonlyArray<Group> }>,
): Group[] {
  const uncoveredLessons = new Set(lessons.map((_, index) => index))
  const groupCoverage = new Map<
    number,
    {
      group: Group
      lessonIndexes: Set<number>
    }
  >()

  lessons.forEach((lesson, lessonIndex) => {
    for (const group of lesson.groups) {
      const coverage = groupCoverage.get(group.id)
      if (coverage) {
        coverage.lessonIndexes.add(lessonIndex)
      } else {
        groupCoverage.set(group.id, {
          group,
          lessonIndexes: new Set([lessonIndex]),
        })
      }
    }
  })

  const selectedGroups: Group[] = []
  while (uncoveredLessons.size > 0) {
    let bestCoverage: { group: Group; lessonIndexes: Set<number> } | undefined
    let bestCoveredCount = 0

    for (const coverage of groupCoverage.values()) {
      let coveredCount = 0
      for (const lessonIndex of coverage.lessonIndexes) {
        if (uncoveredLessons.has(lessonIndex)) coveredCount += 1
      }

      if (coveredCount > bestCoveredCount) {
        bestCoverage = coverage
        bestCoveredCount = coveredCount
      }
    }

    if (!bestCoverage) break

    selectedGroups.push(bestCoverage.group)
    for (const lessonIndex of bestCoverage.lessonIndexes) {
      uncoveredLessons.delete(lessonIndex)
    }
    groupCoverage.delete(bestCoverage.group.id)
  }

  return selectedGroups
}

async function getTeacherTimetable(
  user: User,
  weekN: number,
  teacherId: number,
  opts?: {
    ignoreCached?: boolean // Ignore cached timetable even if it's still valid.
    ignoreUpdate?: boolean // Don't update week from SSAU even if it's old.
    forceUpdate?: boolean // Force update week from SSAU.
    dontCache?: boolean // Don't cache generated timetable to DB
    loggingTag?: string // An optional tag to add to all logs for this request.
    onUpdate?: (
      update: RequestStateUpdate<
        "updatingTeacher" | "updatingWeek" | "generatingTimetable" | "error"
      >,
    ) => void
  },
): Promise<TeacherTimetable> {
  const now = new Date()
  const year = getCurrentYearId()
  const weekNumber = weekN || getWeekFromDate(now)

  function updateState(
    update: RequestStateUpdate<
      "updatingTeacher" | "updatingWeek" | "generatingTimetable" | "error"
    >,
  ) {
    if (opts?.onUpdate) opts.onUpdate(update)
  }

  updateState({
    state: "updatingTeacher",
    message: "Обновляем расписание преподавателя с ssau.ru/rasp",
  })

  const raspSchedule = await getTeacherWeekFromSsauRasp({
    selectedWeek: weekNumber,
    staffId: teacherId,
  })

  if (raspSchedule.isErr()) {
    if (raspSchedule.error === "Teacher not found") {
      log.warn(`Teacher not found in ssau.ru/rasp`, {
        user: user.id,
        tag: opts?.loggingTag,
        object: { teacherId, weekNumber, year },
      })
      updateState({
        state: "error",
        message: "Преподаватель не найден на ssau.ru/rasp",
      })
      throw new Error(
        `Failed to fetch teacher schedule from ssau.ru/rasp: ${raspSchedule.error}`,
      )
    } else {
      log.error(`Failed to fetch teacher schedule from ssau.ru/rasp`, {
        user: user.id,
        tag: opts?.loggingTag,
        object: raspSchedule.error,
      })
      updateState({
        state: "error",
        message: "Не удалось получить расписание преподавателя.",
      })
      throw new Error(
        `Failed to fetch teacher schedule from ssau.ru/rasp: ${raspSchedule.error.message}`,
      )
    }
  }

  const lessons = raspSchedule.value.days.flatMap((day) => day.lessons)
  const groups = Object.fromEntries(
    selectGroupsToQuery(lessons).map((group) => [group.id, group.name]),
  )

  const groupCount = Object.keys(groups).length

  log.debug(
    `Updating weeks for ${groupCount} groups from a ssau.ru/rasp timetable`,
    {
      user: user.id,
      tag: opts?.loggingTag,
      object: { groups },
    },
  )

  // let updatedGroupCount = 0;
  for (const [id, name] of Object.entries(groups)) {
    // updatedGroupCount++;
    const group = { id: parseInt(id), name }
    await ensureGroupExists(group)
    const week = await getWeek(user, weekN, {
      year,
      groupId: group.id,
      nonPersonal: true,
    })
    await updateWeekIfNeeded(
      user,
      week,
      weekNumber,
      year,
      group.id,
      opts ?? {},
      (upd) => {
        if (upd.state === "updatingWeek") {
          /* ignore */
          // updateState({
          //   state: "updatingTeacher",
          //   message: `Обновляем расписание по группам ${updatedGroupCount}/${groupCount}`,
          // });
        } else {
          updateState(upd)
        }
      },
    )
  }

  const timetable = await generateTeacherTimetable(
    user,
    weekNumber,
    teacherId,
    {
      year,
      loggingTag: opts?.loggingTag,
    },
  )

  return timetable
}

async function getTeacherTimetableWithImage(
  user: User,
  weekN: number,
  teacherId: number,
  opts?: {
    year?: number
    stylemap?: string
    ignoreCached?: boolean // Ignore cached timetable even if it's still valid.
    ignoreUpdate?: boolean // Don't update week from SSAU even if it's old.
    forceUpdate?: boolean // Force update week from SSAU.
    dontCache?: boolean // Don't cache generated timetable to DB
    loggingTag?: string // An optional tag to add to all logs for this request.
    onUpdate?: (
      update: RequestStateUpdate<
        | "updatingTeacher"
        | "updatingWeek"
        | "generatingTimetable"
        | "generatingImage"
        | "error"
      >,
    ) => void
  },
): Promise<{
  timetable: TeacherTimetable & { diff?: TimetableDiff }
  image: Omit<WeekImage, "data"> & { data: Buffer }
}> {
  type supportedStates =
    | "updatingTeacher"
    | "updatingWeek"
    | "generatingTimetable"
    | "generatingImage"
    | "error"
  function updateState(update: RequestStateUpdate<supportedStates>) {
    if (opts?.onUpdate) opts.onUpdate(update)
  }

  const timetable = await getTeacherTimetable(
    user,
    weekN,
    teacherId,
    opts ?? undefined,
  )

  updateState({
    state: "generatingImage",
    message: "Generating timetable image",
  })

  const preferences = getUserPreferences(user)
  const stylemap = opts?.stylemap ?? preferences.theme ?? "default"

  const timetableHash = getTimetableHash(timetable)

  if (!opts?.ignoreCached && timetableHash) {
    const existingImage = await db.weekImage.findUnique({
      where: {
        stylemap_timetableHash: {
          stylemap,
          timetableHash,
        },
      },
    })
    if (existingImage) {
      log.debug(`Found a valid image with same timetable hash. Returning`, {
        user: user.id,
        tag: opts?.loggingTag,
      })
      await db.weekImage.update({
        where: { id: existingImage.id },
        data: {
          validUntil: new Date(Date.now() + 4 * 604800_000), // 4 weeks
        },
      })
      return {
        timetable,
        image: Object.assign(existingImage, {
          data: Buffer.from(existingImage.data, "base64"),
        }),
      }
    } else {
      log.debug(
        `Could not find a valid image with same hash. Generating new. (hash:${timetableHash})`,
        { user: user.id, tag: opts?.loggingTag },
      )
    }
  }

  updateState({
    state: "generatingImage",
    message: "Generating timetable image",
  })
  const image = await generateTimetableImage(timetable, {
    stylemap,
    showTeacher: false,
    showGrouplist: true,
  })

  const createdImage = await db.weekImage.upsert({
    where: {
      stylemap_timetableHash: {
        stylemap: stylemap,
        timetableHash: timetableHash,
      },
    },
    create: {
      stylemap: stylemap,
      timetableHash: timetableHash,
      data: image.toString("base64"),
      validUntil: new Date(Date.now() + 4 * 604800_000), // 4 weeks
    },
    update: {
      data: image.toString("base64"),
      validUntil: new Date(Date.now() + 4 * 604800_000), // 4 weeks
    },
  })

  return {
    timetable,
    image: Object.assign(createdImage, { data: image }),
  }
}

export const schedule = {
  pregenerateImagesForUser,
  getTimetable,
  getTimetableWithImage,
  getTeacherTimetable,
  getTeacherTimetableWithImage,
  generateTimetable,
  generateTimetableImage,
  generateTeacherTimetable,
}
