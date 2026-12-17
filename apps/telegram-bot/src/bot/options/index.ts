import { env } from "@/bot/env"
import log from "@/bot/logger"
import { CommandGroup } from "@grammyjs/commands"
import { stylemaps } from "@ssau-schedule/shared/themes/index"
import { getUserPreferences } from "@ssau-schedule/shared/utils"
import { type Bot } from "grammy"
import { type Context } from "../types"
import { api } from "@/bot/serverClient"
import { getUser, ignoreError } from "../misc"
import { uploadScheduleImage } from "../imageUploading"
import {
  menuText,
  renderDaystartMenu,
  renderGroupMenu,
  renderMainMenu,
  renderNotificationsMenu,
  renderProxyAccessMenu,
  renderThemesMenu,
} from "./menus"
import { registerNotificationCallbacks } from "./notifications"
import { registerPreferenceCallbacks } from "./preferences"
import { registerProxyAccessCallbacks } from "./proxyAccess"

export { scheduleUserNotificationsUpdate } from "./notifications"
// See options/groupchatDisabled.ts for the disabled group-chat feature.

/** Re-render the options message for the menu stored in the session. */
export async function updateOptionsMsg(ctx: Context) {
  const user = await getUser(ctx, { required: true })
  if (!user) return // getUser уже отправил сообщение об ошибке
  if (ctx.session.options.message === 0) {
    ctx.session.options.message = (await ctx.reply("Настройки")).message_id
  }
  const menu = ctx.session.options.menu
  const chat = ctx.chat?.id
  if (!chat) {
    return ctx.reply(
      "Произошла ошибка. Вы находитесь в несуществующем чате.\n(Я понятия не имею как это возможно)",
    )
  }
  const msgId = ctx.session.options.message
  const preferences = getUserPreferences(user)
  const newText = `\
Настройки
==============================
${(ctx.session.options.updText ?? "") || menuText[menu] || ""}`
  ctx.session.options.updText = null
  switch (menu) {
    case "": {
      // The main menu is reachable from a plain message too, where
      // editMessageText can fail with "message is not modified" — the update
      // is best-effort, so API errors are swallowed
      return ctx.api
        .editMessageText(chat, msgId, newText, {
          reply_markup: renderMainMenu(user, preferences),
        })
        .catch(ignoreError)
    }
    case "themes": {
      return ctx.api.editMessageText(chat, msgId, newText, {
        reply_markup: renderThemesMenu(),
      })
    }
    case "group": {
      return ctx.api.editMessageText(chat, msgId, newText, {
        reply_markup: renderGroupMenu(user),
      })
    }
    case "notifications": {
      return ctx.api.editMessageText(chat, msgId, newText, {
        reply_markup: renderNotificationsMenu(preferences),
      })
    }
    case "notifications_daystart": {
      return ctx.api.editMessageText(chat, msgId, newText, {
        reply_markup: renderDaystartMenu(),
      })
    }
    case "proxyaccess": {
      return ctx.api.editMessageText(chat, msgId, newText, {
        reply_markup: renderProxyAccessMenu(user),
      })
    }
    default: {
      return ctx.answerCallbackQuery(
        "Прозошла ошибка: Переход в несуществующее меню",
      )
    }
  }
}

export async function openSettings(ctx: Context, menu?: string) {
  if (ctx.session.options.message)
    void ctx.api
      .deleteMessage(ctx.chat!.id, ctx.session.options.message)
      .catch(ignoreError)
  ctx.session.options = {
    message: 0,
    menu: menu ?? "",
    updText: null,
    notificationsRescheduleTimeout: null,
  }
  return updateOptionsMsg(ctx)
}

export const optionsCommands = new CommandGroup<Context>()

export async function closeOptions(ctx: Context) {
  const target =
    ctx.session.options.message || ctx.callbackQuery?.message?.message_id
  try {
    if (target && ctx.chat) await ctx.api.deleteMessage(ctx.chat.id, target)
  } catch {
    await ctx.reply(
      `Произошла ошибка при попытке удалить сообщение. Сообщения отправленные ранее чем 48 часов назад не могут быть удалены ботом.`,
    )
  }
  ctx.session.options.message = 0
}

// Init options features
export async function initOptions(bot: Bot<Context>) {
  const commands = optionsCommands

  commands
    .command("options", "Настройки")
    .addToScope({ type: "all_private_chats" }, async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      await ctx.deleteMessage()
      return openSettings(ctx)
    })
    .addToScope({ type: "all_chat_administrators" }, async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      return openSettings(ctx, "groupchat")
    })
    .addToScope({ type: "all_group_chats" }, async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      if (ctx.from.id !== env.SCHED_BOT_ADMIN_TGID) return next()
      return openSettings(ctx, "groupchat")
    })

  // await initGroupchatOptions(bot);

  registerPreferenceCallbacks(bot)
  registerNotificationCallbacks(bot)
  registerProxyAccessCallbacks(bot)

  bot.callbackQuery("options_menu", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    ctx.session.options.menu = ""
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_close", async (ctx) => {
    return closeOptions(ctx)
  })

  commands.command("themes", "Посмотреть примеры тем", async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    await ctx.deleteMessage()
    const images = []
    for (const key of Object.keys(stylemaps)) {
      const res = await api.schedule.example
        .get({
          query: {
            stylemap: key,
          },
        })
        .then((res) => res?.data)
      if (!res) {
        log.warn(`Failed to get example for stylemap ${key}`, {
          user: ctx.from.id,
        })
        continue
      }
      const image = res.image
      if (!image.tgId) {
        const uploadCaption = `requested by ${ctx.from.id} for #0\n${image.timetableHash}/${image.stylemap}`
        const uploaded = await uploadScheduleImage({
          api: ctx.api,
          image: {
            ...image,
            data: Buffer.from(image.data, "base64"),
          },
          caption: uploadCaption,
          userId: ctx.from.id,
        })
        image.tgId = uploaded.fileId
      }
      images.push(image)
    }

    if (!images.length) return ctx.reply("Не удалось получить примеры тем")

    const caption = `\
Примеры тем:
${Object.values(stylemaps)
  .map((i) => i.description)
  .join("\n")}\
`
    return ctx.replyWithMediaGroup(
      images.map((img, index) => ({
        type: "photo",
        media: img.tgId!,
        caption: index === 0 ? caption : undefined,
      })),
    )
  })

  commands.command(
    "nerdmode",
    "Включить/выключить режим для гиков",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      await ctx.deleteMessage()
      ctx.session.nerdMode = !ctx.session.nerdMode
      return ctx
        .reply(
          `Режим для гиков ${ctx.session.nerdMode ? "включён" : "выключен"}`,
        )
        .then((msg) => {
          setTimeout(() => {
            void ctx.api
              .deleteMessage(ctx.chat.id, msg.message_id)
              .catch(ignoreError)
          }, 5000)
        })
    },
  )

  bot.use(commands)
  return commands
}
