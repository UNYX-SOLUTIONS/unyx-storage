-- CreateEnum
CREATE TYPE "OptimizationStatus" AS ENUM ('NOT_REQUIRED', 'OPTIMIZED', 'SKIPPED_NO_BENEFIT', 'FALLBACK_ORIGINAL', 'FAILED');

-- CreateEnum
CREATE TYPE "PrimaryRepresentationType" AS ENUM ('ORIGINAL', 'OPTIMIZED');

-- CreateEnum
CREATE TYPE "RetentionPolicy" AS ENUM ('OPTIMIZED_ONLY', 'KEEP_ORIGINAL', 'ORIGINAL_ONLY');

-- AlterTable
ALTER TABLE "stored_files" ADD COLUMN     "optimization_error" TEXT,
ADD COLUMN     "optimization_profile" TEXT NOT NULL DEFAULT 'original',
ADD COLUMN     "optimization_status" "OptimizationStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
ADD COLUMN     "original_extension" TEXT,
ADD COLUMN     "original_height" INTEGER,
ADD COLUMN     "original_mime_type" TEXT,
ADD COLUMN     "original_retained" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "original_width" INTEGER,
ADD COLUMN     "primary_representation" "PrimaryRepresentationType" NOT NULL DEFAULT 'ORIGINAL',
ADD COLUMN     "processing_time_ms" INTEGER,
ADD COLUMN     "retention_policy" "RetentionPolicy" NOT NULL DEFAULT 'ORIGINAL_ONLY',
ADD COLUMN     "stored_height" INTEGER,
ADD COLUMN     "stored_physical_bytes" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "stored_width" INTEGER;

-- Backfill compatible with S04 records (original == stored, no optimization)
UPDATE "stored_files"
SET
  "original_extension" = "extension",
  "original_mime_type" = "mime_type",
  "stored_physical_bytes" = "stored_size_bytes",
  "optimization_profile" = 'original',
  "retention_policy" = 'ORIGINAL_ONLY',
  "primary_representation" = 'ORIGINAL',
  "optimization_status" = 'NOT_REQUIRED',
  "original_retained" = true,
  "optimization_error" = NULL,
  "processing_time_ms" = NULL
WHERE "original_mime_type" IS NULL OR "original_extension" IS NULL;

ALTER TABLE "stored_files"
  ALTER COLUMN "original_extension" SET NOT NULL,
  ALTER COLUMN "original_mime_type" SET NOT NULL;

-- CreateIndex
CREATE INDEX "stored_files_project_id_optimization_status_idx" ON "stored_files"("project_id", "optimization_status");
