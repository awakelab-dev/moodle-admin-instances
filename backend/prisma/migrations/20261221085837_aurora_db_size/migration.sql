-- AlterTable
ALTER TABLE "platforms" ADD COLUMN     "aurora_database_name" TEXT,
ADD COLUMN     "real_db_gb" DECIMAL(10,2),
ADD COLUMN     "real_db_gb_synced_at" TIMESTAMP(3);
