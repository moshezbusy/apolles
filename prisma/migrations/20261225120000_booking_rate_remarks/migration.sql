-- TBO, the third supplier (owner decision 2026-12-25, docs/decisions/2026-12-25-tbo-third-supplier.md):
-- the final rate conditions the agent sees before booking.

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "rateRemarks" TEXT[] DEFAULT ARRAY[]::TEXT[];
