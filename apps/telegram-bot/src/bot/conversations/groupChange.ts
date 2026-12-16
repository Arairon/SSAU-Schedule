import { InlineKeyboard, type Bot, type Context as GrammyContext } from "grammy"
import { type Conversation, createConversation } from "@grammyjs/conversations"

import type { Context } from "../types"
import log from "@/bot/logger"
import { api } from "@/bot/serverClient"
import { getUser, ignoreError } from "../misc"
import { bot } from ".."
import { wait } from "./utils"

const GROUP_CHANGE_CANCEL = "group_change_cancel"
const GROUP_CHANGE_FROM_LK = "group_change_from_lk"
const GROUP_CHANGE_SELECT_PREFIX = "group_change_select_"

function getMainKeyboard(hasLkAccess: boolean) {
  const keyboard = new InlineKeyboard()
  if (hasLkAccess) {
    keyboard.text("Получить группу из ЛК", GROUP_CHANGE_FROM_LK).row()
  }
  keyboard.text("Отмена", GROUP_CHANGE_CANCEL)
  return keyboard
}

function getGroupsKeyboard(groups: { id: number; name: string }[]) {
  const keyboard = new InlineKeyboard()
  groups.slice(0, 9).forEach((group, index) => {
    keyboard.text(group.name, `${GROUP_CHANGE_SELECT_PREFIX}${group.id}`)
    if ((index + 1) % 3 === 0) keyboard.row()
  })
  if (groups.length % 3 !== 0) keyboard.row()
  keyboard.text("Отмена", GROUP_CHANGE_CANCEL)
  return keyboard
}

export async function changeUserGroupById(userId: number, groupId: number) {
  const req = await api.user
    .id({
      id: userId,
    })
    .patch({
      groupId,
    })

  if (req.status !== 200 || !req.data) {
    throw new Error(
      `Failed to update user group: ${req.status || "Unknown error"}`,
    )
  }

  const user = req.data

  await api.cache.week.invalidate.patch({ owner: userId })
  await api.cache["user-ics"].invalidate.patch({ userId })

  log.info(`User group updated to ${user?.groupId}`, {
    user: userId,
    tag: "l",
  })
  return user
}

type GroupChangeResult =
  | { ok: false; message: string }
  | { ok: true; updatedUser: Awaited<ReturnType<typeof changeUserGroupById>> }

async function groupChangeConversation(
  conversation: Conversation,
  ctx: GrammyContext,
) {
  const tgUserId = ctx.from?.id
  if (!tgUserId) {
    return ctx.reply(`У вас нет ID пользователя. <i>Что вы такое..?</i>`, {
      parse_mode: "HTML",
    })
  }

  const user = await getUser(ctx as Context, { required: true })
  if (!user) return

  const hasLkAccess = Boolean(user.authCookie)
  let selectableGroups: { id: number; name: string }[] = []

  const msg = await ctx.reply(
    `Смена группы\n\nВведите полное или частичное название группы (например: 6101-090301D).`,
    {
      reply_markup: getMainKeyboard(hasLkAccess),
    },
  )

  while (true) {
    const update = await wait({
      conversation,
      catchText: true,
      catchCallback: true,
    })
    if (!update) continue

    const { data, text, ctx: updCtx } = update

    if (data === GROUP_CHANGE_CANCEL || text === "/cancel") {
      log.debug("Group change cancelled", { user: tgUserId })
      if (data) {
        await updCtx.answerCallbackQuery().catch(ignoreError)
      }
      return ctx.api
        .editMessageText(
          msg.chat.id,
          msg.message_id,
          "Смена группы отменена\nВернуться в меню: /options",
        )
        .then(() => {
          setTimeout(() => {
            void bot.api
              .deleteMessage(msg.chat.id, msg.message_id)
              .catch(ignoreError)
          }, 5_000)
        })
    }

    if (data === GROUP_CHANGE_FROM_LK) {
      await updCtx.answerCallbackQuery().catch(ignoreError)

      if (!hasLkAccess) {
        log.warn("Group change from LK requested by non-auth user", {
          user: tgUserId,
        })
        await ctx.api.editMessageText(
          msg.chat.id,
          msg.message_id,
          "Для получения группы из ЛК сначала выполните вход через /login",
          { reply_markup: getMainKeyboard(hasLkAccess) },
        )
        continue
      }

      await ctx.api.editMessageText(
        msg.chat.id,
        msg.message_id,
        "Получаем группу из личного кабинета...",
        { reply_markup: getMainKeyboard(hasLkAccess) },
      )

      const lkResult: GroupChangeResult = await conversation.external(
        async (): Promise<GroupChangeResult> => {
          const actualUser = await api.user
            .id({ id: user.id })
            .get()
            .then((res) => res.data)
            .catch(() => null)
          if (!actualUser) {
            return {
              ok: false,
              message:
                "Вас не существует в базе данных. Пожалуйста пропишите /start",
            }
          }

          const res = await api.user
            .id({ id: user.id })
            .lk.updateInfo.post(undefined, {
              query: {
                overrideGroup: true,
              },
            })
          const groupId = res.data?.user.groupId
          if (!res.data?.success) {
            return {
              ok: false,
              message:
                "Не удалось получить группу из ЛК. Попробуйте повторно войти через /login или отправьте группу вручную.",
            }
          }
          if (!groupId) {
            return {
              ok: false,
              message:
                "В ЛК не удалось определить группу. Попробуйте указать группу вручную.",
            }
          }

          const updatedUser = await changeUserGroupById(user.id, groupId)
          return { ok: true, updatedUser }
        },
      )

      if (!lkResult.ok) {
        log.warn(`Failed to change group from LK: ${lkResult.message}`, {
          user: tgUserId,
        })
        await ctx.api.editMessageText(
          msg.chat.id,
          msg.message_id,
          lkResult.message,
          { reply_markup: getMainKeyboard(hasLkAccess) },
        )
        continue
      }

      return ctx.api
        .editMessageText(
          msg.chat.id,
          msg.message_id,
          `Группа успешно изменена на '${lkResult.updatedUser.group?.name ?? "Неизвестно"}'`,
          {
            reply_markup: new InlineKeyboard().text(
              "Вернуться в меню",
              "open_options",
            ),
          },
        )
        .then(() => {
          setTimeout(() => {
            void bot.api
              .deleteMessage(msg.chat.id, msg.message_id)
              .catch(ignoreError)
          }, 5_000)
        })
    }

    if (data?.startsWith(GROUP_CHANGE_SELECT_PREFIX)) {
      await updCtx.answerCallbackQuery().catch(ignoreError)

      const rawGroupId = data.slice(GROUP_CHANGE_SELECT_PREFIX.length)
      const groupId = Number(rawGroupId)
      const selectedGroup = selectableGroups.find(
        (group) => group.id === groupId,
      )
      if (!selectedGroup || Number.isNaN(groupId) || groupId <= 0) {
        log.warn("Invalid group selection in group change", {
          user: tgUserId,
        })
        await ctx.api.editMessageText(
          msg.chat.id,
          msg.message_id,
          "Не удалось определить группу. Попробуйте найти группу заново.",
          { reply_markup: getMainKeyboard(hasLkAccess) },
        )
        continue
      }

      log.debug("Group selected from options in group change", {
        user: tgUserId,
      })
      const updatedUser = await conversation.external(() =>
        changeUserGroupById(user.id, selectedGroup.id),
      )
      return ctx.api
        .editMessageText(
          msg.chat.id,
          msg.message_id,
          `Группа успешно изменена на '${updatedUser.group?.name ?? selectedGroup.name}'`,
          {
            reply_markup: new InlineKeyboard().text(
              "Вернуться в меню",
              "open_options",
            ),
          },
        )
        .then(() => {
          setTimeout(() => {
            void bot.api
              .deleteMessage(msg.chat.id, msg.message_id)
              .catch(ignoreError)
          }, 5_000)
        })
    }

    if (!text) {
      continue
    }

    if (updCtx.chat && updCtx.message) {
      await updCtx.api
        .deleteMessage(updCtx.chat.id, updCtx.message.message_id)
        .catch(() => {
          /* ignore */
        })
    }

    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      `Ищем группу по запросу '${text}'...`,
      { reply_markup: getMainKeyboard(hasLkAccess) },
    )

    const groups = await conversation.external(() =>
      api.ssau.findGroupOrOptions
        .get({
          query: {
            name: text,
          },
        })
        .then((res) => res.data),
    )

    if (!groups || (Array.isArray(groups) && groups.length === 0)) {
      selectableGroups = []
      await ctx.api.editMessageText(
        msg.chat.id,
        msg.message_id,
        "Группа или похожие на неё группы не найдены. Попробуйте другой запрос.",
        { reply_markup: getMainKeyboard(hasLkAccess) },
      )
      continue
    }

    if (groups.length === 1) {
      const updatedUser = await conversation.external(() =>
        changeUserGroupById(user.id, groups[0].id),
      )
      return ctx.api
        .editMessageText(
          msg.chat.id,
          msg.message_id,
          `Группа успешно изменена на '${updatedUser.group?.name ?? groups[0].name}'`,
          {
            reply_markup: new InlineKeyboard().text(
              "Вернуться в меню",
              "open_options",
            ),
          },
        )
        .then(() => {
          setTimeout(() => {
            void bot.api
              .deleteMessage(msg.chat.id, msg.message_id)
              .catch(ignoreError)
          }, 5_000)
        })
    }

    selectableGroups = groups.slice(0, 9).map((group) => ({
      id: group.id,
      name: group.name,
    }))

    await ctx.api.editMessageText(
      msg.chat.id,
      msg.message_id,
      "Найдено несколько групп. Выберите нужную кнопкой ниже или введите более точное название.",
      { reply_markup: getGroupsKeyboard(selectableGroups) },
    )
  }
}

export async function initGroupChange(bot: Bot<Context>) {
  bot.use(createConversation(groupChangeConversation, { id: "GROUP_CHANGE" }))
}
