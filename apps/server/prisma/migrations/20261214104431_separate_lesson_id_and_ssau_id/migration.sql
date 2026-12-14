/*
  Warnings:

  - A unique constraint covering the columns `[ssauId]` on the table `Lesson` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
CREATE SEQUENCE lesson_id_seq;
ALTER TABLE "Lesson" ADD COLUMN     "ssauId" INTEGER,
ALTER COLUMN "id" SET DEFAULT nextval('lesson_id_seq');
ALTER SEQUENCE lesson_id_seq OWNED BY "Lesson"."id";

-- Preserve the existing SSAU IDs, then assign fresh primary keys.
UPDATE "Lesson" SET "ssauId" = "id";
UPDATE "Lesson" SET "id" = -"id";
UPDATE "Lesson" SET "id" = nextval('lesson_id_seq');

-- CreateIndex
CREATE UNIQUE INDEX "Lesson_ssauId_key" ON "Lesson"("ssauId");
