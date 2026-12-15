import { InlineKeyboard } from "grammy"
import { getStylemap, stylemaps } from "@ssau-schedule/shared/themes/index"
import type { UserPreferences } from "@ssau-schedule/shared/utils"
import type { RedactedUserWithGroup } from "@ssau-schedule/server/src/api/internal/user"

/** Menu captions shown under the "Настройки" header. */
export const menuText: Record<string, string> = {
  "": "",
  themes: "Выберите новую тему\nПосмотреть примеры: /themes",
  group: "Группа и подгруппы",
  notifications: "Уведомления (Применяются только со следующего дня)",
  notifications_daystart:
    "Чтобы установить произвольное время используйте\n/config notify daystart [строка]\nПример строки: 1h 30m 30s",
  groupchat: "Настройки группового чата (Только для администраторов)",
  groupchat_deregister: "Вы уверены что хотите отключить чат от бота?",
  groupchat_changeowner: "Вы уверены что хотите перенять админство расписания?",
}

/**
 * Pure menu renderers: each takes the current user/preferences and returns
 * the keyboard for its menu. The dispatcher (index.ts) wraps them in the
 * common "Настройки" header and sends the editMessageText call.
 */

export function renderMainMenu(
  user: RedactedUserWithGroup,
  preferences: UserPreferences,
) {
  const theme = getStylemap(preferences.theme ?? "default")
  const keyboard = new InlineKeyboard()
    .text(`Тема: ${theme.description}`, "options_themes")
    .row()
    .text(
      user.group
        ? `Группа: ${user.group.name} (${(user.subgroup ?? 0) || "Обе"})`
        : `Группа: Отсутствует`,
      "options_group",
    )
    .row()
    .text(`ИОТы: ${preferences.showIet ? "✅" : "❌"}`, "options_toggle_iet")
    .text(
      `Военка: ${preferences.showMilitary ? "✅" : "❌"}`,
      "options_toggle_military",
    )
    .row()
    .text(`Уведомления`, "options_notifications")
    .row()

  if (user.authCookie) {
    keyboard
      .text(
        `Анонимный доступ ${user.allowsAccountProxyUse ? "✅" : "❌"}`,
        "options_proxyaccess",
      )
      .row()
  }

  keyboard.text(`Закрыть`, "options_close").row()
  return keyboard
}

export function renderThemesMenu() {
  const keyboard = new InlineKeyboard()
  Object.values(stylemaps).map((theme) =>
    keyboard
      .text(`${theme.description}`, `options_theme_set_${theme.name}`)
      .row(),
  )
  keyboard.text("Назад", "options_menu").row()
  return keyboard
}

export function renderGroupMenu(user: RedactedUserWithGroup) {
  if (user.group) {
    return new InlineKeyboard()
      .text(`${user.group?.name ?? "Выбрать группу"}`, "options_group_change")
      .row()
      .text("Обе", "options_subgroup_0")
      .text("Первая", "options_subgroup_1")
      .text("Вторая", "options_subgroup_2")
      .row()
      .text("Назад", "options_menu")
      .row()
  } else {
    return new InlineKeyboard()
      .text("Выбрать группу", "options_group_change")
      .row()
      .text("Назад", "options_menu")
      .row()
  }
}

export function renderNotificationsMenu(preferences: UserPreferences) {
  const notifyBeforeLessonsMinutes = Math.round(
    preferences.notifyBeforeLessons / 60,
  )
  return new InlineKeyboard()
    .text(
      `Перед началом занятий: ${notifyBeforeLessonsMinutes ? `за ${notifyBeforeLessonsMinutes} мин` : "Выкл"}`,
      "options_notifications_daystart_edit",
    )
    .row()
    .text(
      `О следующей паре: ${preferences.notifyAboutNextLesson ? "✅" : "❌"}`,
      "options_notifications_nextlesson_toggle",
    )
    .row()
    .text(
      `О следующем дне: ${preferences.notifyAboutNextDay ? "✅" : "❌"}`,
      "options_notifications_nextday_toggle",
    )
    .row()
    .text(
      `О следующей неделе: ${preferences.notifyAboutNextWeek ? "✅" : "❌"}`,
      "options_notifications_nextweek_toggle",
    )
    .row()
    .text("Назад", "options_menu")
    .row()
}

export function renderDaystartMenu() {
  return new InlineKeyboard()
    .text(`Отключить`, "options_notifications_daystart_set_0")
    .row()
    .text(`15 мин`, "options_notifications_daystart_set_15")
    .text(`30 мин`, "options_notifications_daystart_set_30")
    .text(`45 мин`, "options_notifications_daystart_set_45")
    .row()
    .text(`1 час`, "options_notifications_daystart_set_60")
    .text(`1.5 часа`, "options_notifications_daystart_set_90")
    .text(`2 часа`, "options_notifications_daystart_set_120")
    .row()
    .text(`2.5 часа`, "options_notifications_daystart_set_150")
    .text(`3 часа`, "options_notifications_daystart_set_180")
    .text(`4 часа`, "options_notifications_daystart_set_240")
    .row()
    .text("Назад", "options_notifications")
    .row()
}

export function renderProxyAccessMenu(user: RedactedUserWithGroup) {
  return new InlineKeyboard()
    .text(
      "Подтвердить",
      user.allowsAccountProxyUse
        ? "options_proxyaccess_disable"
        : "options_proxyaccess_enable",
    )
    .row()
    .text("Назад", "options_menu")
}
