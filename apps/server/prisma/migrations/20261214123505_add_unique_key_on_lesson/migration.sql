/*
  Warnings:

  - A unique constraint covering the columns `[discipline,type,weekNumber,weekday,dayTimeSlot,teacherId]` on the table `Lesson` will be added. If there are existing duplicate values, this will fail.

*/

delete from "Lesson" where "validUntil" < now();
-- CreateIndex
CREATE UNIQUE INDEX "Lesson_discipline_type_weekNumber_weekday_dayTimeSlot_teach_key" ON "Lesson"("discipline", "type", "weekNumber", "weekday", "dayTimeSlot", "teacherId");
