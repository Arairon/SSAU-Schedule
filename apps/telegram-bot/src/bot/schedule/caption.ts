import { getWeekFromDate } from "@ssau-schedule/shared/date"
import { formatTimetableDiff } from "@ssau-schedule/shared/misc"
import type { TimetableDiff } from "@ssau-schedule/shared/timetable"
import {
  formatTimeDelta,
  getPersonShortname,
} from "@ssau-schedule/shared/utils"

export type ScheduleCaptionInput = {
  timetable: {
    week: number
    teacherName?: string
    diff?: TimetableDiff
  }
  weekInfo?: {
    id: number
    groupId: number
    updatedAt: Date
    cachedUntil: Date
  } | null
  group?: { name: string } | null
  teacherMode: boolean
  teacherId?: number
  groupId?: number
  /** Whether the requesting user has a live LK session (adds a "*" marker in nerd mode). */
  isAuthed: boolean
  nerdMode: boolean
  /** Error text collected while streaming the update, if any. */
  error?: string
}

/** Telegram photo captions are limited to 1024 chars. */
export const MAX_CAPTION_LENGTH = 1024

export function buildScheduleCaption(input: ScheduleCaptionInput): string {
  const {
    timetable,
    weekInfo,
    group,
    teacherMode,
    teacherId,
    groupId,
    isAuthed,
    nerdMode,
    error,
  } = input

  const currentWeek = getWeekFromDate(new Date(), { unclamped: true })
  let weekNumberModifier = ""
  if (timetable.week === currentWeek) weekNumberModifier = " (текущая)"
  else if (timetable.week === currentWeek + 1)
    weekNumberModifier = " (следующая)"
  else if (timetable.week === currentWeek - 1)
    weekNumberModifier = " (предыдущая)"

  const nerdStats = nerdMode
    ? `\
🔃 ${weekInfo ? formatTimeDelta(Date.now() - weekInfo.updatedAt.getTime()) : "N/A"} ago | \
${weekInfo?.id ?? -1}${isAuthed ? "" : "*"} | ${teacherMode ? `t${teacherId}` : `g${weekInfo?.groupId ?? groupId}`} | \
${weekInfo ? formatTimeDelta(weekInfo.cachedUntil.getTime() - Date.now()) : "N/A"} cache
`
    : ""

  const captionLines = [
    `📆 ${timetable.week} неделя${weekNumberModifier}`,
    group ? `👥 ${group.name}` : "",
    teacherMode && "teacherName" in timetable
      ? `👤 ${getPersonShortname(timetable.teacherName ?? "Неизвестный Преподаватель")}`
      : "",
    error ? `⚠️ ${error}` : "",
    nerdStats,
    timetable.diff
      ? `📝 Изменения в расписании!\n${formatTimetableDiff(timetable.diff, "short", 8)}`
      : "",
  ].filter(Boolean)

  let caption = captionLines.join("\n")

  if (caption.length > MAX_CAPTION_LENGTH) {
    caption = caption.slice(0, MAX_CAPTION_LENGTH - 4) + " ..."
  }

  return caption
}
