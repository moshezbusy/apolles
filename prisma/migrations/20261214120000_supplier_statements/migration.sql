-- The monthly reconciliation (owner decision 2026-12-14): the supplier invoices the admin uploads,
-- and indexes for the report (a month's charges and refunds; one booking's to date; the itinerary).
-- CreateTable
CREATE TABLE "SupplierStatement" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierStatement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierStatementLine" (
    "id" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "bookingId" TEXT,

    CONSTRAINT "SupplierStatementLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplierStatement_supplier_month_idx" ON "SupplierStatement"("supplier", "month");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierStatement_month_supplier_key" ON "SupplierStatement"("month", "supplier");

-- CreateIndex
CREATE INDEX "SupplierStatementLine_statementId_idx" ON "SupplierStatementLine"("statementId");

-- CreateIndex
CREATE INDEX "SupplierStatementLine_bookingId_idx" ON "SupplierStatementLine"("bookingId");

-- CreateIndex
CREATE INDEX "LedgerEntry_type_createdAt_idx" ON "LedgerEntry"("type", "createdAt");

-- CreateIndex
CREATE INDEX "LedgerEntry_bookingRef_idx" ON "LedgerEntry"("bookingRef");

-- CreateIndex
CREATE INDEX "Booking_supplierItineraryId_idx" ON "Booking"("supplierItineraryId");

-- AddForeignKey
ALTER TABLE "SupplierStatement" ADD CONSTRAINT "SupplierStatement_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierStatementLine" ADD CONSTRAINT "SupplierStatementLine_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "SupplierStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

