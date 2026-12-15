// An academic year is identified by the calendar year in which it starts
// (e.g. academic year 2026 spans September 2026 .. August 2027).
// SSAU internally tracks years as `yearId = realYear - 2011`. Blame SSAU.
//
// All functions taking a `year` expect this starting real year.
// Functions where the year is optional fall back to the current academic year.

export function getFirstStudyDay(realYear: number): Date {
  const firstStudyDay = new Date("1970-01-01T00:00:00.000"); // No Z for TZ compliance
  firstStudyDay.setFullYear(realYear);
  firstStudyDay.setMonth(8, 1); // September 1st
  if (firstStudyDay.getDay() === 0)
    firstStudyDay.setDate(2); // If September 1st is Sunday, move to September 2nd (Monday)
  return firstStudyDay;
}

export type AcademicYear = {
  yearId: number
  realYear: number
  startDate: Date
}

export function getAcademicYear(date: Date = new Date()): AcademicYear {
  let realYear = date.getFullYear();
  if (date.getMonth() < 7) realYear -= 1; // earlier than august - use previous year
  return {
    yearId: realYear - 2011,
    realYear,
    startDate: getFirstStudyDay(realYear),
  };
}

export function getCurrentYearId() {
  return getAcademicYear().yearId;
}

export function getRealYearFromId(yearId: number) {
  if (yearId > 2011) return yearId
  return yearId + 2011; // Constant. Blame SSAU
}

export function getYearIdFromRealYear(year: number) {
  if (year < 2011) return year
  return year - 2011; // Constant. Blame SSAU
}

// Calendar year for a given month (1-based) within an academic year.
// e.g. for academic year 2026: January..June resolve to 2027, July..December to 2026.
export function resolveCalendarYear(
  month: number,
  academicRealYear: number = getAcademicYear().realYear,
) {
  return month < 7 ? academicRealYear + 1 : academicRealYear
}

export function formatAcademicYear(realYear: number) {
  return `${realYear}/${String((realYear + 1) % 100).padStart(2, "0")}`
}

export function getWeekFromDate(
  date: Date,
  options?: { year?: number; unclamped?: boolean },
) {
  const dt = new Date(date);
  dt.setHours(0, 0, 0, 0);
  // Thursday in current week decides the year.
  dt.setDate(dt.getDate() + 3 - ((dt.getDay() + 6) % 7));
  const week1 = options?.year
    ? getFirstStudyDay(options.year)
    : getAcademicYear(dt).startDate;
  // Adjust to Thursday in week 1 and count number of weeks from date to week1.
  const weekNumber =
    1 +
    Math.round(
      ((dt.getTime() - week1.getTime()) / 86400_000 - // 1 day
        3 +
        ((week1.getDay() + 6) % 7)) /
      7,
    );
  if (options?.unclamped) return weekNumber;
  return Math.min(Math.max(weekNumber, 1), 52);
}

export function getLessonDate(
  weekNumber: number,
  weekDay: number,
  year?: number,
) {
  const dayOne = getFirstStudyDay(year ?? getAcademicYear().realYear);
  const delta =
    86400_000 *
    ((weekNumber - 1) * 7 + weekDay - 1 - (dayOne.getDay() - 1));
  return new Date(dayOne.getTime() + delta);
}

// Monday..Saturday of the given week
export function getWeekDateRange(weekNumber: number, year?: number) {
  const begin = getLessonDate(weekNumber, 1, year);
  const end = getLessonDate(weekNumber, 6, year);
  end.setHours(23, 59, 59, 999);
  return { begin, end };
}

export function isSameDay(date1: Date, date2: Date) {
  const d1 = new Date(date1);
  const d2 = new Date(date2);

  // Set both dates to midnight (start of day)
  d1.setHours(0, 0, 0, 0);
  d2.setHours(0, 0, 0, 0);

  return d1.getTime() === d2.getTime();
}

export const semesters = {
  first: {
    start: 1,
    end: 22
  } as const,
  second: {
    start: 23,
    end: 40
  } as const,
  summer: {
    start: 41,
    end: 52
  } as const
} as const
