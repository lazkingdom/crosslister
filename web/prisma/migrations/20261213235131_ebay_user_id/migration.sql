-- AlterTable
ALTER TABLE "MarketplaceAccount" ADD COLUMN     "externalUserId" TEXT;

-- CreateIndex
CREATE INDEX "MarketplaceAccount_marketplace_externalUserId_idx" ON "MarketplaceAccount"("marketplace", "externalUserId");
