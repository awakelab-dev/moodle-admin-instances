-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuthRole" ADD VALUE 'attendance_admin';
ALTER TYPE "AuthRole" ADD VALUE 'attendance_user';

-- CreateTable
CREATE TABLE "attendance_user_itinerary_access" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "itinerary_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_user_itinerary_access_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_user_itinerary_access_user_id_itinerary_id_key" ON "attendance_user_itinerary_access"("user_id", "itinerary_id");

-- AddForeignKey
ALTER TABLE "attendance_user_itinerary_access" ADD CONSTRAINT "attendance_user_itinerary_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_user_itinerary_access" ADD CONSTRAINT "attendance_user_itinerary_access_itinerary_id_fkey" FOREIGN KEY ("itinerary_id") REFERENCES "attendance_itineraries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
