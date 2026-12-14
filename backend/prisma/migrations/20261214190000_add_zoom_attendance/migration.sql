-- AlterTable
ALTER TABLE "platforms" ADD COLUMN     "attendance_error" TEXT,
ADD COLUMN     "attendance_status" TEXT,
ADD COLUMN     "attendance_synced_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "zoom_sessions" (
    "id" TEXT NOT NULL,
    "platform_id" TEXT NOT NULL,
    "moodle_session_id" INTEGER NOT NULL,
    "course_id" INTEGER NOT NULL,
    "cm_id" INTEGER NOT NULL,
    "zoom_id" INTEGER NOT NULL,
    "activity_name" TEXT NOT NULL DEFAULT '',
    "meeting_id" TEXT NOT NULL DEFAULT '',
    "uuid" TEXT NOT NULL DEFAULT '',
    "topic" TEXT NOT NULL DEFAULT '',
    "webinar" BOOLEAN NOT NULL DEFAULT false,
    "start_time" TIMESTAMP(3) NOT NULL,
    "end_time" TIMESTAMP(3) NOT NULL,
    "duration_minutes" INTEGER NOT NULL DEFAULT 0,
    "total_minutes" INTEGER NOT NULL DEFAULT 0,
    "participants_count" INTEGER NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "zoom_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zoom_participants" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "platform_id" TEXT NOT NULL,
    "moodle_row_id" INTEGER NOT NULL,
    "user_id" INTEGER,
    "zoom_user_id" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "join_time" TIMESTAMP(3) NOT NULL,
    "leave_time" TIMESTAMP(3) NOT NULL,
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "zoom_participants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "zoom_sessions_platform_id_course_id_idx" ON "zoom_sessions"("platform_id", "course_id");

-- CreateIndex
CREATE INDEX "zoom_sessions_platform_id_start_time_idx" ON "zoom_sessions"("platform_id", "start_time");

-- CreateIndex
CREATE UNIQUE INDEX "zoom_sessions_platform_id_moodle_session_id_key" ON "zoom_sessions"("platform_id", "moodle_session_id");

-- CreateIndex
CREATE INDEX "zoom_participants_session_id_idx" ON "zoom_participants"("session_id");

-- CreateIndex
CREATE INDEX "zoom_participants_platform_id_user_id_idx" ON "zoom_participants"("platform_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "zoom_participants_platform_id_moodle_row_id_key" ON "zoom_participants"("platform_id", "moodle_row_id");

-- AddForeignKey
ALTER TABLE "zoom_sessions" ADD CONSTRAINT "zoom_sessions_platform_id_fkey" FOREIGN KEY ("platform_id") REFERENCES "platforms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zoom_participants" ADD CONSTRAINT "zoom_participants_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "zoom_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
