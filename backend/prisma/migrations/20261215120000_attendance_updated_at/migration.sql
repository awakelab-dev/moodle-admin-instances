-- Fecha de último cambio de itinerarios y cursos de Control Asistencia, para
-- la lectura incremental de la API para sistemas (/api/v1). Solo añade.
ALTER TABLE "attendance_itineraries" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "attendance_courses" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
