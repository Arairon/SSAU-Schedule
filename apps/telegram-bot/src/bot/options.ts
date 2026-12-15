/**
 * Options feature barrel. The implementation lives in ./options/:
 * - index.ts — menu dispatcher (updateOptionsMsg), openSettings/closeOptions,
 *   /options, /themes, /nerdmode and callback registration
 * - menus.ts — menu captions and pure per-menu keyboard renderers
 * - preferences.ts — theme/group/subgroup/ИОТ/военка callbacks
 * - notifications.ts — notification callbacks + reschedule debounce
 * - proxyAccess.ts — anonymous-access callbacks
 * - groupchatDisabled.ts — disabled group-chat feature, kept for reference
 */
export {
  initOptions,
  optionsCommands,
  openSettings,
  closeOptions,
} from "./options/index"
export { scheduleUserNotificationsUpdate } from "./options/notifications"
