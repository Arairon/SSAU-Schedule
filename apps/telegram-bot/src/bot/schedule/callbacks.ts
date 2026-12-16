import type { Context } from "../types"
import { ignoreError } from "../misc"

/**
 * Answer a callback query if the update is one, otherwise send a chat reply
 * that self-destructs after 5 seconds.
 */
export function answerCallbackQueryOrReply(ctx: Context, text: string) {
  if (ctx.callbackQuery) {
    return ctx.answerCallbackQuery(text)
  }

  if (!ctx.chat) return
  return ctx.reply(text).then((m) => {
    setTimeout(() => {
      void ctx.api.deleteMessage(ctx.chat!.id, m.message_id).catch(ignoreError)
    }, 5000)
  })
}

/** Answer the callback query only if the update actually is one. */
export function answerCallbackQueryIfPresent(ctx: Context, text?: string) {
  if (!ctx.callbackQuery) return
  return text ? ctx.answerCallbackQuery(text) : ctx.answerCallbackQuery()
}
