/*
  Warnings:

  - You are about to drop the `scorm_usage_records` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "scorm_usage_records" DROP CONSTRAINT "scorm_usage_records_platform_id_fkey";

-- DropTable
DROP TABLE "scorm_usage_records";
