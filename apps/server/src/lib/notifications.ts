import { db } from "@/server/db"
import log from "@/server/logger"
import type { MessageEntity } from "grammy/types"
import { botApi } from "./botApiClient"

export type ScheduledMessage = {
  chatId: string
  text: string
  entities?: MessageEntity[]
  sendAt: Date
  source?: string
  image?: string // base64
}

export type DbScheduledMessage = {
  chatId: string
  text: string
  entities?: object[]
  sendAt: Date
  source?: string
  image?: string // base64
}

export async function sendScheduledNotifications() {
  const now = new Date()
  const messages = await db.scheduledMessage.findMany({
    where: { sendAt: { lte: now }, wasSentAt: null },
    orderBy: { sendAt: "asc" },
    take: 600, // docs say 30/s per inactive, but why risk it... https://limits.tginfo.me/en
  })
  if (messages.length === 0) return
  log.info(`Sending ${messages.length} pending notifications`, {
    user: "notifications",
  })
  const res = await botApi.msgs
    .post(
      messages.map((i) => ({ ...i, entities: (i.entities ?? []) as object[] })),
    )
    .then((res) => res.data)

  if (!res) {
    log.error(`Failed to send scheduled notifications: no response from bot`, {
      user: "notifications",
    })
    return
  }

  if (res.sentIds?.length) {
    await db.scheduledMessage.updateMany({
      where: { id: { in: res.sentIds } },
      data: { wasSentAt: now },
    })
  }
  if (res.rejectedIds?.length) {
    await db.scheduledMessage.updateMany({
      where: { id: { in: res.rejectedIds } },
      // epoch timestamp marks the message as "done, do not retry" — rejected
      // messages (e.g. blocked bot) are never re-sent
      data: { wasSentAt: new Date(0) },
    })
  }
  // failed messages will be retried in the next run, so no need to update them

  log.debug(
    `Sent ${res.sentIds.length}. ${res.rejectedIds.length} were rejected. ${res.failedIds.length} have failed.`,
    {
      user: "notifications",
    },
  )
}

export function invalidateDailyNotificationsForTarget(target: string) {
  return db.scheduledMessage.updateMany({
    where: { source: { startsWith: "daily" }, wasSentAt: null, chatId: target },
    data: { wasSentAt: new Date(0) },
  })
}

export function invalidateDailyNotificationsForAll() {
  return db.scheduledMessage.updateMany({
    where: { source: { startsWith: "daily" }, wasSentAt: null },
    data: { wasSentAt: new Date(0) },
  })
}
