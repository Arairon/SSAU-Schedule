import { InlineKeyboard, type Bot } from "grammy"
import { type Context } from "./types"
import { CommandGroup } from "@grammyjs/commands"
import { env } from "@/bot/env"
import { getPersonShortname } from "@ssau-schedule/shared/utils"
import log from "@/bot/logger"
import { getDefaultSession } from "."
import { api } from "@/bot/serverClient"
import { getUser, ignoreError } from "./misc"
import { state } from "../db"

async function reset(_ctx: Context, userId: number) {
  const user = await api.user
    .tgid({ id: userId })
    .get()
    .then((res) => res.data)
  if (user) await api.user.id({ id: user.id }).delete()
}

async function start(ctx: Context, userId: number | bigint) {
  const user = await getUser(ctx, { required: false })
  if (!user) await api.user.new.post({ tgId: userId as unknown as bigint })
  Object.assign(ctx.session, getDefaultSession())
  await ctx.reply(
    `\
Добро пожаловать!
Вы можете получить расписание по неделям, просто написав <b>номер группы</b> или <b>фамилию преподавателя</b> в чат.
По кнопке ниже вы можете пройти быструю настройку, войти в личный кабинет и закрепить за собой группу.
Вход в личный кабинет так же позволит получать информацию об ИОТах.

Краткий список команд:
/schedule - получить расписание на текущую неделю
/ics - получить ссылку на ICS календарь (очень рекомендую)
/options - настройки
/help - информация о боте
/bug [текст] - отправить сообщение об ошибке или предложении по улучшению бота

Если вы столкнулись с какой либо ошибкой или у вас есть предложение по улучшению бота - пожалуйста не стесняйтесь написать администратору бота или в чат новостного канала.

Бот вдохновлён @l9_stud_bot
Новостной канал: https://t.me/arai_ssau_bot_news
Исходный код: https://github.com/arairon/ssau-schedule
${env.SCHED_BOT_ADMIN_CONTACT !== "@arairon" ? `Администратор бота: ${env.SCHED_BOT_ADMIN_CONTACT}\n` : ""}\
Автор бота: @arairon
`,
    {
      reply_markup: new InlineKeyboard().text("Начать", "start_onboarding"),
      link_preview_options: { is_disabled: true },
      parse_mode: "HTML",
    },
  )
}

export const accountCommands = new CommandGroup<Context>()

/**
 * Flow "webapp -> bot": the webapp mints a code (POST /api/v0/tg-login/start),
 * the user sends it to the bot as /start <code>, the bot binds the code to the
 * sender's tgId and the webapp's poll request resolves.
 */
function extractStartPayload(ctx: Context): string | null {
  const text = ctx.message?.text ?? ""
  return /^\/start(?:@\S+)?\s+(\S+)\s*$/.exec(text)?.[1] ?? null
}

async function claimWebappLoginCode(ctx: Context, userId: number, code: string) {
  const res = await api.tgLogin.claim
    .post({ code, tgId: userId as unknown as bigint })
    .catch((e: unknown) => {
      log.error(
        `Failed to claim a webapp login code: ${JSON.stringify(e)}`,
        { user: userId },
      )
      return null
    })

  if (!res) {
    return ctx.reply(
      `Не удалось связаться с сервером, попробуйте позже или свяжитесь с администратором бота`,
    )
  }
  if (res.status === 200) {
    return ctx.reply(
      `✅ Код подтверждён!\nЕсли ничего не произошло - сгенерируйте новый код на сайте или используйте /app.`,
      { link_preview_options: { is_disabled: true } },
    )
  }
  return ctx.reply(
    `Этот код недействителен, устарел или уже был использован.\nСгенерируйте новый на сайте и попробуйте снова.`,
  )
}

export async function initAccount(bot: Bot<Context>) {
  const commands = accountCommands

  commands.command("start", "Начало/Сброс работы с ботом", async (ctx, next) => {
    if (ctx.chat.type !== "private") return next()
    const userId = ctx.from?.id
    if (!userId) {
      return ctx.reply(`У вас нет ID пользователя. <i>Что вы такое..?</i>`, {
        parse_mode: "HTML",
      })
    }
    const payload = extractStartPayload(ctx)
    if (payload) {
      if (!state.flags.webappEnabled) {
        return ctx.reply("Веб приложение сейчас отключено.")
      }
      return claimWebappLoginCode(ctx, userId, payload)
    }
    return start(ctx, userId)
  })

  bot.callbackQuery("start_onboarding", async (ctx) => {
    log.info(`Starting onboarding conversation`, { user: ctx.from?.id })
    await ctx.answerCallbackQuery().catch(ignoreError)
    return ctx.conversation.enter("ONBOARDING")
  })

  bot.callbackQuery("start_reset_cancel", async (ctx) => {
    log.debug("start_reset_cancel", { user: ctx.from.id })
    if (ctx.callbackQuery.message?.message_id)
      void ctx.api
        .deleteMessage(ctx.from.id, ctx.callbackQuery.message?.message_id)
        .catch(ignoreError)
    await ctx.answerCallbackQuery()
  })

  bot.callbackQuery("start_reset_confirm", async (ctx) => {
    log.debug("start_reset_confirm", { user: ctx.from.id })
    if (ctx.callbackQuery.message?.message_id)
      void ctx.api
        .deleteMessage(ctx.from.id, ctx.callbackQuery.message?.message_id)
        .catch(ignoreError)
    await ctx.answerCallbackQuery()
    return reset(ctx, ctx.from.id).then(() => start(ctx, ctx.from.id))
  })

  commands.command("login", "Вход в личный кабинет", async (ctx, next) => {
    if (!ctx.from) return next()
    if (ctx.chat.type !== "private") return next()
    const user = await getUser(ctx)
    if (user === false) return // getUser уже отправил сообщение об ошибке
    if (user) {
      if (user.username && user.password) {
        await ctx.reply(`
Вы уже вошли как '${getPersonShortname(user.fullname ?? "ВременноНеизвестный Пользователь")} (${user.username})'.\
${user.authCookie ? "" : "\nУ вас слетела сессия. Пробуем войти в лк повторно..."}
Если вы хотите выйти - используйте /logout
      `)
        if (!user.authCookie) {
          void api.user
            .id({ id: user.id })
            .lk.updateInfo.post(null, { query: { overrideGroup: false } })
            .then((res) => {
              if (res.status === 200) {
                void ctx.reply("Сессия успешно обновлена").catch(ignoreError)
              } else {
                void ctx.reply(`\
При обновлении сессии произошла ошибка. Попробуйте выйти и войти через /logout и /login.
Если ошибка продолжает повторяться - свяжитесь с ${env.SCHED_BOT_ADMIN_CONTACT}
`).catch(ignoreError)
              }
            })
            .catch(ignoreError)
        }
        return
      }
      if (user.authCookie && user.sessionExpiresAt > new Date()) {
        await ctx.reply(`
Ваша сессия как '${getPersonShortname(user.fullname ?? "ВременноНеизвестный Пользователь")}' всё ещё активна.
Если вы хотите её прервать, используйте /logout
      `)
        return
      }
    }
    return ctx.conversation.enter("LK_LOGIN")
  })

  commands.command("logout", "Выход из личного кабинета", async (ctx, next) => {
    if (ctx.chat.type !== "private") return next()
    if (!ctx.from) {
      return ctx.reply(`У вас нет ID пользователя. <i>Что вы такое..?</i>`, {
        parse_mode: "HTML",
      })
    }
    const user = await getUser(ctx, { required: true })
    if (!user) return
    const hadCredentials = user.username && user.password
    await api.user.id({ id: user.id }).lk.clearCredentials.post()
    return ctx.reply(
      `
Сессия завершена. ${hadCredentials ? "Данные для входа удалены." : ""}
Внимание: Если вы собираетесь в будующем входить в <b>другой</b> аккаунт ссау, то вам следует сбросить данные о себе через /start
Если же вы собираетесь продолжать использовать текущий аккаунт - сбрасывать ничего не нужно.
      `,
      { parse_mode: "HTML" },
    )
  })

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
    if (!cal) {
      return ctx.reply(
        `Произошла ошибка при попытке создать календарь.\nПожалуйста попробуйте позже или свяжитесь с администратором бота`,
      )
    }
    return ctx.reply(
      `\
Ваша ссылка:
https://${env.SCHED_SERVER_DOMAIN}/api/v0/ics/${cal.uuid}

‼️<b>Файл по этой ссылке не для скачивания</b>
Содержимое файла будет обновляться вместе с расписанием и вашими настройками.
Эту ссылку можно добавить в любой календарь, поддерживающий ics.
На <b>айфоне</b> календарь поддерживает ics по умолчанию.
На <b>андройде</b> можно использовать <a href="icsx5.bitfire.at">ICSx5</a> \
(<a href="https://play.google.com/store/apps/details?id=at.bitfire.icsdroid">GPlay $</a>, \
<a href="https://github.com/bitfireAT/icsx5/">GitHub</a>, \
<a href="https://f-droid.org/packages/at.bitfire.icsdroid/">F-Droid</a>) или добавить ссылку в гугл календарь из браузера
 `,
      { link_preview_options: { is_disabled: true }, parse_mode: "HTML" },
    )
  })

  commands.command("help", "Информация о боте", async (ctx, next) => {
    if (ctx.chat.type !== "private") return next()
    const user = await getUser(ctx)
    const isGroupSet = user && user.groupId

    return ctx.reply(
      `\
❓ Что делает этот бот?
Здесь можно получить расписание групп или преподавателей, а так же получать уведомления о парах и ссылки на онлайн занятия.

Просто получить интересующее расписание можно написав номер группы или фамилию преподавателя в чат.
Долго листать до искомой недели? Просто отправьте номер недели в чат и бот пролистает всё за вас.

${!isGroupSet
        ? `Почти все следующие пункты применимы только если вы настроили группу в /options, настоятельно рекомендую это сделать :]`
        : "Все настройки можно изменить через /options"
      }

Список команд:
/login - Вход в ЛК, позволяет получать информацию о ИОТах 
/logout - выход из ЛК
/options - Настройки бота (группа, уведомления, темы и т.п.)
/schedule - Получить расписание на текущую неделю
/ics - Получить ссылку на ICS календарь (очень рекомендую)
/help - Информация о боте
/bug [текст] - Отправить сообщение об ошибке или предложении по улучшению бота
/today - Получить расписание на сегодня. Очень удобно для получения ссылок на онлайн занятия
<b>"дд.мм"</b> - Получить расписание на конкретный день (например "01.09")
<b>"1"</b> - Получить расписание на конкретную неделю (1 - 52)
<b>"6101-090301D"</b> - Получить расписание группы по её номеру (можно частично, например "6101-09" или "610")
<b>"Иванов Иван"</b> - Получить расписание преподавателя по его ФИО (можно частично, например "Иванов" или "Ива")

Исходный код: https://github.com/Arairon/SSAU-Schedule
${env.SCHED_BOT_ADMIN_CONTACT !== "@arairon" ? `Администратор бота: ${env.SCHED_BOT_ADMIN_CONTACT}\n` : ""}\
Автор бота: @arairon
`,
      { link_preview_options: { is_disabled: true }, parse_mode: "HTML" },
    )
  })

  commands.command("app", "Переход в веб приложение", async (ctx) => {
    void ctx.deleteMessage().catch(ignoreError)
    const previewRequested = ctx.message?.text.includes("idontcare") ?? false
    // webappPreviewEnabled opens only the '/app idontcare' preview;
    // the '/start [code]' login flow stays gated on webappEnabled alone.
    const allowed =
      state.flags.webappEnabled ||
      (state.flags.webappPreviewEnabled && previewRequested)
    if (!allowed) {
      return ctx.reply("Веб приложение сейчас отключено.")
    }
    if (env.NODE_ENV !== "development" && !previewRequested) {
      return ctx.reply(
        "Веб приложение всё ещё в разработке. Очень надеюсь что скоро смогу его выпустить, но на данный момент оно слишком сырое. Простите :D",
      )
    }
    // Flow "bot -> webapp": mint a pre-authorized code so the user can open
    // the webapp in a regular browser without a Mini App session.
    let browserLoginBlock = ""
    const userId = ctx.from?.id
    if (userId) {
      const res = await api.tgLogin.create
        .post({ tgId: userId as unknown as bigint })
        .catch((e: unknown) => {
          log.error(
            `Failed to create a webapp login code: ${JSON.stringify(e)}`,
            { user: userId },
          )
          return null
        })
      if (res?.status === 200 && res.data) {
        const loginUrl = `https://${env.SCHED_APP_DOMAIN}/login?code=${res.data.code}`
        const minutes = Math.max(1, Math.floor(res.data.expiresIn / 60))
        browserLoginBlock = `\n\nОткрыть в браузере (код действителен ~${minutes} мин.):\n${loginUrl}`
      }
    }
    return ctx.reply(
      `Переход в веб приложение\n(Веб приложение специально не добавлено как отдельная кнопка в боте, т.к. приоритет всё же на команды)${browserLoginBlock}`,
      {
        reply_markup: new InlineKeyboard().webApp(
          "Открыть",
          `https://${env.SCHED_APP_DOMAIN}/tg-wait`,
        ),
        link_preview_options: { is_disabled: true },
      },
    )
  })

  bot.use(commands)
}
