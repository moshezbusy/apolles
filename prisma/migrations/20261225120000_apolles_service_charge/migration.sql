-- Apolles service charge per agency (owner decision 2026-12-25,
-- docs/plans/2026-12-25-apolles-service-charge.md): a default for every agency, an agency's own
-- rule, and the charge on each booking. Everything starts at 0: nothing changes until an admin
-- sets a rule (Expedia must approve an addition first, BP5).

-- AlterTable
ALTER TABLE "Agency" ADD COLUMN     "serviceChargeType" "MarkupType",
ADD COLUMN     "serviceChargeValue" INTEGER;

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "previousServiceChargeMinor" INTEGER,
ADD COLUMN     "serviceChargeMinor" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PlatformSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "serviceChargeType" "MarkupType" NOT NULL DEFAULT 'PERCENT',
    "serviceChargeValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("id")
);

-- Never a negative charge, and an agency's rule is both parts or neither.
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_serviceChargeMinor_nonnegative" CHECK ("serviceChargeMinor" >= 0);
ALTER TABLE "PlatformSetting" ADD CONSTRAINT "PlatformSetting_serviceChargeValue_nonnegative" CHECK ("serviceChargeValue" >= 0);
ALTER TABLE "Agency" ADD CONSTRAINT "Agency_serviceCharge_complete" CHECK (("serviceChargeType" IS NULL) = ("serviceChargeValue" IS NULL) AND ("serviceChargeValue" IS NULL OR "serviceChargeValue" >= 0));
