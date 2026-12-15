import { CommandGroup } from "@grammyjs/commands"
import type { Context } from "./types"
import { InlineKeyboard, type Bot } from "grammy"
import { env } from "@/bot/env"
import log from "@/bot/logger"

export const feedbackCommands = new CommandGroup<Context>()

/** How long the user has to cancel their bug report before it is sent to the admin */
const BUG_REPORT_DELAY_MS = 60_000

type PendingBugReport = { timer: NodeJS.Timeout; ctx: Context }

/** Pending bug report timers by user id */
const pendingBugReports = new Map<
  number,
  PendingBugReport
>()

/** Cancels and removes the user's pending bug report, if any */
function takePendingBugReport(userId: number) {
  const pending = pendingBugReports.get(userId)
  if (!pending) return null
  clearTimeout(pending.timer)
  pendingBugReports.delete(userId)
  return pending
}

function describeUser(user: NonNullable<Context["from"]>) {
  return `@${user.username} (${user.first_name}${user.last_name ? ` ${user.last_name}` : ""}) #${user.id}`
}

async function sendBugReportToAdmin(ctx: Context, askedToBeNotified: boolean = false) {
  const user = ctx.from
  const msg = ctx.msg
  if (!user || !msg) return

  const adminChatId = `${env.SCHED_BOT_ADMIN_TGID}`

  log.info(`Bug report from ${describeUser(user)}`, {
    user: user.id,
    tag: "BUG",
  })

  try {
    await ctx.api.sendMessage(
      adminChatId,
      `\
Bug report!
User: ${describeUser(user)}
Time: ${new Date(msg.date * 1000).toISOString()}
${askedToBeNotified ? "Asked to be notified!" : ""}
      `,
    )
  } catch (e) {
    log.error("Failed to send bug report info to admin", {
      user: user.id,
      tag: "BUG",
      object: { error: e },
    })
    return
  }

  try {
    await ctx.api.forwardMessage(adminChatId, msg.chat.id, msg.message_id)
  } catch (e) {
    log.warn("Failed to forward bug report message, recreating it instead", {
      user: user.id,
      tag: "BUG",
      object: { error: e },
    })

    // NOTE: `text` is undefined for captioned media messages, hence the fallback
    const text = msg.text ?? msg.caption
    const entities = msg.entities ?? msg.caption_entities
    const body = text?.trim() ?? ""
    try {
      await ctx.api.sendMessage(
        adminChatId,
        body.length > 0 ? body : "<no text>",
        entities ? { entities } : undefined,
      )
    } catch (e2) {
      log.error("Failed to recreate bug report message for admin", {
        user: user.id,
        tag: "BUG",
        object: { error: e2 },
      })
    }
  }
}

export async function initFeedback(bot: Bot<Context>) {
  const commands = feedbackCommands

  commands.command("bug", "Сообщить об ошибке", async (ctx, next) => {
    const user = ctx.from
    if (!user) return next()

    // A new /bug replaces any pending report from the same user
    takePendingBugReport(user.id)

    pendingBugReports.set(user.id, {
      ctx,
      timer: setTimeout(() => {
        pendingBugReports.delete(user.id)
        void sendBugReportToAdmin(ctx)
      }, BUG_REPORT_DELAY_MS)
    })

    return ctx.reply(
      `\
Сообщение будет отправлено через минуту.
Спасибо за помощь в улучшении бота.
Хотите ли вы получить уведомление, когда эта ошибка будет исправлена?
      `,
      {
        reply_markup: new InlineKeyboard()
          .text("Отмена", "bugReportCancel")
          .text("Нет, не нужно", "bugReportDontNotify")
          .text("Да, уведомить меня", "bugReportNotify")
          .row(),
      },
    )
  })

  bot.callbackQuery("bugReportCancel", async (ctx, next) => {
    const msg = ctx.callbackQuery.message
    if (!msg) return next()

    takePendingBugReport(ctx.from.id)

    log.info(`User has CANCELLED the bug report`, {
      user: ctx.from.id,
      tag: "BUG",
    })

    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      `\
Не вопрос, но если столкнётесь с какими-либо ошибками в будущем - пожалуйста пропишите /bug [сообщение] что бы я знал где искать ошибки :D\
`,
    )

    return ctx.answerCallbackQuery()
  })

  bot.callbackQuery("bugReportDontNotify", async (ctx, next) => {
    const msg = ctx.callbackQuery.message
    if (!msg) return next()

    // Anything but cancel sends the report right away
    const pending = takePendingBugReport(ctx.from.id)
    if (pending) void sendBugReportToAdmin(pending.ctx)

    log.info(`User has asked to NOT be notified`, {
      user: ctx.from.id,
      tag: "BUG",
    })

    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      `\
Сообщение отправлено!
Спасибо за помощь в улучшении бота.
`,
    )

    return ctx.answerCallbackQuery()
  })

  bot.callbackQuery("bugReportNotify", async (ctx, next) => {
    const msg = ctx.callbackQuery.message
    if (!msg) return next()

    // Anything but cancel sends the report right away
    const pending = takePendingBugReport(ctx.from.id)
    if (pending) void sendBugReportToAdmin(pending.ctx, true)

    log.info(`User has asked to be notified`, {
      user: ctx.from.id,
      tag: "BUG",
    })

    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      `\
Сообщение отправлено!
Спасибо за помощь в улучшении бота.
Постараюсь уведомить вас, когда эта ошибка будет исправлена. (Надеюсь не забуду...)
`,
    )

    return ctx.answerCallbackQuery()
  })

  bot.use(commands)
  return commands
}
