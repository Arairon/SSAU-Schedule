import { describe, expect, test } from "bun:test"
import {
  formatAcademicYear,
  getAcademicYear,
  getCurrentYearId,
  getFirstStudyDay,
  getLessonDate,
  getRealYearFromId,
  getWeekDateRange,
  getWeekFromDate,
  getYearIdFromRealYear,
  resolveCalendarYear,
} from "./date.js"

// All dates are constructed in local time, so the tests are TZ-independent.

describe("year id conversions", () => {
  test("realYear <-> yearId", () => {
    expect(getYearIdFromRealYear(2026)).toBe(15)
    expect(getRealYearFromId(15)).toBe(2026)
    expect(getRealYearFromId(getYearIdFromRealYear(2025))).toBe(2025)
  })

  test("getCurrentYearId matches getAcademicYear", () => {
    expect(getCurrentYearId()).toBe(getAcademicYear().yearId)
  })
})

describe("getAcademicYear", () => {
  test("december belongs to the year that started in september", () => {
    expect(getAcademicYear(new Date(2026, 11, 15)).realYear).toBe(2026)
    expect(getAcademicYear(new Date(2026, 11, 15)).yearId).toBe(15)
  })

  test("january belongs to the previous year's academic year", () => {
    expect(getAcademicYear(new Date(2027, 0, 1)).realYear).toBe(2026)
  })

  test("july still belongs to the ending academic year", () => {
    expect(getAcademicYear(new Date(2027, 6, 15)).realYear).toBe(2026)
  })

  test("august belongs to the next academic year", () => {
    expect(getAcademicYear(new Date(2027, 7, 1)).realYear).toBe(2027)
  })
})

describe("resolveCalendarYear", () => {
  test("january..june fall into the next calendar year", () => {
    expect(resolveCalendarYear(1, 2026)).toBe(2027)
    expect(resolveCalendarYear(6, 2026)).toBe(2027)
  })

  test("july..december fall into the academic year itself", () => {
    expect(resolveCalendarYear(7, 2026)).toBe(2026)
    expect(resolveCalendarYear(12, 2026)).toBe(2026)
  })
})

describe("getFirstStudyDay", () => {
  test("september 1st", () => {
    const d = getFirstStudyDay(2026)
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(8)
    expect(d.getDate()).toBe(1)
  })

  test("sunday september 1st shifts to september 2nd", () => {
    const d = getFirstStudyDay(2024) // Sept 1st 2024 was a Sunday
    expect(d.getMonth()).toBe(8)
    expect(d.getDate()).toBe(2)
    expect(d.getDay()).toBe(1)
  })
})

describe("getWeekFromDate", () => {
  test("first day of the academic year is week 1", () => {
    expect(getWeekFromDate(new Date(2026, 8, 1))).toBe(1)
    expect(getWeekFromDate(new Date(2026, 8, 1), { year: 2026 })).toBe(1)
  })

  test("second week", () => {
    expect(getWeekFromDate(new Date(2026, 8, 8))).toBe(2)
  })

  test("known mid-year week", () => {
    expect(getWeekFromDate(new Date(2026, 11, 15))).toBe(16)
  })

  test("week before the academic year clamps to 1", () => {
    expect(getWeekFromDate(new Date(2026, 7, 25))).toBe(1)
    expect(
      getWeekFromDate(new Date(2026, 7, 25), { unclamped: true }),
    ).toBeLessThan(1)
  })

  test("dates across the calendar year boundary stay in the same academic year", () => {
    expect(getWeekFromDate(new Date(2027, 0, 1))).toBe(
      getWeekFromDate(new Date(2026, 11, 28)),
    )
  })

  test("explicit year uses that year's first study day", () => {
    expect(getWeekFromDate(new Date(2025, 8, 2), { year: 2025 })).toBe(1)
    expect(
      getWeekFromDate(new Date(2027, 8, 2), { year: 2026, unclamped: true }),
    ).toBeGreaterThan(52)
  })

  test("week 52 of a previous year is resolvable", () => {
    // Week 52 of academic 2025 lands in late August 2026
    expect(getWeekFromDate(new Date(2026, 7, 29), { year: 2025 })).toBe(52)
  })
})

describe("getLessonDate", () => {
  test("week 1 follows the first study day", () => {
    // 2026: first study day is Sept 1st (Tuesday) -> Monday of week 1 is Aug 31st
    expect(getLessonDate(1, 2, 2026).getTime()).toBe(
      new Date(2026, 8, 1).getTime(),
    )
    expect(getLessonDate(1, 1, 2026).getTime()).toBe(
      new Date(2026, 7, 31).getTime(),
    )
    // 2025: first study day is Sept 1st (Monday)
    expect(getLessonDate(1, 1, 2025).getTime()).toBe(
      new Date(2025, 8, 1).getTime(),
    )
  })

  test("defaults to the current academic year", () => {
    expect(getLessonDate(1, 1).getTime()).toBe(
      getLessonDate(1, 1, getAcademicYear().realYear).getTime(),
    )
  })

  test("round-trips with getWeekFromDate across years", () => {
    for (let year = 2024; year <= 2027; year++) {
      for (const week of [1, 2, 16, 40, 52]) {
        for (let weekday = 1; weekday <= 6; weekday++) {
          const date = getLessonDate(week, weekday, year)
          expect(getWeekFromDate(date, { year })).toBe(week)
        }
      }
    }
  })
})

describe("getWeekDateRange", () => {
  test("covers monday..saturday of the week", () => {
    const { begin, end } = getWeekDateRange(1, 2026)
    expect(begin.getTime()).toBe(new Date(2026, 7, 31).getTime())
    expect(end.getDate()).toBe(5)
    expect(end.getMonth()).toBe(8)
    expect(end.getHours()).toBe(23)
  })
})

describe("formatAcademicYear", () => {
  test("formats as start/end", () => {
    expect(formatAcademicYear(2026)).toBe("2026/27")
    expect(formatAcademicYear(2025)).toBe("2025/26")
  })
})
