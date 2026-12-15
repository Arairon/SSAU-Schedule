import type { Bot } from "grammy"
import log from "@/bot/logger"
import { stylemaps } from "@ssau-schedule/shared/themes/index"
import { getUserPreferences } from "@ssau-schedule/shared/utils"
import { api } from "@/bot/serverClient"
import { getUser } from "../misc"
import type { Context } from "../types"
import { closeOptions, updateOptionsMsg } from "./index"

/**
 * Preference-editing callbacks: theme selection, group/subgroup and the
 * ИОТ/военка display toggles.
 */
export function registerPreferenceCallbacks(bot: Bot<Context>) {
  bot.callbackQuery("options_themes", async (ctx) => {
    ctx.session.options.menu = "themes"
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery(/options_theme_set_(\w+)/, async (ctx) => {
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
    const theme = ctx.match[1]
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const preferences = getUserPreferences(user)
    if (preferences.theme === theme) {
      ctx.session.options.updText = `Оставляем тему: "${stylemaps[theme].description}"`
      ctx.session.options.menu = ""
      return updateOptionsMsg(ctx)
    }
    preferences.theme = theme
    await api.user.id({ id: user.id }).patch({ preferences })
    ctx.session.options.updText = `Тема успешно изменена на "${stylemaps[theme].description}"`
    ctx.session.options.menu = ""
    //if (ctx.session.scheduleViewer.message && ctx.session.scheduleViewer.week)
    //  void sendTimetable(ctx, ctx.session.scheduleViewer.week);
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_group", async (ctx) => {
    ctx.session.options.menu = "group"
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_group_change", async (ctx) => {
    await ctx.answerCallbackQuery().catch(() => {
      /* ignore */
    })
    await closeOptions(ctx)
    return ctx.conversation.enter("GROUP_CHANGE")
  })

  bot.callbackQuery(/options_subgroup_\d/, async (ctx) => {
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
    const rawtarget = action.charAt(action.length - 1)
    if (Number.isNaN(Number(rawtarget))) {
      return ctx.reply(
        `Произошла ошибка. Подгруппа не является числом... Как так то...`,
      )
    }
    const target = Number(rawtarget)
    const user = await getUser(ctx, { required: true })
    if (!user) return
    if (target === user.subgroup || (!target && !user.subgroup)) {
      ctx.session.options.updText = `Оставляем подгруппу: "${(user.subgroup ?? 0) || "Обе"}"`
      ctx.session.options.menu = ""
      return updateOptionsMsg(ctx)
    }
    await api.user.id({ id: user.id }).patch({
      subgroup: target,
    })
    await api.cache["user-ics"].invalidate.patch({ userId: user.id })
    await api.cache.week.invalidate.patch({ owner: user.id })
    //if (ctx.session.scheduleViewer.message && ctx.session.scheduleViewer.week)
    //  void sendTimetable(ctx, ctx.session.scheduleViewer.week);
    ctx.session.options.updText = `Подгруппа изменена на "${target || "Обе"}"`
    ctx.session.options.menu = ""
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_toggle_iet", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const preferences = getUserPreferences(user)
    preferences.showIet = !preferences.showIet
    await api.user.id({ id: user.id }).patch({
      preferences,
    })
    await api.cache["user-ics"].invalidate.patch({ userId: user.id })
    await api.cache.week.invalidate.patch({ owner: user.id })
    //if (ctx.session.scheduleViewer.message && ctx.session.scheduleViewer.week)
    //  void sendTimetable(ctx, ctx.session.scheduleViewer.week);
    ctx.session.options.updText = `Отображение ИОТов ${preferences.showIet ? "включено" : "отключено"}`
    ctx.session.options.menu = ""
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_toggle_military", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const preferences = getUserPreferences(user)
    preferences.showMilitary = !preferences.showMilitary

    await api.user.id({ id: user.id }).patch({
      preferences,
    })
    await api.cache["user-ics"].invalidate.patch({ userId: user.id })
    await api.cache.week.invalidate.patch({ owner: user.id })
    //if (ctx.session.scheduleViewer.message && ctx.session.scheduleViewer.week)
    //  void sendTimetable(ctx, ctx.session.scheduleViewer.week);
    ctx.session.options.updText = `Отображение военки ${preferences.showMilitary ? "включено" : "отключено"}`
    ctx.session.options.menu = ""
    return updateOptionsMsg(ctx)
  })
}
