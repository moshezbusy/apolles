-- Admin's own search (owner decision 2026-12-14, docs/plans/2026-12-14-admin-own-search.md):
-- the searches with every supplier's rates, and the admin search that made each supplier call.

-- AlterTable
ALTER TABLE "SupplierCallLog" ADD COLUMN     "searchRef" TEXT;

-- CreateTable
CREATE TABLE "AdminSearch" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "query" JSONB NOT NULL,
    "suppliers" JSONB NOT NULL,
    "hotelCount" INTEGER NOT NULL,

    CONSTRAINT "AdminSearch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminSearchHotel" (
    "id" TEXT NOT NULL,
    "searchId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "rates" JSONB NOT NULL,

    CONSTRAINT "AdminSearchHotel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdminSearch_createdAt_idx" ON "AdminSearch"("createdAt");

-- CreateIndex
CREATE INDEX "AdminSearchHotel_searchId_position_idx" ON "AdminSearchHotel"("searchId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "AdminSearchHotel_searchId_propertyId_key" ON "AdminSearchHotel"("searchId", "propertyId");

-- CreateIndex
CREATE INDEX "SupplierCallLog_searchRef_idx" ON "SupplierCallLog"("searchRef");

-- AddForeignKey
ALTER TABLE "AdminSearch" ADD CONSTRAINT "AdminSearch_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminSearchHotel" ADD CONSTRAINT "AdminSearchHotel_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "AdminSearch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

