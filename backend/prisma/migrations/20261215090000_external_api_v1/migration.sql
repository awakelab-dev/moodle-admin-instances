-- API para sistemas (/api/v1): codigo estable por plataforma, idnumber de
-- cursos y usuarios, huella + fecha de cambio para la lectura incremental y
-- tabla de clientes con su clave. Solo anade: no borra ni cambia datos.

-- Plataformas: codigo corto y estable, sacado del slug (recortado a 32).
ALTER TABLE "platforms" ADD COLUMN "code" TEXT;
UPDATE "platforms" SET "code" = regexp_replace(left(lower("slug"), 32), '[-_]+$', '');
ALTER TABLE "platforms" ALTER COLUMN "code" SET NOT NULL;
CREATE UNIQUE INDEX "platforms_code_key" ON "platforms"("code");

-- Cursos
ALTER TABLE "courses" ADD COLUMN "idnumber" TEXT NOT NULL DEFAULT '',
ADD COLUMN "row_hash" TEXT,
ADD COLUMN "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "courses_platform_id_changed_at_idx" ON "courses"("platform_id", "changed_at");

-- Usuarios
ALTER TABLE "moodle_users" ADD COLUMN "idnumber" TEXT NOT NULL DEFAULT '';

-- Matriculas
ALTER TABLE "course_enrollments" ADD COLUMN "user_idnumber" TEXT NOT NULL DEFAULT '',
ADD COLUMN "row_hash" TEXT,
ADD COLUMN "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "course_enrollments_platform_id_changed_at_idx" ON "course_enrollments"("platform_id", "changed_at");

-- Clientes de la API para sistemas
CREATE TABLE "api_clients" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "platform_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "anonymize" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "api_clients_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "api_clients_name_key" ON "api_clients"("name");
CREATE UNIQUE INDEX "api_clients_key_prefix_key" ON "api_clients"("key_prefix");
