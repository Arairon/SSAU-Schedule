import type { Bot } from "grammy"
import { type Context } from "./types"
import log from "@/bot/logger"
import { env } from "@/bot/env"
import { CommandGroup } from "@grammyjs/commands"
import { formatBigInt } from "@ssau-schedule/shared/utils"
import { api } from "@/bot/serverClient"
import type { MessageEntity } from "grammy/types"
import { getUser } from "./misc"
import { getVersionString } from "@ssau-schedule/shared/version"
import {
  listStatePaths,
  resolveStateEntry,
  state,
  type StateEntry,
} from "../db"

export type ScheduledMessage = {
  chatId: string
  text: string
  entities?: MessageEntity[]
  sendAt: Date
  source?: string
  image?: string // base64
}

// Task for any testing that needs to happen
async function taskTest() {
  // nothing
}

export const adminCommands = new CommandGroup<Context>()

export async function initAdmin(bot: Bot<Context>) {
  const commands = adminCommands

  commands.command("runtask", "Runs a specific task", async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()
    const args = ctx.message.text.split(" ")
    args.shift()
    const arg = args[0]?.trim().toLowerCase()
    switch (arg) {
      case "dailyupd": {
        const msg = await ctx.reply(
          "Запущено ежедневное обновление недель и постановка уведомлений в очередь",
        )
        await api.tasks.dailyWeekUpdate.post()
        await ctx.api.editMessageText(
          msg.chat.id,
          msg.message_id,
          "Ближайшие недели обновлены. Изображения прегенерированы. Уведомления поставлены в очередь",
        )
        return
      }
      case "test": {
        await ctx.reply("Выполняю тестовую задачу")
        return taskTest()
      }
      case "renotifs":
      case "notifs": {
        // 'renotifs' invalidates all queued notifications before re-queueing them (used to be a fallthrough)
        if (arg === "renotifs") {
          const res = await api.tasks.invalidateDailyNotificationsForAll
            .post()
            .then((res) => res.data)
          await ctx.reply(`Отменена отправка ${res?.count} уведомлений`)
        }
        const msg = await ctx.reply("Запущена постановка уведомлений в очередь")
        const updResult = await api.tasks.scheduleDailyNotificationsForAll
          .post()
          .then((res) => res.data)
        await ctx.api.editMessageText(
          msg.chat.id,
          msg.message_id,
          `${updResult?.count} Уведомлений поставлено в очередь.`,
        )
        break
      }
      case "preuploadimages": {
        const imageCount = await api.tasks.unoploadedWeekImagesCount
          .get()
          .then((res) => res.data?.count ?? 0)
        if (imageCount === 0) {
          return ctx.reply("Нет изображений для загрузки")
        }
        const msg = await ctx.reply(
          `Запущена предзагрузка изображений расписаний. Всего: ${imageCount}`,
        )
        const res = await api.tasks.uploadWeekImagesWithoutTgId
          .post()
          .then((res) => res.data)
        if (!res) {
          await ctx.api.editMessageText(
            msg.chat.id,
            msg.message_id,
            `Сервер вернул некорректный ответ.`,
          )
        } else {
          await ctx.api.editMessageText(
            msg.chat.id,
            msg.message_id,
            `Предзагрузка завершена. Всего: ${res.total}, загружено: ${res.uploaded}, ошибок: ${res.failed}, время: ${formatBigInt(res.totalWallMs)}мс (сумма по изображениям: ${formatBigInt(res.totalImageMs)}мс, среднее: ${formatBigInt(res.avgImageMs)}мс/изобр.)`,
          )
        }
        break
      }
      default: {
        return ctx.reply(
          "Задача не найдена\nЗадачи: dailyupd, test, renotifs, notifs, preuploadImages",
        )
      }
    }
  })

  commands.command(
    "invalidate",
    "Invalidates various cached info",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()
      const args = ctx.message.text.split(" ")
      args.shift()
      const arg = args[0]?.trim().toLowerCase()
      const user = await getUser(ctx, { required: true })
      if (!user) return
      if (arg === "cache") {
        const target =
          ctx.from.id === env.SCHED_BOT_ADMIN_TGID && args.includes("all")
            ? undefined
            : user.id
        await api.cache.week.invalidate.patch(
          target ? { owner: target } : { all: true },
        )
        if (target) {
          await api.cache["user-ics"].invalidate.patch({ userId: target })
        } else {
          await api.cache["user-ics"].invalidate.patch({ all: true })
        }
        log.debug(
          `Invalidated cached timetables, images and ics for #${target ?? "all"}`,
          { user: ctx.from.id },
        )
        return ctx.reply(
          `Сброшены сгенерированные расписания и календари для #${target ?? "all"}`,
        )
      } else if (arg === "images") {
        if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID)
          return ctx.reply("Нет, спасибо.")
        if (args.includes("hard")) {
          const result = await api.cache["week-image"].invalidate
            .patch({ all: true, hard: true })
            .then((res) => res.data)
          return ctx.reply(
            `Сброшены все ${result?.count} изображений. <i>Как жестоко...</i>`,
            { parse_mode: "HTML" },
          )
        } else {
          const result = await api.cache["week-image"].invalidate
            .patch({ all: true, hard: false })
            .then((res) => res.data)
          return ctx.reply(
            `${result?.count} изображений были отмечены невалидными`,
          )
        }
      } else if (arg === "notifs") {
        if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID)
          return ctx.reply("Нет, спасибо.")
        const result = await api.tasks.clearNotifications
          .post()
          .then((res) => res.data)
        return ctx.reply(`Отменена отправка ${result?.count} сообщений`)
      } else if (arg === "weeks") {
        if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID)
          return ctx.reply("Нет, спасибо.")
        const result = await api.cache.week.invalidate
          .patch({ all: true, hard: true })
          .then((res) => res.data)
        return ctx.reply(
          `Сброшены все ${result?.updated} недели. <i>Как жестоко...</i>`,
          { parse_mode: "HTML" },
        )
      }

      return ctx.reply("Опции: cache, images, notifs, weeks")
    },
  )

  // debug command used to test error handling
  commands.command(
    "suicide",
    "Calls `throw` to test error handling",
    (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      if (ctx.from.id === env.SCHED_BOT_ADMIN_TGID)
        throw new Error("Well, fuck")
      else
        return ctx.reply(
          `Ты. Ужасный. Человек.\n<i>Я серьёзно, тут так и написано: "Ужасный человек"</i>`,
          { parse_mode: "HTML" },
        )
    },
  )

  commands.command(
    "broadcasttest",
    '"Broadcasts" the message back to sender',
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()
      const text = ctx.message.text.slice(14).trimStart()
      if (!text)
        return ctx.reply("Получено пустое сообщение. Отправка отменена")
      const entities = ctx.message.entities?.slice(1)
      entities?.map((e) => (e.offset -= ctx.message.text.length - text.length))
      const msg = {
        chatId: `${ctx.chat.id}`,
        text,
        entities: entities as object[],
        sendAt: new Date(),
        source: "broadcast",
      }
      await api.tasks.scheduleMessages.post([msg])
      const replyHeader = `1 Сообщение следующего содержания\n---\n`
      entities?.map((e) => (e.offset += replyHeader.length))
      return ctx.reply(
        `${replyHeader}${text}\n---\nБыло поставлено в очередь на отправку`,
        { entities },
      )
    },
  )

  commands.command(
    "broadcast",
    "Broadcasts the message to all bot users",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()
      const text = ctx.message.text.slice(10).trimStart()
      if (!text)
        return ctx.reply("Получено пустое сообщение. Отправка отменена")
      const entities = ctx.message.entities?.slice(1)
      entities?.map((e) => (e.offset -= ctx.message.text.length - text.length))
      const users = await api.user.all.get().then((res) => res.data ?? [])
      const msgs: ScheduledMessage[] = []
      const asap = new Date()
      for (const user of users) {
        msgs.push({
          chatId: `${user.tgId.toString()}`,
          text,
          entities: entities,
          sendAt: asap,
          source: "broadcast",
        })
      }
      await api.tasks.scheduleMessages.post(
        msgs as {
          chatId: string
          text: string
          entities: object[]
          sendAt: Date
          source: string
        }[],
      )
      const replyHeader = `${msgs.length} Сообщений следующего содержания\n---\n`
      entities?.map((e) => (e.offset += replyHeader.length))
      return ctx.reply(
        `${replyHeader}${text}\n---\nБыло поставлено в очередь на отправку`,
        { entities },
      )
    },
  )

  commands.command(
    "whois",
    "Returns information about a user",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()

      const argument = ctx.message.text.split(/\s+/, 2)[1]?.trim()
      if (!argument)
        return ctx.reply("Использование: /whois [id] или /whois #[id]")

      const isDatabaseId = argument.startsWith("#")
      const id = isDatabaseId ? argument.slice(1) : argument
      if (!/^\d+$/.test(id))
        return ctx.reply("Идентификатор должен быть числом")

      const response = isDatabaseId
        ? await api.user.id({ id: Number(id) }).get()
        : await api.user.tgid({ id: String(id) }).get()
      if (response.status === 404) return ctx.reply("Пользователь не найден")
      if (response.status !== 200 || !response.data)
        return ctx.reply("Не удалось получить информацию о пользователе")

      return ctx.reply(`<pre>${JSON.stringify(response.data, null, 2)}</pre>`, {
        parse_mode: "HTML",
      })
    },
  )

  commands.command(
    "msg",
    "Sends a message to a Telegram user",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()

      const match = /^\/msg\s+(\d+)\s+([\s\S]+)$/.exec(ctx.message.text)
      if (!match) return ctx.reply("Использование: /msg [tgid] [text]")
      const [id, text] = match.slice(1)

      await ctx.api.sendMessage(id, text)
      return ctx.reply(`Сообщение отправлено\n---\n${text}`)
    },
  )

  commands.command(
    "stats",
    "Returns various info about user/bot",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      const user = await getUser(ctx, { required: true })
      if (!user) return
      if (ctx.message.text.includes("admin")) {
        if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID)
          return ctx.reply("Вы не администратор")
        const stats = await api.tasks.stats.get().then((res) => res.data)
        if (!stats) {
          return ctx.reply("Сервер вернул некорректный ответ.")
        }
        const notificationsCount = stats.notifications.reduce(
          (a: number, b) => a + b.count,
          0,
        )
        return ctx.reply(`\
Всего пользователей: ${stats.usersCount} (Активных за 30 дней: ${stats.usersActiveInLastMonth})
Всего авторизованных: ${stats.usersLoggedIn} (Активных за 30 дней: ${stats.usersLoggedInInLastMonth})
Всего изображений: ${stats.weekImageCount} на ${stats.weekCount} недель
Всего ICS: ${stats.userIcsCount} + ${stats.groupIcsCount}
Всего уведомлений в очереди: ${notificationsCount}${notificationsCount ? `\n  - ${stats.notifications.map((i) => `${i.source}: ${i.count}`).join("\n  - ")}` : ""}
        `)
      }
      return ctx.reply(`\
Вы: ${user.fullname ?? "Неизвестный Пользователь"}
Ваша группа: ${user.group?.name ?? "Отсутствует"} ${user.subgroup ? `(Подгруппа: ${user.subgroup})` : ""}
${user.authCookie
          ? `Сессия в ЛК активна ${user.username && user.password ? "(Данные для входа сохранены)" : ""}`
          : `Вы не вошли в ЛК`
        }
`)
      // Уведомлений в очереди: ${notificationsCount}${notificationsCount ? `\n  - ${notifications.map((i) => `${i.source}: ${i._count._all}`).join("\n  - ")}` : ""}
    },
  )

  commands.command("version", "Returns bot version info", async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    const serverVersionInfo = await api.version
      .get({
        headers: {
          "x-internal-api-secret": env.SCHED_SERVER_INTERNAL_API_SECRET,
        },
      })
      .then((res) => res.data)
    const serverVersion = serverVersionInfo
      ? getVersionString({ format: "long", versionInfo: serverVersionInfo })
      : "[Ошибка получения версии сервера]"
    const botVersion = getVersionString({ format: "long" })

    return ctx.reply(`\
Версия бота:
${botVersion} @${env.SCHED_HOST_NAME}
Версия сервера:
${serverVersion}
`)
  })

  const allowedAdminCmds = ["state"] as const
  type AllowedAdminCmd = (typeof allowedAdminCmds)[number]
  // Parses the raw argument of "/admin state <path> <value>" according to the entry's kind. Returns undefined on invalid input.
  function parseStateValue(entry: StateEntry, raw: string): unknown {
    switch (entry.kind) {
      case "boolean": {
        const v = raw.toLowerCase()
        if (v === "true" || v === "1") return true
        if (v === "false" || v === "0") return false
        return undefined
      }
      case "number": {
        const v = Number(raw)
        return Number.isFinite(v) ? v : undefined
      }
      case "string":
        return raw
      case "array":
      case "json": {
        try {
          return JSON.parse(raw)
        } catch {
          return undefined
        }
      }
    }
  }
  function isAllowedAdminCmd(cmd: string): cmd is AllowedAdminCmd {
    return allowedAdminCmds.some((allowed) => allowed === cmd)
  }

  commands.command("admin", "Various admin utils", async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()

    const [cmd, ...args] = ctx.match.split(" ")
    if (!isAllowedAdminCmd(cmd)) {
      return ctx.reply(
        `Invalid cmd: ${cmd}. See: ${allowedAdminCmds.join(", ")}`,
      )
    }
    switch (cmd) {
      case "state": {
        if (!args[0]) {
          return ctx.reply(
            "<pre>" + JSON.stringify(state, null, 2) + "</pre>",
            { parse_mode: "HTML" },
          )
        }
        const entry = resolveStateEntry(args[0])
        if (!entry) {
          return ctx.reply(
            `Unknown state path: ${args[0]}\nAvailable:\n${listStatePaths().join("\n")}`,
          )
        }
        if (args[1] !== undefined) {
          const value = parseStateValue(entry, args.slice(1).join(" "))
          if (value === undefined) {
            return ctx.reply(
              `Invalid value for ${entry.path} (${entry.kind}): ${args.slice(1).join(" ")}`,
            )
          }
          entry.set(value)
        }
        return ctx.reply(
          `<pre>${entry.path} = ${JSON.stringify(entry.get())}</pre>`,
          {
            parse_mode: "HTML",
          },
        )
      }
      default:
        cmd satisfies never
        return ctx.reply(`Unhandled cmd: ${String(cmd)}`)
    }
  })

  bot.use(commands)
  return commands
}
