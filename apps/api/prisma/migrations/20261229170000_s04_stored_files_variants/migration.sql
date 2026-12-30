-- CreateEnum
CREATE TYPE "StoredFileStatus" AS ENUM ('PENDING', 'READY', 'FAILED', 'DELETING', 'DELETED');

-- CreateEnum
CREATE TYPE "FileVariantType" AS ENUM ('ORIGINAL', 'OPTIMIZED', 'THUMBNAIL', 'PREVIEW');

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "original_filename" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "extension" TEXT NOT NULL,
    "original_size_bytes" BIGINT NOT NULL,
    "stored_size_bytes" BIGINT NOT NULL DEFAULT 0,
    "original_sha256" TEXT NOT NULL,
    "stored_sha256" TEXT,
    "storage_provider" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "external_module" TEXT,
    "external_entity_type" TEXT,
    "external_entity_id" TEXT,
    "metadata" JSONB,
    "status" "StoredFileStatus" NOT NULL DEFAULT 'PENDING',
    "visibility" "StorageVisibility" NOT NULL DEFAULT 'PRIVATE',
    "idempotency_key" TEXT,
    "created_by_user_id" UUID,
    "created_by_api_key_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_variants" (
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "variant_type" "FileVariantType" NOT NULL,
    "mime_type" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "sha256" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "quality" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_variants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_object_key_key" ON "stored_files"("object_key");

-- CreateIndex
CREATE INDEX "stored_files_project_id_status_idx" ON "stored_files"("project_id", "status");

-- CreateIndex
CREATE INDEX "stored_files_project_id_created_at_idx" ON "stored_files"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "stored_files_project_id_category_idx" ON "stored_files"("project_id", "category");

-- CreateIndex
CREATE INDEX "stored_files_project_id_mime_type_idx" ON "stored_files"("project_id", "mime_type");

-- CreateIndex
CREATE INDEX "stored_files_project_id_external_module_external_entity_typ_idx" ON "stored_files"("project_id", "external_module", "external_entity_type", "external_entity_id");

-- CreateIndex
CREATE INDEX "stored_files_project_id_original_sha256_idx" ON "stored_files"("project_id", "original_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_project_id_idempotency_key_key" ON "stored_files"("project_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "file_variants_object_key_key" ON "file_variants"("object_key");

-- CreateIndex
CREATE INDEX "file_variants_file_id_idx" ON "file_variants"("file_id");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_created_by_api_key_id_fkey" FOREIGN KEY ("created_by_api_key_id") REFERENCES "api_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_variants" ADD CONSTRAINT "file_variants_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;
