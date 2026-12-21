-- AlterTable
ALTER TABLE "course_enrollments" ADD COLUMN     "course_completed_at" INTEGER;

-- CreateTable
CREATE TABLE "activity_completions" (
    "id" TEXT NOT NULL,
    "platform_id" TEXT NOT NULL,
    "course_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "activity_id" INTEGER NOT NULL,
    "activity_type" TEXT NOT NULL DEFAULT '',
    "is_completed" BOOLEAN NOT NULL DEFAULT false,
    "completed_at" INTEGER,
    "row_hash" TEXT,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_completions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activity_completions_platform_id_course_id_idx" ON "activity_completions"("platform_id", "course_id");

-- CreateIndex
CREATE INDEX "activity_completions_platform_id_changed_at_idx" ON "activity_completions"("platform_id", "changed_at");

-- CreateIndex
CREATE UNIQUE INDEX "activity_completions_platform_id_course_id_user_id_activity_key" ON "activity_completions"("platform_id", "course_id", "user_id", "activity_id");

-- AddForeignKey
ALTER TABLE "activity_completions" ADD CONSTRAINT "activity_completions_platform_id_fkey" FOREIGN KEY ("platform_id") REFERENCES "platforms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
