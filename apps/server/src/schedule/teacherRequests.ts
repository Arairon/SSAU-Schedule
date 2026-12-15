import type { User, WeekImage } from "@/server/generated/prisma/client"
import { getWeek } from "@/server/lib/week"
import log from "@/server/logger"
import { getCurrentYearId, getWeekFromDate } from "@ssau-schedule/shared/date"
import { generateTeacherTimetable, getTimetableHash } from "./timetable"
import { getUserPreferences } from "@ssau-schedule/shared/utils"
import { db } from "@/server/db"
import type {
  TeacherTimetable,
  TimetableDiff,
} from "@ssau-schedule/shared/timetable"
import { generateTimetableImage } from "./image"
import { getTeacherWeekFromSsauRasp } from "@/server/ssau/rasp"
import type { RequestStateUpdate } from "@ssau-schedule/shared/misc"
import { ensureGroupExists } from "@/server/lib/misc"
import { updateWeekIfNeeded } from "./cache"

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

export async function getTeacherTimetable(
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

export async function getTeacherTimetableWithImage(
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
