-- Bookings list (owner decision 2026-12-08): "free cancellation ends in 48 hours / 7 days" and the
-- sort by the nearest free-cancellation deadline, always within one agency.
CREATE INDEX "Booking_agencyId_freeCancelEndsAt_idx" ON "Booking"("agencyId", "freeCancelEndsAt");
