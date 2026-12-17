import { type Bot } from "grammy"
import { CommandGroup } from "@grammyjs/commands"
import type { Context } from "../types"
import log from "@/bot/logger"
import { env } from "@/bot/env"
import { api } from "@/bot/serverClient"
import { handleError } from "../index"
import { openSettings } from "../options"
import { getUser, ignoreError } from "../misc"
import { sendTimetable } from "./sendTimetable"
import { sendSelector } from "./selector"
import { registerTextScheduleViews } from "./textCommands"
import { getWeekFromDate } from "@ssau-schedule/shared/date"

// TODO: reimplement group chat schedules. sendGroupTimetable below is kept
// verbatim for reference; its sendTimetable call uses the old signature.
// async function sendGroupTimetable(
//   ctx: Context,
//   week: number,
//   opts?: { forceUpdate?: boolean },
// ) {
//   if (!ctx.chat || !ctx.from) return;
//   if (
//     ctx.session.startedScheduleUpdateAt &&
//     Date.now() - ctx.session.startedScheduleUpdateAt.getTime() < 30_000
//   ) {
//     return answerCallbackQueryOrReply(
//       ctx,
//       "Обновление уже запущено, пожалуйста подождите.",
//     );
//   }
//   ctx.session.startedScheduleUpdateAt = new Date();
//   const groupChat = await db.groupChat.findUnique({
//     where: { tgId: ctx.chat.id },
//     include: { user: true },
//   });

//   if (!groupChat) {
//     return ctx.reply(
//       `Этот чат не зарегистрирован для получения расписаний. Администратор чата должен быть зарегистрирован в боте и использовать команду /options@${ctx.me.username} в этом чате.`,
//     );
//   }
//   if (!groupChat.groupId) {
//     return ctx.reply(
//       `В этом чате не закреплена группа. Администратор чата должен закрепить группу через /options@${ctx.me.username}.`,
//     );
//   }
//   if (!groupChat.user) {
//     return ctx.reply(
//       `Ответственный за обновления не назначен. Администратор чата должен назначить себя ответственным через /options@${ctx.me.username}.`,
//     );
//   }

//   log.debug(`User requested group#${groupChat.id} schedule`, {
//     user: ctx.from.id,
//   });

//   try {
//     return sendTimetable(ctx, groupChat.user, week, groupChat.groupId, opts);
//   } finally {
//     ctx.session.startedScheduleUpdateAt = null;
//   }
// }

export const scheduleCommands = new CommandGroup<Context>()

export async function initSchedule(bot: Bot<Context>) {
  const commands = scheduleCommands

  commands.command("schedule", "Расписание", async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    ctx.session.scheduleViewer = {
      chatId: ctx.chat.id,
      message: 0,
      week: 0,
      mode: "group",
    }
    const group = /^.* (\d{4}(?:-\d*)?D?)(?: \d+)?$/
      .exec(ctx.message.text)
      ?.at(1)
    const groupIds = group
      ? await api.ssau.findGroupOrOptions
        .get({ query: { name: group } })
        .then((res) => res.data)
        .catch(() => null)
      : undefined
    let groupId: number | undefined = undefined
    if (group || groupIds) {
      if (
        groupIds === null ||
        (Array.isArray(groupIds) && groupIds.length === 0)
      ) {
        return ctx.reply(`Группа "${group}" не найдена`)
      } else if (Array.isArray(groupIds)) {
        if (groupIds.length === 1) groupId = groupIds[0].id
        else return sendSelector(ctx, groupIds, "group")
      }
    }
    const weekArg = ctx.message.text
      .split(/\s+/)
      .slice(1)
      .find((arg) => /^\d{1,2}$/.test(arg))
    const week = weekArg ? Number(weekArg) : 0

    // if (!groupId && ctx.chat.type !== "private") {
    //   return sendGroupTimetable(ctx, week);
    // }
    await sendTimetable(ctx, {
      week,
      groupId,
    }).catch((e) => {
      return handleError(ctx, e as Error)
    })
  })

  bot.callbackQuery(
    /schedule_button_view_([gt])(\d+)\/(\d+)(\/force)?/,
    async (ctx) => {
      const match = ctx.match
      if (!match || match.length < 2) return ctx.answerCallbackQuery("Ошибка")
      const mode = match[1] as "g" | "t"
      const id = Number(match[2])
      const week = Number(match[3])
      const forceUpdate = Boolean(match[4])
      if (Number.isNaN(week) || Number.isNaN(id)) {
        log.warn(
          `Invalid view request: ${typeof ctx.match === "string" ? ctx.match : ctx.match.join()}`,
          {
            user: ctx.from.id,
          },
        )
        return ctx.answerCallbackQuery("Ошибка: Неверный запрос")
      }
      await sendTimetable(ctx, {
        week,
        groupId: mode === "g" ? id : undefined,
        teacherId: mode === "t" ? id : undefined,
        forceUpdate,
      }).catch((e) => {
        return handleError(ctx, e as Error)
      })
    },
  )

  bot.callbackQuery("open_options", (ctx) => {
    if (ctx.chat?.type !== "private") {
      return ctx.reply("Настройки доступны только в личнем чате")
    }
    void ctx.answerCallbackQuery().catch(ignoreError)
    return openSettings(ctx)
  })

  registerTextScheduleViews(bot, commands)

  commands.command("ics", "Ссылка на календарь ics", async (ctx, next) => {
    if (ctx.chat.type !== "private") return next()
    if (!ctx.from) {
      return ctx.reply(`У вас нет ID пользователя. <i>Что вы такое..?</i>`, {
        parse_mode: "HTML",
      })
    }
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const cal = await api.user
      .id({ id: user.id })
      .ics.get()
      .then((res) => res.data)
      .catch(() => null)
    if (!cal) {
      return ctx.reply(
        `Произошла ошибка при попытке создать календарь.\nПожалуйста попробуйте позже или свяжитесь с администратором бота`,
      )
    }
    return ctx.reply(
      `\
Ваша ссылка:
https://${env.SCHED_SERVER_DOMAIN}/api/v0/ics/${cal.uuid}

‼️Файл по этой ссылке не для скачивания‼️
Содержимое ссылки генерируется динамически в зависимости от текущего расписания и ваших настроек.
Добавьте её в календарь и включите синхронизацию.
 `,
      { link_preview_options: { is_disabled: true } },
    )
  })

  commands.command(
    "rasp",
    "Открыть текущее расписание на ssau.ru/rasp",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()

      const viewer = ctx.session.scheduleViewer
      const viewerOpen = viewer.chatId === ctx.chat.id
      let url: string | null = null

      if (viewerOpen && viewer.mode === "teacher" && viewer.teacherId) {
        url = `https://ssau.ru/rasp?staffId=${viewer.teacherId}`
        if (viewer.week !== getWeekFromDate(new Date())) url += `&selectedWeek=${viewer.week}`
      } else {
        const user = await getUser(ctx, { required: true })
        if (!user) return
        const groupId =
          viewerOpen && viewer.mode === "group"
            ? (viewer.groupId ?? user.groupId)
            : user.groupId
        if (!groupId) {
          return ctx.reply(
            "За вами не закреплена группа, я не знаю какое расписание вам отправить :D\nПожалуйста настройте группу через /options",
          )
        }
        url = `https://ssau.ru/rasp?groupId=${groupId}`
        if (viewerOpen && viewer.week !== getWeekFromDate(new Date())) {
          url += `&selectedWeek=${viewer.week}`
        }
      }

      return ctx.reply(`Публичное расписание:\n${url}`, {
        link_preview_options: { is_disabled: true },
      })
    },
  )

  bot.use(commands)
  return commands
}
