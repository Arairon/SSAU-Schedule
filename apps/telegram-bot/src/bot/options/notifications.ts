import type { Bot } from "grammy"
import log from "@/bot/logger"
import { getUserPreferences } from "@ssau-schedule/shared/utils"
import { api } from "@/bot/serverClient"
import { getUser } from "../misc"
import type { Context } from "../types"
import { updateOptionsMsg } from "./index"

/**
 * Notification-related options: menu navigation callbacks, the daystart
 * preset picker and the next-lesson/day/week toggles.
 */
export function scheduleUserNotificationsUpdate(
  ctx: Context,
  user: { groupId: number; id: number },
) {
  if (ctx.session.options.notificationsRescheduleTimeout) {
    clearTimeout(ctx.session.options.notificationsRescheduleTimeout)
  }
  const chat = ctx.chat
  const from = ctx.from
  if (!chat || !from || !user.groupId) return
  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  ctx.session.options.notificationsRescheduleTimeout = setTimeout(async () => {
    // const now = new Date();
    // const weekNumber = getWeekFromDate(now) + (now.getDay() === 0 ? 1 : 0);
    await api.user.id({ id: user.id }).notifications.reschedule.post()
  }, 30_000)
}

export function registerNotificationCallbacks(bot: Bot<Context>) {
  bot.callbackQuery("options_notifications", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    ctx.session.options.menu = "notifications"
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_notifications_daystart_edit", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    ctx.session.options.menu = "notifications_daystart"
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery(
    /^options_notifications_daystart_set_(\d+)$/,
    async (ctx) => {
      if (!ctx.session.options.message)
        ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
      const action = "data" in ctx.callbackQuery ? ctx.callbackQuery.data : null
      if (!action) {
        log.error(
          `Action not found error. Action: ${JSON.stringify(ctx.callbackQuery)}`,
          { user: ctx.callbackQuery.from.id },
        )
        return ctx.reply(
          `Произошла ошибка, пожалуйста попробуйте переоткрыть меню настроек`,
        )
      }
      const rawtarget = ctx.match[1]
      if (Number.isNaN(Number(rawtarget))) {
        return ctx.reply(
          `Произошла ошибка. Время не является числом... Как так то...`,
        )
      }
      const time = Number(rawtarget) * 60
      const user = await getUser(ctx, { required: true })
      if (!user) return
      const preferences = getUserPreferences(user)
      if (time === preferences.notifyBeforeLessons) {
        ctx.session.options.updText = `Оставляем время: "${time / 60} мин"`
        ctx.session.options.menu = "notifications"
        return updateOptionsMsg(ctx)
      }
      preferences.notifyBeforeLessons = time
      await api.user.id({ id: user.id }).patch({
        preferences,
      })
      if (time)
        ctx.session.options.updText = `Установлено время: "${time / 60} мин"`
      else
        ctx.session.options.updText = `Уведомления перед началом занятий отключены`
      ctx.session.options.menu = "notifications"
      if (user.groupId)
        scheduleUserNotificationsUpdate(
          ctx,
          user as { groupId: number; id: number },
        )
      return updateOptionsMsg(ctx)
    },
  )

  bot.callbackQuery("options_notifications_nextlesson_toggle", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const preferences = getUserPreferences(user)
    preferences.notifyAboutNextLesson = !preferences.notifyAboutNextLesson
    await api.user.id({ id: user.id }).patch({
      preferences,
    })
    ctx.session.options.updText = `Уведомления о следующей паре ${preferences.notifyAboutNextLesson ? "включены" : "отключены"}`
    ctx.session.options.menu = "notifications"
    if (user.groupId)
      scheduleUserNotificationsUpdate(
        ctx,
        user as { groupId: number; id: number },
      )
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_notifications_nextday_toggle", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const preferences = getUserPreferences(user)
    preferences.notifyAboutNextDay = !preferences.notifyAboutNextDay
    await api.user.id({ id: user.id }).patch({
      preferences,
    })
    ctx.session.options.updText = `Уведомления о следующем дне ${preferences.notifyAboutNextDay ? "включены" : "отключены"}`
    ctx.session.options.menu = "notifications"
    if (user.groupId)
      scheduleUserNotificationsUpdate(
        ctx,
        user as { groupId: number; id: number },
      )
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_notifications_nextweek_toggle", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const preferences = getUserPreferences(user)
    preferences.notifyAboutNextWeek = !preferences.notifyAboutNextWeek
    await api.user.id({ id: user.id }).patch({
      preferences,
    })
    ctx.session.options.updText = `Уведомления о следующей неделе ${preferences.notifyAboutNextWeek ? "включены" : "отключены"}`
    ctx.session.options.menu = "notifications"
    if (user.groupId)
      scheduleUserNotificationsUpdate(
        ctx,
        user as { groupId: number; id: number },
      )
    return updateOptionsMsg(ctx)
  })
}
