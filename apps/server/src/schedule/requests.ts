/**
 * Schedule request pipeline barrel. The implementation lives in sibling files:
 * - cache.ts — cached-timetable extraction and week-update decisions
 * - userRequests.ts — student/group timetable + image requests
 * - teacherRequests.ts — teacher timetable + image requests (rasp-backed)
 * - pregenerate.ts — bulk image pregeneration
 *
 * The user and teacher image pipelines share a lot of shape; unifying them
 * is intentionally left for a separate change.
 */
import { generateTeacherTimetable, generateTimetable } from "./timetable"
import { generateTimetableImage } from "./image"
import { getTimetable, getTimetableWithImage } from "./userRequests"
import { pregenerateImagesForUser } from "./pregenerate"
import {
  getTeacherTimetable,
  getTeacherTimetableWithImage,
} from "./teacherRequests"

export { getTimetable, getTimetableWithImage } from "./userRequests"
export {
  getTeacherTimetable,
  getTeacherTimetableWithImage,
} from "./teacherRequests"
export { pregenerateImagesForUser } from "./pregenerate"
export { extractCachedTimetable, updateWeekIfNeeded } from "./cache"

export const schedule = {
  pregenerateImagesForUser,
  getTimetable,
  getTimetableWithImage,
  getTeacherTimetable,
  getTeacherTimetableWithImage,
  generateTimetable,
  generateTimetableImage,
  generateTeacherTimetable,
}
