-- AlterTable
ALTER TABLE "platforms" ADD COLUMN     "attendance_report_builder_id" INTEGER,
ADD COLUMN     "attendance_token" TEXT;

-- CreateTable
CREATE TABLE "attendance_itineraries" (
    "id" TEXT NOT NULL,
    "platform_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parent_course_id" INTEGER NOT NULL,
    "entity_name" TEXT,
    "cif" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_itineraries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_courses" (
    "id" TEXT NOT NULL,
    "platform_id" TEXT NOT NULL,
    "moodle_course_id" INTEGER NOT NULL,
    "shortname" TEXT NOT NULL DEFAULT '',
    "fullname" TEXT NOT NULL DEFAULT '',
    "entity_name" TEXT,
    "cif" TEXT,
    "image_source_url" TEXT,
    "start_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "min_minutes" INTEGER NOT NULL DEFAULT 170,
    "global_threshold" INTEGER NOT NULL DEFAULT 80,
    "total_hours" TEXT,
    "schedule_time" TEXT,
    "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "itinerary_id" TEXT,
    "registered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_group_rules" (
    "id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "moodle_group_id" INTEGER NOT NULL,
    "group_name" TEXT NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "schedule_time" TEXT NOT NULL,
    "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "min_minutes_per_day" INTEGER NOT NULL,
    "global_attendance_percent" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_group_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_results" (
    "id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "moodle_user_id" INTEGER NOT NULL,
    "username" TEXT NOT NULL,
    "fullname" TEXT NOT NULL,
    "group_name" TEXT NOT NULL,
    "total_minutes" INTEGER NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_days" (
    "id" TEXT NOT NULL,
    "result_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "first_timestamp" TIMESTAMP(3),
    "last_timestamp" TIMESTAMP(3),
    "events" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "attendance_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_defaults" (
    "id" TEXT NOT NULL,
    "default_entity_name" TEXT NOT NULL DEFAULT 'FORMACIÓN Y MANTENIMIENTO TÉCNICO S.A.',
    "default_cif" TEXT NOT NULL DEFAULT 'A09326513',
    "default_min_minutes" INTEGER NOT NULL DEFAULT 170,
    "default_threshold_percent" INTEGER NOT NULL DEFAULT 80,
    "default_total_hours" TEXT NOT NULL DEFAULT '30H',
    "default_schedule_time" TEXT NOT NULL DEFAULT '09:00 - 14:00',
    "welcome_message_template" TEXT NOT NULL DEFAULT 'Hola! 👋 Bienvenido/a al curso "{{curso}}". Ya estás inscrito/a y puedes comenzar tus actividades. ¡Mucho éxito!',
    "idle_minutes" INTEGER NOT NULL DEFAULT 30,
    "log_window_days" INTEGER NOT NULL DEFAULT 180,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_defaults_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_courses_platform_id_moodle_course_id_key" ON "attendance_courses"("platform_id", "moodle_course_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_group_rules_course_id_moodle_group_id_key" ON "attendance_group_rules"("course_id", "moodle_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_results_course_id_moodle_user_id_key" ON "attendance_results"("course_id", "moodle_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_days_result_id_date_key" ON "attendance_days"("result_id", "date");

-- AddForeignKey
ALTER TABLE "attendance_itineraries" ADD CONSTRAINT "attendance_itineraries_platform_id_fkey" FOREIGN KEY ("platform_id") REFERENCES "platforms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_courses" ADD CONSTRAINT "attendance_courses_platform_id_fkey" FOREIGN KEY ("platform_id") REFERENCES "platforms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_courses" ADD CONSTRAINT "attendance_courses_itinerary_id_fkey" FOREIGN KEY ("itinerary_id") REFERENCES "attendance_itineraries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_group_rules" ADD CONSTRAINT "attendance_group_rules_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "attendance_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_results" ADD CONSTRAINT "attendance_results_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "attendance_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_result_id_fkey" FOREIGN KEY ("result_id") REFERENCES "attendance_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;
