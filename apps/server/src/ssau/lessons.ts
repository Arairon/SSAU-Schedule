/**
 * Week updating pipeline barrel. The implementation lives in ./week/:
 * - index.ts — updateWeekForUser orchestration (LK vs rasp decision) and
 *   updateWeekRangeForUser; also applies the global axios no-cache defaults
 * - fromLkFetch.ts — LK proxy fetch + response schema validation
 * - fromLk.ts — LK timetable upserts (normal + IET lessons)
 * - fromRasp.ts — ssau.ru/rasp timetable upserts
 *
 * Importers use this module as before (it used to be the 860-line
 * lessons.ts).
 */
export { updateWeekForUser, updateWeekRangeForUser } from "./week/index"
