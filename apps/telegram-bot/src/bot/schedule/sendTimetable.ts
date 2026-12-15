import { GrammyError, InlineKeyboard } from "grammy"
import type { Context } from "../types"

import log from "@/bot/logger"
import { env } from "@/bot/env"
import { formatBigInt, getUserPreferences } from "@ssau-schedule/shared/utils"
import { getTargetWeekNumber } from "@ssau-schedule/shared/misc"
import { uploadScheduleImage } from "../imageUploading"
import { getUser } from "../misc"
import { api } from "@/bot/serverClient"
import {
  answerCallbackQueryIfPresent,
  answerCallbackQueryOrReply,
} from "./callbacks"
import { buildScheduleCaption } from "./caption"
import {
  releaseScheduleUpdateLock,
  tryAcquireScheduleUpdateLock,
} from "./guards"
import { streamTimetableImage, type TimetableWithImageData } from "./stream"

export async function sendTimetable(
  ctx: Context,
  {
    week,
    groupId,
    teacherId,
    forceUpdate,
    forceNewMessage = false,
  }: {
    week: number
    groupId?: number
    teacherId?: number
    forceUpdate?: boolean
    forceNewMessage?: boolean
  },
) {
  const lock = tryAcquireScheduleUpdateLock(ctx)
  if (lock === "busy") {
    return answerCallbackQueryOrReply(
      ctx,
      "Обновление уже запущено, пожалуйста подождите.",
    )
  }
  if (!lock) return
  try {
    const userId = ctx.from!.id
    if (ctx.chat?.type !== "private") {
      return ctx.reply(`Групповые чаты временно недоступны.`)
      // const groupchat = await db.groupChat.findUnique({
      //   where: { tgId: ctx.chat?.id },
      //   include: { user: true },
      // });
      // if (!groupchat?.user) {
      //   log.warn(
      //     `Image viewer update requested in group chat with no admin/groupchat`,
      //   );
      //   return answerCallbackQueryOrReply(
      //     ctx,
      //     "Этот чат не зарегистрирован для получения расписаний или у него нет админа",
      //   );
      // }
      // log.debug(
      //   `Image viewer update requested in group chat ${ctx.chat?.id} as ${groupchat.user.tgId}`,
      //   { user: ctx.from.id },
      // );
      // userId = groupchat.user.tgId;
    }
    const chat = ctx.chat
    if (!chat) {
      log.error(`No chat ID in request`, { user: userId })
      return answerCallbackQueryOrReply(
        ctx,
        "Произошла ошибка, пожалуйста используйте /schedule.",
      )
    }

    let msgId: number | null =
      ctx?.callbackQuery?.message?.message_id ??
      ctx.session.scheduleViewer.message ??
      null
    if (forceNewMessage) {
      msgId = null
    } else {
      // TODO: the second comparison mixes teacherId with groupId — likely a typo
      if (
        !ctx?.callbackQuery?.message?.message_id &&
        (ctx.session.scheduleViewer.groupId !== groupId ||
          ctx.session.scheduleViewer.teacherId !== groupId)
      )
        msgId = null
    }

    const newMessageMode = !msgId

    const user = await getUser(ctx, { required: true })
    if (!user) return
    const isAuthed = !!user.authCookie
    const weekNumber = getTargetWeekNumber(week)

    const teacherMode = !!teacherId

    if (!groupId && !user.groupId && !teacherMode) {
      await answerCallbackQueryIfPresent(ctx)?.catch(() => undefined)
      return ctx.reply(
        "За вами не закреплена группа, я не знаю какое расписание вам отправить :D\nПожалуйста настройте группу через /options или отправьте номер группы в чат",
      )
    }

    const group = groupId
      ? (await api.group
          .id({ id: groupId ?? user.groupId! })
          .get()
          .then((res) => res.data))!
      : null

    const preferences = getUserPreferences(user)

    const logTarget = teacherMode
      ? `t${teacherId}`
      : `g${group?.id ?? user.groupId}`

    log.debug(
      `[schedule] Requested schedule ${preferences.theme}/${logTarget}/${weekNumber} ${!isAuthed ? "(unauthed) " : ""}`,
      { user: userId },
    )
    const startTime = process.hrtime.bigint()

    let tempMsgPromise: Promise<unknown> | null = null
    let tempMsgId = msgId

    function updateTempMsg(text: string) {
      if (!text) return

      function requestUpdate(): Promise<unknown> {
        if (newMessageMode) {
          if (!tempMsgId) {
            return ctx.api
              .sendMessage(chat.id, text, {
                reply_markup: new InlineKeyboard(),
              })
              .then((m) => {
                tempMsgId = m.message_id
              })
          } else {
            return ctx.api.editMessageText(chat.id, tempMsgId, text, {
              reply_markup: new InlineKeyboard(),
            })
          }
        }
        return ctx.api
          .editMessageCaption(chat.id, msgId!, {
            caption: text,
            reply_markup: new InlineKeyboard(),
          })
          .catch(() => {
            /* ignore */
          })
      }

      if (tempMsgPromise) {
        tempMsgPromise = tempMsgPromise.then(() => requestUpdate())
      } else {
        tempMsgPromise = requestUpdate()
      }
    }

    let timetableData: TimetableWithImageData = null
    let error = ""

    try {
      ;({ timetableData, error } = await streamTimetableImage({
        teacherMode,
        userId,
        query: {
          userId: user.id,
          week: weekNumber,
          groupId: group?.id ?? undefined,
          teacherId: teacherId! ?? undefined, // type checker is refusing number|undefined and yet ?? undefined is acceptable
          stylemap: preferences.theme,
          forceUpdate: !!forceUpdate,
        },
        onUpdate: updateTempMsg,
      }))

      if (!timetableData) {
        throw new Error("No timetable data received from API stream")
      }
    } catch (e) {
      log.error(`Failed to get timetable`, {
        user: userId,
        object: e as object,
      })
      if (error) {
        return ctx.reply(`
Произошла ошибка: ${error}.
Для подробностей свяжитесь с администратором бота.
          `)
      }
      return ctx.reply(`
Произошла неизвестная ошибка при обновлении.
Для подробностей свяжитесь с администратором бота.
        `)
    }
    const { timetable, image } = timetableData
    const weekInfo = timetableData.requestInfo?.week

    // allow force update if last update was more than 1 hour ago
    const allowForceUpdate =
      weekInfo && Date.now() - weekInfo.updatedAt.getTime() > 3600_000

    const buttonsQuery =
      `schedule_button_view_` +
      (teacherMode ? `t${teacherId}` : `g${groupId ?? 0}`)

    const buttonsMarkup = new InlineKeyboard()
      .text("⬅️", `${buttonsQuery}/${timetable.week - 1}`)
      .text(
        allowForceUpdate ? "🔃" : "🔄",
        `${buttonsQuery}/${timetable.week}${allowForceUpdate ? "/force" : ""}`,
      )
      .text("➡️", `${buttonsQuery}/${timetable.week + 1}`)
      .row()

    if (ctx?.chat?.type === "private") {
      buttonsMarkup.text("⚙️ Настройки", "open_options").row()
    }
    if (
      ctx?.chat?.type === "private" &&
      ctx?.from?.id === env.SCHED_BOT_ADMIN_TGID
    ) {
      buttonsMarkup
        .text(
          "[admin] Обновить насильно",
          `${buttonsQuery}/${timetable.week}/force`,
        )
        .row()
    }

    try {
      const caption = buildScheduleCaption({
        timetable,
        weekInfo,
        group,
        teacherMode,
        teacherId,
        groupId,
        isAuthed,
        nerdMode: ctx.session.nerdMode,
        error,
      })

      async function sendPhoto(media: string) {
        if (tempMsgPromise) await tempMsgPromise.catch(() => undefined)
        if (newMessageMode) {
          return ctx.api
            .sendPhoto(chat.id, media, {
              caption,
              reply_markup: buttonsMarkup,
            })
            .then((m) => {
              msgId = m.message_id
              if (!tempMsgId) return
              ctx.api.deleteMessage(chat.id, tempMsgId).catch(() => {
                log.warn(`Failed to delete temporary msg`, {
                  user: userId,
                })
              })
            })
        } else {
          return ctx.api.editMessageMedia(
            chat.id,
            msgId!,
            {
              type: "photo",
              media,
              caption,
            },
            { reply_markup: buttonsMarkup },
          )
        }
      }

      if (image.tgId) {
        log.debug("Image has tgId, sending by tgId", { user: userId })
        await sendPhoto(image.tgId)
      } else {
        log.debug("Image has no tgId, will upload new", { user: userId })

        updateTempMsg(
          `Отправка изображения...\n(это может занять некоторое время, пожалуйста подождите. Во всём винить РКН)`,
        )

        const uploadCaption = `requested by ${userId} for #${"weekId" in timetable ? timetable.weekId : `t${teacherId}`}\n${image.timetableHash}/${image.stylemap} (${newMessageMode ? "new" : "upd"})`
        const uploaded = await uploadScheduleImage({
          api: ctx.api,
          image: {
            ...image,
            data: Buffer.from(image.data, "base64"),
          },
          caption: uploadCaption,
          userId,
          onFallbackAttempt: () => {
            updateTempMsg(
              `Произошла ошибка при отправке. Пробуем другим способом...\n(это может занять некоторое время, пожалуйста подождите. Во всём винить РКН)`,
            )
          },
        })

        await sendPhoto(uploaded.fileId)
      }
    } catch (error) {
      if (
        error instanceof GrammyError &&
        error.message.includes("message is not modified")
      ) {
        log.debug(`Error: message is not modified. Ignoring.`, {
          user: userId,
        })
      } else {
        log.warn(`Error during schedule viewer update`, {
          user: userId,
          object: error as object,
        })
      }
      await answerCallbackQueryOrReply(ctx, "Ничего не изменилось")
    }
    const endTime = process.hrtime.bigint()
    log.debug(
      `[schedule] Image viewer update ${image.stylemap}/${logTarget}/${timetable.week}. Took ${formatBigInt(endTime - startTime)}ns`,
      { user: userId },
    )

    Object.assign(ctx.session.scheduleViewer, {
      message: msgId,
      chatId: chat.id,
      week: timetable.week,
      mode: teacherMode ? "teacher" : "group",
      groupId: group?.id ?? undefined,
      teacherId: teacherId ?? undefined,
    })
  } catch (e) {
    log.error(`Failed to update timetable msg`, {
      user: ctx?.from?.id,
      object: String(e) as unknown as object,
    })
    return answerCallbackQueryOrReply(ctx, "Произошла ошибка при обновлении.")
  } finally {
    releaseScheduleUpdateLock(ctx, lock)
  }
}
