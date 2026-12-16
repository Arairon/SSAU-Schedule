import { InlineKeyboard, type Bot, type Context as GrammyContext } from "grammy"
import { type Conversation, createConversation } from "@grammyjs/conversations"

import type { Context } from "../types"
import log from "@/bot/logger"
import { getUserPreferences } from "@ssau-schedule/shared/utils"
import { stylemaps } from "@ssau-schedule/shared/themes/index"
import { changeUserGroupById } from "./groupChange"
import { api } from "@/bot/serverClient"
import { ignoreError } from "../misc"
import { wait } from "./utils"
import { loginConversation } from "./login"

const ONBOARD_PREFIX = "onboard_"
const ONBOARD_CANCEL = "onboard_cancel"
const ONBOARD_MODE_AUTHED = "onboard_mode_authed"
const ONBOARD_MODE_UNAUTHED = "onboard_mode_unauthed"

const ONBOARD_GROUP_KEEP_LK = "onboard_group_keep_lk"
const ONBOARD_GROUP_CHANGE = "onboard_group_change"
const ONBOARD_GROUP_SELECT_PREFIX = "onboard_group_select_"

const ONBOARD_THEME_PREFIX = "onboard_theme_"

const ONBOARD_SUBGROUP_BOTH = "onboard_subgroup_0"
const ONBOARD_SUBGROUP_1 = "onboard_subgroup_1"
const ONBOARD_SUBGROUP_2 = "onboard_subgroup_2"

const ONBOARD_NOTIFY_ENABLE = "onboard_notify_enable"
const ONBOARD_NOTIFY_DISABLE = "onboard_notify_disable"

// const ONBOARD_PROXY_ALLOW = "onboard_proxy_allow"
// const ONBOARD_PROXY_DENY = "onboard_proxy_deny"

const notificationDefaults = {
  notifyBeforeLessons: 30 * 60,
  notifyAboutNextLesson: true,
  notifyAboutNextDay: true,
  notifyAboutNextWeek: true,
}

async function cancelOnboarding(
  ctx: GrammyContext,
  chatId: number,
  msgId: number,
) {
  await ctx.api
    .editMessageText(
      chatId,
      msgId,
      "Начало работы отменено. Вы можете начать заново в любой момент через /start",
    )
    .catch(ignoreError)
}

async function askMode(
  conversation: Conversation,
  ctx: GrammyContext,
  msg: { chat: { id: number }; message_id: number },
): Promise<"authed" | "unauthed" | null> {
  // const proxyUserExists = await conversation.external(() =>
  //   api.misc.findProxiableUser.get().then((res) => res.data),
  // )

  const keyboard = new InlineKeyboard()
    .text("С входом в ЛК", ONBOARD_MODE_AUTHED)
    .row()
  // if (proxyUserExists) {
  keyboard.text("Без входа", ONBOARD_MODE_UNAUTHED).row()
  // }

  keyboard.text("Отмена", ONBOARD_CANCEL)

  await ctx.api.editMessageText(
    msg.chat.id,
    msg.message_id,
    `\
Выберите режим:
• С входом в ЛК (с поддержкой ИОТов)
• Без входа (анонимно)

Для отмены: /cancel`,
    {
      reply_markup: keyboard,
    },
  )
  // ${proxyUserExists
  //       ? "• Без входа (анонимно)"
  //       : "\nАнонимный вход недоступен (нет пользователей, разрешивших использовать их аккаунт для прокси-запросов)"
  //     }

  while (true) {
    const update = await wait({
      conversation,
      catchText: true,
      catchCallback: true,
    })
    if (update?.text === "/cancel") return null
    if (!update?.data) continue
    const data = update.data

    if (!data.startsWith(ONBOARD_PREFIX)) {
      await update.ctx
        .answerCallbackQuery("Действие недоступно во время стартового диалога")
        .catch(ignoreError)
      continue
    }

    await update.ctx.answerCallbackQuery().catch(ignoreError)

    if (data === ONBOARD_CANCEL) return null
    if (data === ONBOARD_MODE_AUTHED) return "authed"
    if (data === ONBOARD_MODE_UNAUTHED) return "unauthed"
  }
}

async function askAuthedGroupMode(
  conversation: Conversation,
  ctx: GrammyContext,
  msg: { chat: { id: number }; message_id: number },
  lkGroupName: string,
): Promise<"keep" | "choose" | null> {
  await ctx.api.editMessageText(
    msg.chat.id,
    msg.message_id,
    `Группа из ЛК: ${lkGroupName}\n\nОставить эту группу или выбрать другую?`,
    {
      reply_markup: new InlineKeyboard()
        .text("Оставить группу из ЛК", ONBOARD_GROUP_KEEP_LK)
        .row()
        .text("Выбрать другую", ONBOARD_GROUP_CHANGE)
        .row()
        .text("Отмена", ONBOARD_CANCEL),
    },
  )

  while (true) {
    const update = await wait({
      conversation,
      catchText: true,
      catchCallback: true,
    })
    if (!update) continue
    if (update.text === "/cancel") return null

    const data = update.data
    if (!data) continue

    if (!data.startsWith(ONBOARD_PREFIX)) {
      await update.ctx
        .answerCallbackQuery("Действие недоступно во время стартового диалога")
        .catch(ignoreError)
      continue
    }
    await update.ctx.answerCallbackQuery().catch(ignoreError)

    if (data === ONBOARD_CANCEL) return null
    if (data === ONBOARD_GROUP_KEEP_LK) return "keep"
    if (data === ONBOARD_GROUP_CHANGE) return "choose"
  }
}

function getGroupsKeyboard(groups: { id: number; name: string }[]) {
  const keyboard = new InlineKeyboard()
  groups.slice(0, 9).forEach((group, index) => {
    keyboard.text(group.name, `${ONBOARD_GROUP_SELECT_PREFIX}${group.id}`)
    if ((index + 1) % 3 === 0) keyboard.row()
  })
  if (groups.length % 3 !== 0) keyboard.row()
  keyboard.text("Отмена", ONBOARD_CANCEL)
  return keyboard
}

async function chooseGroupManually(
  conversation: Conversation,
  ctx: GrammyContext,
  msg: { chat: { id: number }; message_id: number },
  userId: number,
) {
  let selectableGroups: { id: number; name: string }[] = []

  await ctx.api.editMessageText(
    msg.chat.id,
    msg.message_id,
    "Выбор группы\n\nВведите полное или частичное название группы (например: 6101-090301D).\nДля отмены: /cancel",
    {
      reply_markup: new InlineKeyboard().text("Отмена", ONBOARD_CANCEL),
    },
  )

  while (true) {
    const update = await wait({
      conversation,
      catchText: true,
      catchCallback: true,
    })
    if (!update) continue
    const { text, data } = update

    if (text === "/cancel" || data === ONBOARD_CANCEL) {
      await update.ctx.answerCallbackQuery().catch(ignoreError)
      return null
    }

    if (data && !data.startsWith(ONBOARD_PREFIX)) {
      await update.ctx
        .answerCallbackQuery("Действие недоступно во время стартового диалога")
        .catch(ignoreError)
      continue
    }

    if (data?.startsWith(ONBOARD_GROUP_SELECT_PREFIX)) {
      await update.ctx.answerCallbackQuery().catch(ignoreError)
      const groupId = Number(data.slice(ONBOARD_GROUP_SELECT_PREFIX.length))
      if (Number.isNaN(groupId) || groupId <= 0) continue

      const selected = selectableGroups.find((group) => group.id === groupId)
      if (!selected) continue

      const updated = await conversation.external(() =>
        changeUserGroupById(userId, selected.id),
      )
      return updated.group
    }

    if (!text) continue

    if (update.ctx.chat && update.ctx.message) {
      await update.ctx.api
        .deleteMessage(update.ctx.chat.id, update.ctx.message.message_id)
        .catch(() => {
          /* ignore */
        })
    }

    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      `Ищем группу по запросу '${text}'...`,
      {
        reply_markup: new InlineKeyboard().text("Отмена", ONBOARD_CANCEL),
      },
    )

    const groups = await conversation.external(() =>
      api.ssau.findGroupOrOptions
        .get({ query: { name: text } })
        .then((res) => res.data),
    )

    if (!groups || (Array.isArray(groups) && groups.length === 0)) {
      selectableGroups = []
      await ctx.api.editMessageText(
        msg.chat.id,
        msg.message_id,
        "Группа не найдена. Попробуйте другой запрос.",
        {
          reply_markup: new InlineKeyboard().text("Отмена", ONBOARD_CANCEL),
        },
      )
      continue
    }

    if (groups.length === 1) {
      const updated = await conversation.external(() =>
        changeUserGroupById(userId, groups[0].id),
      )
      return updated.group
    }

    selectableGroups = groups.slice(0, 9).map((group) => ({
      id: group.id,
      name: group.name,
    }))

    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      "Найдено несколько групп. Выберите нужную кнопкой ниже или уточните запрос.",
      {
        reply_markup: getGroupsKeyboard(selectableGroups),
      },
    )
  }
}

function getThemesKeyboard() {
  const keyboard = new InlineKeyboard()
  Object.values(stylemaps).forEach((theme) => {
    keyboard
      .text(theme.description, `${ONBOARD_THEME_PREFIX}${theme.name}`)
      .row()
  })
  keyboard.text("Отмена", ONBOARD_CANCEL)
  return keyboard
}

async function askTheme(
  conversation: Conversation,
  ctx: GrammyContext,
  msg: { chat: { id: number }; message_id: number },
): Promise<string | null> {
  await ctx.api.editMessageText(
    msg.chat.id,
    msg.message_id,
    "Быстрые настройки\n\n2/3: Выберите тему\nПосмотреть примеры: /themes",
    { reply_markup: getThemesKeyboard() },
  )

  while (true) {
    const update = await wait({
      conversation,
      catchText: true,
      catchCallback: true,
    })
    if (!update) continue
    if (update.text === "/cancel") return null

    const data = update.data
    if (!data) continue
    if (!data.startsWith(ONBOARD_PREFIX)) {
      await update.ctx
        .answerCallbackQuery("Действие недоступно во время стартового диалога")
        .catch(ignoreError)
      continue
    }
    await update.ctx.answerCallbackQuery().catch(ignoreError)

    if (data === ONBOARD_CANCEL) return null
    if (!data.startsWith(ONBOARD_THEME_PREFIX)) continue

    const themeName = data.slice(ONBOARD_THEME_PREFIX.length)
    if (!stylemaps[themeName]) continue
    return themeName
  }
}

async function askSubgroup(
  conversation: Conversation,
  ctx: GrammyContext,
  msg: { chat: { id: number }; message_id: number },
): Promise<number | null> {
  await ctx.api.editMessageText(
    msg.chat.id,
    msg.message_id,
    "Быстрые настройки\n\n1/3: Выберите подгруппу",
    {
      reply_markup: new InlineKeyboard()
        .text("Обе", ONBOARD_SUBGROUP_BOTH)
        .text("Первая", ONBOARD_SUBGROUP_1)
        .text("Вторая", ONBOARD_SUBGROUP_2)
        .row()
        .text("Отмена", ONBOARD_CANCEL),
    },
  )

  while (true) {
    const update = await wait({
      conversation,
      catchText: true,
      catchCallback: true,
    })
    if (!update) continue
    if (update.text === "/cancel") return null

    const data = update.data
    if (!data) continue
    if (!data.startsWith(ONBOARD_PREFIX)) {
      await update.ctx
        .answerCallbackQuery("Действие недоступно во время стартового диалога")
        .catch(ignoreError)
      continue
    }
    await update.ctx.answerCallbackQuery().catch(ignoreError)

    if (data === ONBOARD_CANCEL) return null
    if (data === ONBOARD_SUBGROUP_BOTH) return 0
    if (data === ONBOARD_SUBGROUP_1) return 1
    if (data === ONBOARD_SUBGROUP_2) return 2
  }
}

async function askNotifications(
  conversation: Conversation,
  ctx: GrammyContext,
  msg: { chat: { id: number }; message_id: number },
): Promise<boolean | null> {
  await ctx.api.editMessageText(
    msg.chat.id,
    msg.message_id,
    `\
Быстрые настройки

3/3: Включить уведомления?

Если включить, будут применены следующие настройки:
• Перед началом занятий: 30 мин
• О следующей паре: вкл
• О следующем дне: вкл
• О следующей неделе: вкл

Позже это можно изменить через /options`,
    {
      reply_markup: new InlineKeyboard()
        .text("✅ Включить", ONBOARD_NOTIFY_ENABLE)
        .text("❌ Отключить", ONBOARD_NOTIFY_DISABLE)
        .row()
        .text("Отмена", ONBOARD_CANCEL),
    },
  )

  while (true) {
    const update = await wait({
      conversation,
      catchText: true,
      catchCallback: true,
    })
    if (!update) continue
    if (update.text === "/cancel") return null

    const data = update.data
    if (!data) continue
    if (!data.startsWith(ONBOARD_PREFIX)) {
      await update.ctx
        .answerCallbackQuery("Действие недоступно во время стартового диалога")
        .catch(ignoreError)
      continue
    }
    await update.ctx.answerCallbackQuery().catch(ignoreError)

    if (data === ONBOARD_CANCEL) return null
    if (data === ONBOARD_NOTIFY_ENABLE) return true
    if (data === ONBOARD_NOTIFY_DISABLE) return false
  }
}

// async function askProxyPermission(
//   conversation: Conversation,
//   ctx: GrammyContext,
//   msg: { chat: { id: number }; message_id: number },
// ): Promise<boolean | null> {
//   await ctx.api.editMessageText(
//     msg.chat.id,
//     msg.message_id,
//     `\
// Разрешить использовать ваш аккаунт для анонимных запросов?

// Это позволит другим пользователям, которые не вошли в ЛК, получать своё расписание из API личного кабинета через ваш аккаунт. \
// Ваши данные не будут видны други пользователям, а на вашем аккаунте не будет выполняться никаких действий, кроме получения данных о расписании.
// `,
//     {
//       reply_markup: new InlineKeyboard()
//         .text("✅ Разрешить", ONBOARD_PROXY_ALLOW)
//         .text("❌ Запретить", ONBOARD_PROXY_DENY)
//         .row()
//         .text("Отмена", ONBOARD_CANCEL),
//     },
//   )

//   while (true) {
//     const update = await wait({
//       conversation,
//       catchText: true,
//       catchCallback: true,
//     })
//     if (!update) continue
//     if (update.text === "/cancel") return null

//     const data = update.data
//     if (!data) continue
//     if (!data.startsWith(ONBOARD_PREFIX)) {
//       await update.ctx
//         .answerCallbackQuery("Действие недоступно во время стартового диалога")
//         .catch(ignoreError)
//       continue
//     }
//     await update.ctx.answerCallbackQuery().catch(ignoreError)

//     if (data === ONBOARD_CANCEL) return null
//     if (data === ONBOARD_PROXY_ALLOW) return true
//     if (data === ONBOARD_PROXY_DENY) return false
//   }
// }

async function onboardingConversation(
  conversation: Conversation,
  ctx: GrammyContext,
) {
  const tgUserId = ctx.from?.id
  if (!tgUserId) {
    return ctx.reply(`У вас нет ID пользователя. <i>Что вы такое..?</i>`, {
      parse_mode: "HTML",
    })
  }

  const user = await conversation.external(() =>
    api.user
      .tgid({ id: tgUserId })
      .get()
      .then((res) => res.data),
  )
  if (!user) {
    return ctx.reply(
      "Вас не существует в базе данных. Пожалуйста пропишите /start",
    )
  }

  await conversation.external(() => {
    log.debug("Running onboarding conversation", { user: tgUserId })
  })

  const msg = await ctx.reply("Приветствую!")

  const mode = await askMode(conversation, ctx, msg)
  if (!mode) {
    await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
    return
  }

  if (mode === "authed") {
    const loginResult = await loginConversation(conversation, ctx, { msg })
    if (!loginResult.ok) {
      if (loginResult.cancelled) {
        await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
      } else {
        await ctx.api.editMessageText(
          msg.chat.id,
          msg.message_id,
          "Не удалось завершить вход в ЛК. Вы можете повторить /start или использовать режим без входа.",
        )
      }
      return
    }
  }

  const actualUser = await conversation.external(() =>
    api.user
      .id({ id: user.id })
      .get()
      .then((res) => res.data),
  )
  if (!actualUser) {
    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      "Не удалось получить пользователя из базы. Попробуйте снова через /start",
    )
    return
  }

  if (mode === "authed" && actualUser.group) {
    const groupMode = await askAuthedGroupMode(
      conversation,
      ctx,
      msg,
      actualUser.group.name,
    )
    if (!groupMode) {
      await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
      return
    }
    if (groupMode === "choose") {
      const selectedGroup = await chooseGroupManually(
        conversation,
        ctx,
        msg,
        user.id,
      )
      if (!selectedGroup) {
        await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
        return
      }
    }
  } else {
    const selectedGroup = await chooseGroupManually(
      conversation,
      ctx,
      msg,
      user.id,
    )
    if (!selectedGroup) {
      await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
      return
    }
  }

  const subgroup = await askSubgroup(conversation, ctx, msg)
  if (subgroup === null) {
    await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
    return
  }

  const theme = await askTheme(conversation, ctx, msg)
  if (!theme) {
    await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
    return
  }

  const notificationsEnabled = await askNotifications(conversation, ctx, msg)
  if (notificationsEnabled === null) {
    await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
    return
  }

  const allowsProxy: boolean | null = null
  // if (mode === "authed") {
  //   allowsProxy = await askProxyPermission(conversation, ctx, msg)
  //   if (allowsProxy === null) {
  //     await cancelOnboarding(ctx, msg.chat.id, msg.message_id)
  //     return
  //   }
  // }

  const finalUser = await conversation.external(() =>
    api.user
      .id({ id: user.id })
      .get()
      .then((res) => res.data),
  )
  if (!finalUser) {
    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      "Не удалось сохранить настройки. Попробуйте снова через /start",
    )
    return
  }

  const preferences = getUserPreferences(finalUser)
  preferences.theme = theme
  if (notificationsEnabled) {
    preferences.notifyBeforeLessons = notificationDefaults.notifyBeforeLessons
    preferences.notifyAboutNextLesson =
      notificationDefaults.notifyAboutNextLesson
    preferences.notifyAboutNextDay = notificationDefaults.notifyAboutNextDay
    preferences.notifyAboutNextWeek = notificationDefaults.notifyAboutNextWeek
  } else {
    preferences.notifyBeforeLessons = 0
    preferences.notifyAboutNextLesson = false
    preferences.notifyAboutNextDay = false
    preferences.notifyAboutNextWeek = false
  }

  await conversation.external(async () => {
    await api.user.id({ id: user.id }).patch({
      preferences,
      subgroup,
      allowsAccountProxyUse: allowsProxy ?? false,
    })
    await api.cache.week.invalidate.patch({ owner: user.id })
  })

  await ctx.api.editMessageText(
    msg.chat.id,
    msg.message_id,
    `\
Настройка завершена ✅

Группа: ${finalUser.group?.name ?? "Не выбрана"} (${subgroup || "Обе"})
Тема: ${stylemaps[theme]?.description ?? theme}
Уведомления: ${notificationsEnabled ? "включены" : "отключены"}
${mode === "authed"
      ? ""
      // ? `Анонимный доступ: ${allowsProxy ? "разрешён (Спасибо!)" : "запрещён"}`
      : "Если вы позже захотите войти в ЛК, используйте /login"
    }

Изменить всё можно через /options
Получить расписание: /schedule
Получить расписание на конкретную неделю: 
  - [номер недели] в чат
Расписание для других групп: 
  - [название группы] в чат
Получить календарь для других приложений: /ics
Спасибо, что используете бота!
`,
  )
}

export async function initOnboarding(bot: Bot<Context>) {
  bot.use(createConversation(onboardingConversation, { id: "ONBOARDING" }))
}
