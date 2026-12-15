import type { User, WeekImage } from "@/server/generated/prisma/client"
import { getWeek, type WeekObject } from "@/server/lib/week"
import log from "@/server/logger"
import { lk } from "@/server/ssau/lk"
import { getCurrentYearId, getWeekFromDate } from "@ssau-schedule/shared/date"
import {
  generateTimetable,
  getTimetableHash,
  getTimetablesDiff,
} from "./timetable"
import { getUserPreferences } from "@ssau-schedule/shared/utils"
import { db } from "@/server/db"
import type { RequestStateUpdate } from "@ssau-schedule/shared/misc"
import { generateTimetableImage } from "./image"
import {
  extractCachedTimetable,
  updateWeekIfNeeded,
  type TimetableWithDiff,
} from "./cache"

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

export async function getTimetableWithImage(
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
