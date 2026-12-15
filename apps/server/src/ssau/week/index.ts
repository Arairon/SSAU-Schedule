import type { User } from "@/server/generated/prisma/client"
import { getWeek } from "@/server/lib/week"
import log from "@/server/logger"
import axios from "axios"
import { updateWeekFromRasp } from "./fromRasp"
import { updateWeekFromLk } from "./fromLk"
import { lk } from "../lk"
import { getCurrentYearId, getWeekFromDate } from "@ssau-schedule/shared/date"
import { scheduleMessage } from "@/server/lib/misc"
import { sendScheduledNotifications } from "@/server/lib/notifications"
import { db } from "@/server/db"

// Global axios defaults, previously set at the top of ssau/lessons.ts.
// Kept here so that importing the week module (via the ssau/lessons barrel)
// still applies them as before.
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
  else return updateWeekFromRasp(user, week, opts)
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
