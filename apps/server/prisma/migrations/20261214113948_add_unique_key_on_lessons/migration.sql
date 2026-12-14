/*
  Warnings:

  - A unique constraint covering the columns `[discipline,type,weekNumber,weekday,dayTimeSlot]` on the table `Lesson` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX "Lesson_discipline_type_weekNumber_weekday_dayTimeSlot_key" ON "Lesson"("discipline", "type", "weekNumber", "weekday", "dayTimeSlot");
