/**
 * Scheduled tasks barrel. The implementation lives in ./tasks/:
 * - index.ts — cron/interval job registry (toad-scheduler)
 * - dailyUpdate.ts — the 2 AM daily week update job
 * - dailyNotificationScheduling.ts — per-user/all-users notification queueing
 * - maintenance.ts — daily cleanup + week image preupload
 *
 * The notification queue plumbing itself (sending, invalidation) lives in
 * lib/notifications.ts, imported directly by ssau/lessons.ts to avoid a
 * circular dependency (lessons -> tasks -> schedule/requests -> lessons).
 */
export { intervaljobs, cronjobs } from "./tasks/index"
export { dailyUpdate } from "./tasks/dailyUpdate"
export {
  scheduleDailyNotificationsForAll,
  scheduleDailyNotificationsForUser,
} from "./tasks/dailyNotificationScheduling"
export { dailyCleanup, uploadWeekImagesWithoutTgId } from "./tasks/maintenance"
export {
  sendScheduledNotifications,
  invalidateDailyNotificationsForAll,
  invalidateDailyNotificationsForTarget,
} from "./notifications"
export type { DbScheduledMessage, ScheduledMessage } from "./notifications"
