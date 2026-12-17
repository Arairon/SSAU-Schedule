import type { Bot } from "grammy"
import type { CommandGroup } from "@grammyjs/commands"
import log from "@/bot/logger"
import { env } from "@/bot/env"
import {
  getWeekFromDate,
  resolveCalendarYear,
} from "@ssau-schedule/shared/date"
import { formatSentence, getPersonShortname } from "@ssau-schedule/shared/utils"
import {
  formatLesson,
  generateTextLesson,
  generateTextLessonList,
} from "@ssau-schedule/shared/misc"
import { getUser, ignoreError } from "../misc"
import { api } from "@/bot/serverClient"
import type { Context } from "../types"
import { sendTimetable } from "./sendTimetable"
import { sendSelector } from "./selector"

/**
 * Text-based schedule views (no images): /today, /now, /exams and the
 * hear-handlers for dates, week numbers, group numbers and teacher names.
 *
 * Registered from commands.ts; hear-handler registration order is preserved
 * from the original monolithic initSchedule and matters (e.g. the broad
 * teacher-name matcher runs last and calls next()).
 */
export function registerTextScheduleViews(
  bot: Bot<Context>,
  commands: CommandGroup<Context>,
) {
  commands.command(
    "today",
    "Расписание на сегодня (с ссылками на пары)",
    async (ctx, next) => {
      if (!ctx.from || !ctx.message) return next()
      const user = await getUser(ctx, { required: true })
      if (!user) return
      if (!user.groupId) {
        return ctx.reply(
          "За вами не закреплена группа, я не знаю какое расписание вам отправить :D\nПожалуйста настройте группу через /options",
        )
      }
      const now = new Date()
      const timetable = await api.schedule.json
        .get({ query: { userId: user.id, week: 0 } })
        .then((res) => res?.data)
      if (!timetable) {
        log.error(`Failed to get timetable for today`, { user: ctx.from.id })
        return ctx.reply(`Произошла ошибка при получении расписания.`)
      }
      const day = timetable.days.at(now.getDay() - 1)

      if (
        ctx.message.text.split(" ")[1] === "admin" &&
        ctx.from.id === env.SCHED_BOT_ADMIN_TGID
      ) {
        return ctx.reply(JSON.stringify(day, undefined, 2), {
          link_preview_options: { is_disabled: true },
        })
      }

      if (!day?.lessons.length || now.getDay() === 0) {
        return ctx.reply("Сегодня занятий нет :D")
      }
      return ctx.reply(
        `\
Занятия сегодня:

${generateTextLessonList(day.lessons, { showWindows: true })}
`,
        { link_preview_options: { is_disabled: true } },
      )
    },
  )

  // day.month as an alternative to /today
  bot.hears(/^(\d\d?)[\.\/-](\d?\d?)/, async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    const user = await getUser(ctx, { required: true })
    if (!user) return
    if (!user.groupId) {
      return ctx.reply(
        "За вами не закреплена группа, я не знаю какое расписание вам отправить :D\nПожалуйста, настройте группу через /options",
      )
    }
    const match = ctx.match
    if (!match || match.length < 3)
      return ctx.reply("Ошибка: неверный формат даты")
    const now = new Date()
    const day = Number(match[1])
    const month = Number(match[2]) || now.getMonth() + 1
    if (Number.isNaN(day) || Number.isNaN(month)) {
      return ctx.reply("Ошибка: неверный формат даты")
    }
    const year = resolveCalendarYear(month)
    const date = new Date(year, month - 1, day)
    const dateStr = date.toLocaleDateString("ru-RU", {
      weekday: "long",
      day: "2-digit",
      month: "2-digit",
    })
    const week = getWeekFromDate(date, { unclamped: true })
    if (week < 1 || week > 52) {
      return ctx.reply(
        `Вне учебного года пар уж точно нет :D\n(Неделя ${week})`,
      )
    }
    //return sendTimetable(ctx, { week })
    const timetable = await api.schedule.json
      .get({ query: { userId: user.id, week } })
      .then((res) => res?.data)
    if (!timetable) {
      log.error(`Failed to get timetable for week ${week}`, {
        user: ctx.from.id,
      })
      return ctx.reply(`Произошла ошибка при получении расписания.`)
    }
    const daySchedule = timetable.days.at(date.getDay() - 1)
    const args = ctx.message.text!.split(" ").slice(1)
    if (args.includes("admin") && ctx.from.id === env.SCHED_BOT_ADMIN_TGID) {
      let msg = JSON.stringify(daySchedule, undefined, 2)
      while (msg.length > 4000) {
        await ctx.reply(`<pre>${msg.slice(0, 4000)}</pre>`, {
          link_preview_options: { is_disabled: true },
          parse_mode: "HTML",
        })
        msg = msg.slice(4000)
      }
      return ctx.reply(`<pre>${msg}</pre>`, {
        link_preview_options: { is_disabled: true },
        parse_mode: "HTML",
      })
    }

    if (args.includes("week")) {
      return sendTimetable(ctx, { week })
    }

    if (!daySchedule?.lessons.length) {
      return ctx.reply(`${dateStr} (Неделя ${week}): занятий нет :D`)
    }

    return ctx.reply(
      `\
${dateStr} (Неделя ${week}):

${generateTextLessonList(daySchedule.lessons, { showWindows: true })}
`,
      { link_preview_options: { is_disabled: true } },
    )
  })

  commands.command("now", "Ближайшая пара", async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    const user = await getUser(ctx, { required: true })
    if (!user) return
    if (!user.groupId) {
      return ctx.reply(
        "За вами не закреплена группа, я не знаю какое расписание вам отправить :D\nПожалуйста настройте группу через /options",
      )
    }
    const now = new Date()
    const timetable = await api.schedule.json
      .get({ query: { userId: user.id, week: 0 } })
      .then((res) => res?.data)
    if (!timetable) {
      log.error(`Failed to get timetable for now`, { user: ctx.from.id })
      return ctx.reply(`Произошла ошибка при получении расписания.`)
    }
    const day = timetable.days.at(now.getDay() - 1)
    if (!day?.lessons.length || now.getDay() === 0) {
      return ctx.reply("Сегодня занятий нет :D")
    }
    const lesson = day.lessons.find((l) => l.endTime > now)
    if (!lesson) {
      return ctx.reply("На сегодня занятия закончились :D")
    }
    return ctx.reply(
      `\
${lesson.beginTime > now ? "Сейчас будет:" : "Сейчас идёт:"}

${generateTextLesson(lesson)}
`,
      { link_preview_options: { is_disabled: true } },
    )
  })

  commands.command("exams", "Ближайшие экзамены", async (ctx, next) => {
    if (!ctx.from || !ctx.message) return next()
    const user = await getUser(ctx, { required: true })
    if (!user) return
    if (!user.groupId) {
      return ctx.reply(
        "За вами не закреплена группа, я не знаю какое расписание вам отправить :D\nПожалуйста настройте группу через /options",
      )
    }

    // Exams and Consultations
    const exams = await api.schedule.exams
      .get({ query: { userId: user.id, includeConsultations: true } })
      .then((res) => res.data)

    if (!exams || exams.length === 0) {
      return ctx.reply(
        "Экзамены не найдены :D\nВозможно их ещё не добавили в расписание.",
      )
    }

    const lines: string[] = []

    function formatDate(d: Date) {
      return formatSentence(
        d.toLocaleDateString("ru-RU", {
          weekday: "long",
          day: "2-digit",
          month: "2-digit",
        }),
      )
    }

    const now = new Date()
    const lastPassedExamIndex = exams.findLastIndex(
      (e) => new Date(e.endTime) < now && e.type === "Exam",
    )
    if (lastPassedExamIndex > 0) {
      const items = exams
        .slice(0, lastPassedExamIndex + 1)
        .filter((e) => e.type === "Exam")
      lines.push("Прошедшие экзамены:\n")
      items.map((l) =>
        lines.push(`<b>${l.discipline}</b> (${formatDate(l.beginTime)})`),
      )
      lines.push("-----")
    }

    let currentExamDiscipline = ""
    const upcomingExams = exams.slice(
      lastPassedExamIndex > 0 ? lastPassedExamIndex + 1 : 0,
    )
    if (upcomingExams.length === 0) {
      lines.push("Предстоящих экзаменов нет :D")
    } else {
      lines.push("Предстоящие экзамены:")
    }
    for (const l of upcomingExams) {
      if (l.discipline !== currentExamDiscipline) {
        lines.push(`\n<b>${l.discipline}</b>`)
        currentExamDiscipline = l.discipline
      }
      lines.push(
        formatLesson(l, {
          nameOverride: `${l.type === "Consult" ? "Консультация" : "Экзамен"}`,
          showSubgroup: true,
        }),
      )
    }

    return ctx.reply(lines.join("\n"), {
      link_preview_options: { is_disabled: true },
      parse_mode: "HTML",
    })
  })

  // 0 - 99 as a week number
  bot.hears(/^\d\d?$/, async (ctx, next) => {
    if (!ctx.from || !ctx.message?.text) return next()
    if (ctx.chat?.type !== "private") {
      return next()
    }
    const text = ctx.message.text.trim()
    const week = parseInt(text)
    void ctx.api
      .deleteMessage(ctx.message.chat.id, ctx.message.message_id)
      .catch(ignoreError)

    if (ctx.session.scheduleViewer.message) {
      return sendTimetable(ctx, {
        week,
        groupId: ctx.session.scheduleViewer.groupId ?? undefined,
        teacherId: ctx.session.scheduleViewer.teacherId ?? undefined,
      })
    }
    return sendTimetable(ctx, { week })
  })

  // 6101(-090301)?D? as a group number
  bot.hears(/^\d{4}(?:-\d*)?D?$/, async (ctx, next) => {
    if (!ctx.from || !ctx.message?.text) return next()
    if (ctx.chat?.type !== "private") {
      return next()
    }

    // Check server connectivity and that user exists
    const user = await getUser(ctx, { required: true })
    if (!user) return

    const groups = await api.ssau.findGroupOrOptions
      .get({ query: { name: ctx.message.text.trim() } })
      .then((res) => res.data)
      .catch(() => null)
    if (!groups || (Array.isArray(groups) && groups.length === 0)) {
      return ctx.reply("Группа или похожие на неё группы не найдены")
    }
    if (Array.isArray(groups)) {
      void ctx.deleteMessage().catch(() => {
        /* ignore */
      })
      log.debug(
        `Found ${groups.length} groups matching "${ctx.message.text.trim()}"`,
        {
          user: ctx.from.id,
        },
      )
      if (groups.length === 1) {
        return sendTimetable(ctx, { week: 0, groupId: groups[0].id })
      } else {
        return sendSelector(ctx, groups, "group")
      }
    }
  })

  // Bot hears a teacher's name (1-3 words cyrillic)
  bot.hears(/^([а-яА-ЯёЁ]{3,}) ?([а-яА-ЯёЁ]+ ?){0,2}$/, async (ctx, next) => {
    if (!ctx.from || !ctx.message?.text) return next()
    if (ctx.chat?.type !== "private") {
      return next()
    }

    const user = await getUser(ctx, { required: true })
    if (!user) return

    const teachers = await api.ssau.findTeacherOrOptions
      .get({ query: { name: ctx.message.text.trim() } })
      .then((res) => res.data)
      .catch(() => null)
    if (!teachers || (Array.isArray(teachers) && teachers.length === 0)) {
      void ctx
        .reply(
          "Преподаватель с таким именем не найден\nПопробуйте ввести фамилию или фамилию и имя\nПример: 'Иванов' или 'Иванов Иван'",
        )
        .catch(ignoreError)
      return next()
    }
    if (Array.isArray(teachers)) {
      void ctx.deleteMessage().catch(() => {
        /* ignore */
      })
      log.debug(
        `Found ${teachers.length} teachers matching "${ctx.message.text.trim()}"`,
        {
          user: ctx.from.id,
        },
      )
      if (teachers.length === 1) {
        return sendTimetable(ctx, {
          week: 0,
          teacherId: teachers[0].id,
        })
      } else {
        teachers.map((t) => (t.name = getPersonShortname(t.name)))
        return sendSelector(ctx, teachers, "teacher")
      }
    }
  })
}
