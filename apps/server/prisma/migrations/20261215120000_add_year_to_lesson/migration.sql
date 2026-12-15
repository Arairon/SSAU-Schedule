-- Add academic year support to lessons.
-- "year" is the SSAU academic year id (realYear - 2011). Default 15 = the
-- academic year that started September 2026, true for the existing dataset.

ALTER TABLE "Lesson" ADD COLUMN "year" INTEGER NOT NULL DEFAULT 15;

-- Backfill from connected weeks (_LessonToWeek: "A" = Lesson.id, "B" = Week.id).
-- Lessons not connected to any week keep the default.
UPDATE "Lesson" AS l
SET "year" = sub.year
FROM (
  SELECT DISTINCT ON (lw."A") lw."A" AS lesson_id, wk."year" AS year
  FROM "_LessonToWeek" lw
  JOIN "Week" wk ON wk."id" = lw."B"
  ORDER BY lw."A", wk."year" DESC
) AS sub
WHERE l."id" = sub.lesson_id;

-- Year is now part of the lesson identity: the same week number in two
-- academic years no longer collides on upsert.
DROP INDEX "public"."Lesson_discipline_type_weekNumber_weekday_dayTimeSlot_teach_key";
CREATE UNIQUE INDEX "Lesson_year_discipline_type_weekNumber_weekday_dayTimeSlot_key" ON "public"."Lesson"("year", "discipline", "type", "weekNumber", "weekday", "dayTimeSlot", "teacherId");

ALTER TABLE "Lesson" ALTER COLUMN "year" DROP DEFAULT;
