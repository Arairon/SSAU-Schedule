/**
 * Schedule feature barrel. The implementation lives in ./schedule/:
 * - commands.ts — command/callback registration (/schedule, viewer buttons)
 * - textCommands.ts — text-only views (/today, /now, /exams, hear handlers)
 * - sendTimetable.ts — the image viewer update orchestration
 * - stream.ts — server progress stream consumption (elysia#1559 workaround)
 * - caption.ts — photo caption building
 * - guards.ts — concurrent update locks
 * - callbacks.ts — small callback-query helpers
 * - selector.ts — group/teacher inline selector
 */
export { initSchedule, scheduleCommands } from "./schedule/commands"
export { sendTimetable } from "./schedule/sendTimetable"
export {
  tryAcquireScheduleUpdateLock,
  releaseScheduleUpdateLock,
  type ScheduleUpdateLock,
} from "./schedule/guards"
export { sendSelector } from "./schedule/selector"
