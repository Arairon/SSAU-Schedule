import { InlineKeyboard } from "grammy"
import type { Context } from "../types"

/** Send an inline selector for multiple matched groups or teachers. */
export async function sendSelector(
  ctx: Context,
  items: { id: number; name: string }[],
  mode: "group" | "teacher",
) {
  const keyboard = new InlineKeyboard()
  const callback = `schedule_button_view_${mode[0]}`
  for (let i = 0; i < items.length; i++) {
    if (i % 3 === 0 && i !== 0) keyboard.row()
    const item = items[i]
    keyboard.text(item.name, `${callback}${item.id}/0`)
  }
  const replyText = `Найдены следующие ${mode === "group" ? "группы" : "преподаватели"}:`
  return ctx.reply(replyText, { reply_markup: keyboard })
}
