-- AlterTable
ALTER TABLE "platforms" ADD COLUMN     "estimated_db_gb" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "infra_cost_rate" (
    "id" TEXT NOT NULL,
    "storage_cost_per_gb_eur" DECIMAL(12,4) NOT NULL,
    "database_cost_per_gb_eur" DECIMAL(12,4) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "infra_cost_rate_pkey" PRIMARY KEY ("id")
);
