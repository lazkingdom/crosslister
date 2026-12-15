-- AlterTable
ALTER TABLE "MarketplaceAccount" ADD COLUMN     "autoImport" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastImportAt" TIMESTAMP(3),
ADD COLUMN     "lastImportCount" INTEGER;
