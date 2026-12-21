-- CreateTable
CREATE TABLE "scorm_usage_records" (
    "id" TEXT NOT NULL,
    "platform_id" TEXT NOT NULL,
    "course_id" INTEGER NOT NULL,
    "course_name" TEXT NOT NULL,
    "scorm_id" INTEGER NOT NULL,
    "scorm_name" TEXT NOT NULL,
    "user_id" INTEGER NOT NULL,
    "username" TEXT NOT NULL DEFAULT '',
    "fullname" TEXT NOT NULL DEFAULT '',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "completion_status" INTEGER,
    "grade" TEXT,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scorm_usage_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scorm_usage_records_platform_id_course_id_idx" ON "scorm_usage_records"("platform_id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "scorm_usage_records_platform_id_scorm_id_user_id_key" ON "scorm_usage_records"("platform_id", "scorm_id", "user_id");

-- AddForeignKey
ALTER TABLE "scorm_usage_records" ADD CONSTRAINT "scorm_usage_records_platform_id_fkey" FOREIGN KEY ("platform_id") REFERENCES "platforms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
