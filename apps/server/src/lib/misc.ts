import type { MessageEntity } from "grammy/types"
import { db } from "@/server/db"
import { type TeacherType } from "@/server/ssau/schemas/schedule"
import { getPersonShortname } from "@ssau-schedule/shared/utils"
import z from "zod"

export const stringBool = z
  .string()
  .toLowerCase()
  .transform((val) => val === "true" || val === "1")
  .optional()

export async function ensureGroupExists(group: {
  id: number
  name?: string
  specId?: number
  specName?: string
  spec?: { id: number; name: string }
}) {
  const data = {
    id: group.id,
    name: group.name || undefined,
    specId: group.specId ?? group.spec?.id ?? undefined,
    specName: group.specName ?? group.spec?.name ?? undefined,
  }
  await db.group.upsert({
    where: { id: group.id },
    update: data,
    create: {
      ...data,
      name: data.name ?? `no-name-yet-${data.id}`
    },
  })
}

export async function ensureFlowExists(flow: {
  id: number
  name: string
  disciplineId?: number
  disciplineName?: string
  discipline?: { id: number; name: string }
}) {
  const data = {
    id: flow.id,
    name: flow.name,
    disciplineId: flow.disciplineId ?? flow.discipline?.id ?? undefined,
    disciplineName: flow.disciplineName ?? flow.discipline?.name ?? undefined,
  }
  await db.flow.upsert({
    where: { id: flow.id },
    update: data,
    create: data,
  })
}

export async function ensureTeacherExists(
  teacher: Omit<TeacherType, "state"> & { state?: string },
  opts: { noUpdate?: boolean } = {}
) {
  const data = {
    id: teacher.id,
    name: teacher.name,
    shortname: getPersonShortname(teacher.name),
    state: teacher.state ?? undefined,
  }
  return await db.teacher.upsert({
    where: { id: teacher.id },
    update: opts.noUpdate ? {} : data,
    create: {
      ...data,
      state: "unknown",
    },
  })
}

export async function scheduleMessage(
  target: string | number | bigint,
  sendAt: Date,
  text: string,
  opts?: { entities?: MessageEntity[]; image?: string; source?: string },
) {
  await db.scheduledMessage.create({
    data: {
      chatId: target.toString(),
      text,
      sendAt,
      entities: opts?.entities as object[],
      image: opts?.image,
      source: opts?.source,
    },
  })
}
