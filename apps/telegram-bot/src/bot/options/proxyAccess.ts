import type { Bot } from "grammy"
import { api } from "@/bot/serverClient"
import { getUser } from "../misc"
import type { Context } from "../types"
import { updateOptionsMsg } from "./index"

/**
 * Anonymous-access callbacks: allow the user's LK session to serve
 * schedule requests from users who are not logged in.
 */
export function registerProxyAccessCallbacks(bot: Bot<Context>) {
  bot.callbackQuery("options_proxyaccess", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    ctx.session.options.menu = "proxyaccess"
    if (!user.allowsAccountProxyUse) {
      ctx.session.options.updText = `\
Разрешить использовать ваш аккаунт для анонимных запросов?

Это позволит другим пользователям, которые не вошли в ЛК, получать расписание из API личного кабинета через ваш аккаунт.
Ваши данные не будут видны други пользователям, а на вашем аккаунте не будет выполняться никаких действий, кроме получения расписания.`
    } else {
      ctx.session.options.updText = `\
Вы уверены что хотите запретить использовать ваш аккаунт для анонимных запросов?

Если в боте не останется пользователей, разрешивших использовать свои аккаунты для анонимных запросов,
анонимный доступ перестанет быть доступным для всех.
`
    }
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_proxyaccess_enable", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    if (user.allowsAccountProxyUse) {
      ctx.session.options.updText = `Ваш аккаунт уже разрешён для анонимных запросов`
      ctx.session.options.menu = ""
      return updateOptionsMsg(ctx)
    }
    await api.user.id({ id: user.id }).patch({
      allowsAccountProxyUse: true,
    })
    ctx.session.options.updText = `Ваш аккаунт теперь разрешён для анонимных запросов`
    ctx.session.options.menu = ""
    return updateOptionsMsg(ctx)
  })

  bot.callbackQuery("options_proxyaccess_disable", async (ctx) => {
    if (!ctx.session.options.message)
      ctx.session.options.message = ctx.callbackQuery.message?.message_id ?? 0
    const user = await getUser(ctx, { required: true })
    if (!user) return
    if (!user.allowsAccountProxyUse) {
      ctx.session.options.updText = `Ваш аккаунт уже недоступен для анонимных запросов`
      ctx.session.options.menu = ""
      return updateOptionsMsg(ctx)
    }
    await api.user.id({ id: user.id }).patch({
      allowsAccountProxyUse: false,
    })
    ctx.session.options.updText = `Ваш аккаунт теперь недоступен для анонимных запросов`
    ctx.session.options.menu = ""
    return updateOptionsMsg(ctx)
  })
}
