import type {
  Flow,
  Group,
  Teacher,
  CustomLesson,
  LessonType,
  User,
} from "@/server/generated/prisma/client"
import s from "ajv-ts"
import log from "@/server/logger"
import { db } from "@/server/db"
import { getLessonDate } from "@ssau-schedule/shared/date"
import { TimeSlotMap } from "@ssau-schedule/shared/timeSlotMap"
import type { TimetableLesson } from "@ssau-schedule/shared/timetable"

export const CustomizationDataSchema = s.object({
  id: s.number(),
  lessonId: s.number(),
  lessonInfoId: s.number(),
  isEnabled: s.boolean(),
  hideLesson: s.boolean(),
  type: s.string(),
  discipline: s.string(),
  building: s.string().nullable(),
  room: s.string().nullable(),
  conferenceUrl: s.string().nullable(),
  subgroup: s.number().nullable(),
  teacherId: s.number().nullable(),
  isIet: s.boolean(),
  isOnline: s.boolean(),
  dayTimeSlot: s.number().min(1).max(8),
  // date: s.string().dateTime(),
  // beginTime: s.string().dateTime(),
  // endTime: s.string().dateTime(),
  weekNumber: s.number(),
  weekday: s.number(),
  comment: s.string(),
  userId: s.number(), //
  targetUserIds: s.array(s.number()),
  targetGroupIds: s.array(s.number()),
  targetFlowIds: s.array(s.number()),
})
export type CustomizationData = s.infer<typeof CustomizationDataSchema>

export const CustomizationDataSchemaPartial =
  CustomizationDataSchema.partial().requiredFor(
    "weekNumber",
    "weekday",
    "dayTimeSlot",
  )
export type CustomizationDataPartial = s.infer<
  typeof CustomizationDataSchemaPartial
>

function normalizeCustomLessonData(data: CustomizationDataPartial) {
  const normalizedData = Object.assign({}, data)
  delete normalizedData.targetUserIds
  delete normalizedData.targetGroupIds
  delete normalizedData.targetFlowIds

  const lessonDate = getLessonDate(data.weekNumber, data.weekday)
  return Object.assign(normalizedData, {
    date: lessonDate,
    beginTime: new Date(
      lessonDate.getTime() + TimeSlotMap[data.dayTimeSlot].beginDelta,
    ),
    endTime: new Date(
      lessonDate.getTime() + TimeSlotMap[data.dayTimeSlot].endDelta,
    ),
  })
}

export async function addCustomLesson(
  user: User,
  customData: CustomizationDataPartial & { id?: null | undefined },
) {
  log.debug(
    `Adding custom lesson (${customData.lessonInfoId ?? "0"}/${customData.lessonId}) with ${JSON.stringify(customData)}`,
    { user: user.id },
  )

  // Extract target IDs for relations
  const targetUserIds = customData.targetUserIds ?? []
  const targetGroupIds = customData.targetGroupIds ?? []
  const targetFlowIds = customData.targetFlowIds ?? []

  const data = normalizeCustomLessonData(customData)
  data.userId = user.id

  if (data.lessonInfoId) {
    const lessonsToOverride = await db.lesson.findMany({
      where: { infoId: data.lessonInfoId },
    })
    const lessons = lessonsToOverride.map((lesson) => {
      const custom = normalizeCustomLessonData(
        Object.assign({}, customData, {
          type: data.type ? (data.type as LessonType) : undefined,
          lessonId: lesson.id,
          weekNumber: lesson.weekNumber,
          weekday: lesson.weekday,
          userId: user.id,
        }),
      )
      return custom as CustomLesson
    })
    const created = await db.customLesson.createMany({ data: lessons })
    await invalidateTimetableCache(user)
    return created
  }

  if (data.lessonId) {
    if (!(await db.lesson.findUnique({ where: { id: data.lessonId } })))
      data.lessonId = undefined
  }

  for (const userId of targetUserIds) {
    if (!(await db.user.findUnique({ where: { id: userId } }))) {
      throw new Error(`User with id ${userId} not found`)
    }
  }

  for (const groupId of targetGroupIds) {
    if (!(await db.group.findUnique({ where: { id: groupId } }))) {
      throw new Error(`Group with id ${groupId} not found`)
    }
  }

  for (const flowId of targetFlowIds) {
    if (!(await db.flow.findUnique({ where: { id: flowId } }))) {
      throw new Error(`Flow with id ${flowId} not found`)
    }
  }

  const created = await db.customLesson.create({
    data: Object.assign({}, data, {
      id: undefined,
      type: customData.type ? (customData.type as LessonType) : undefined,
      userId: user.id,
      targetUsers: { connect: targetUserIds.map((id) => ({ id })) },
      targetGroups: { connect: targetGroupIds.map((id) => ({ id })) },
      targetFlows: { connect: targetFlowIds.map((id) => ({ id })) },
    }),
  })
  await invalidateTimetableCache(user)
  return created
}

export async function deleteCustomLesson(user: User, lessonId: number) {
  log.debug(`Deleting CustomLesson#${lessonId}`, { user: user.id })

  const target = await db.customLesson.findUnique({
    where: { id: lessonId, userId: user.id },
  })
  if (!target) return null

  let result
  if (target.lessonInfoId) {
    result = await db.customLesson.deleteMany({
      where: { lessonInfoId: target.lessonInfoId, userId: user.id },
    })
  } else {
    result = await db.customLesson.delete({ where: { id: target.id } })
  }
  await invalidateTimetableCache(user)
  return result
}

export async function editCustomLesson(
  user: User,
  customData: CustomizationDataPartial & { id: number },
) {
  log.debug(
    `Editing ${customData.lessonInfoId ?? "0"}/${customData.lessonId} with ${JSON.stringify(customData)}`,
    { user: user.id },
  )

  log.debug(
    `Adding custom lesson (${customData.lessonInfoId ?? "0"}/${customData.lessonId}) with ${JSON.stringify(customData)}`,
    { user: user.id },
  )

  // Extract target IDs for relations
  const targetUserIds = customData.targetUserIds ?? []
  const targetGroupIds = customData.targetGroupIds ?? []
  const targetFlowIds = customData.targetFlowIds ?? []

  const data = normalizeCustomLessonData(customData)
  data.id = customData.id
  data.userId = user.id

  for (const userId of targetUserIds) {
    if (!(await db.user.findUnique({ where: { id: userId } }))) {
      throw new Error(`User with id ${userId} not found`)
    }
  }

  for (const groupId of targetGroupIds) {
    if (!(await db.group.findUnique({ where: { id: groupId } }))) {
      throw new Error(`Group with id ${groupId} not found`)
    }
  }

  for (const flowId of targetFlowIds) {
    if (!(await db.flow.findUnique({ where: { id: flowId } }))) {
      throw new Error(`Flow with id ${flowId} not found`)
    }
  }

  const target = await db.customLesson.findUnique({
    where: { id: data.id, userId: user.id },
  })
  if (!target) return null

  if (target.lessonInfoId) {
    const lessonsToOverride = await db.customLesson.findMany({
      where: { lessonInfoId: target.lessonInfoId, userId: user.id },
    })
    const lessons = [] as unknown[]
    for (const lesson of lessonsToOverride) {
      const custom = normalizeCustomLessonData(
        Object.assign({}, customData, {
          id: lesson.id,
          lessonId: lesson.lessonId,
          lessonInfoId: target.lessonInfoId,
          type: data.type ? (data.type as LessonType) : undefined,
          weekNumber: lesson.weekNumber,
          weekday: lesson.weekday,
          userId: user.id,
        }),
      ) as CustomLesson
      lessons.push(
        await db.customLesson.update({
          where: { id: lesson.id },
          data: Object.assign({}, custom, {
            targetUsers: { set: targetUserIds.map((id) => ({ id })) },
            targetGroups: { set: targetGroupIds.map((id) => ({ id })) },
            targetFlows: { set: targetFlowIds.map((id) => ({ id })) },
          }),
        }),
      )
    }
    await invalidateTimetableCache(user)
    return lessons
  }

  if (data.lessonId) {
    if (!(await db.lesson.findUnique({ where: { id: data.lessonId } })))
      data.lessonId = undefined
  }

  const updated = await db.customLesson.update({
    where: { id: data.id },
    data: Object.assign({}, data, {
      id: undefined,
      type: customData.type ? (customData.type as LessonType) : undefined,
      userId: user.id,
      targetUsers: { set: targetUserIds.map((id) => ({ id })) },
      targetGroups: { set: targetGroupIds.map((id) => ({ id })) },
      targetFlows: { set: targetFlowIds.map((id) => ({ id })) },
    }),
  })
  await invalidateTimetableCache(user)
  return updated
}

/**
 * Custom lessons are merged into a timetable at generation time and the
 * result is cached on the week row for an hour. Bump `cachedUntil` on the
 * owner's weeks so the next schedule request regenerates with the change.
 */
export async function invalidateTimetableCache(user: User, weekNumbers?: number[]) {
  const result = await db.week.updateMany({
    where: {
      owner: user.id,
      ...(weekNumbers?.length ? { number: { in: weekNumbers } } : {}),
    },
    data: { cachedUntil: new Date(0) },
  })
  log.debug(`Invalidated cached timetables for user`, {
    user: user.id,
    object: { weeks: result.count },
  })
  return result
}

export function applyCustomization(
  lesson: TimetableLesson,
  customLesson: CustomLesson & {
    groups: Group[]
    flows: Flow[]
    teacher: Teacher | null
    user: User
  },
) {
  // DateTime customization is applied beforehand.
  lesson.original = Object.assign({}, lesson)
  lesson.customized = {
    hidden: customLesson.hideLesson,
    disabled: !customLesson.isEnabled,
    customizedBy: customLesson.userId,
    comment: customLesson.comment,
  }

  const propsToCopy: (keyof TimetableLesson & keyof CustomLesson)[] = [
    "discipline",
    "type",
    "isOnline",
    "isIet",
    "building",
    "room",
    "conferenceUrl",
    "subgroup",
    "dayTimeSlot",
    "beginTime",
    "endTime",
  ]
  const changes: Partial<CustomLesson> = Object.fromEntries(
    Object.entries(customLesson).filter(
      ([k, v]) => v && (propsToCopy as string[]).includes(k),
    ),
  )
  Object.assign(lesson, changes)
  if (customLesson.teacher)
    lesson.teacher = {
      name: customLesson.teacher.name,
      id: customLesson.teacherId,
    }
  if (customLesson.groups)
    lesson.groups = customLesson.groups.map((g) => g.name)
  if (customLesson.flows) lesson.flows = customLesson.flows.map((f) => f.name)
  lesson.id = customLesson.id
}
