-- The guests' nationality of a recent search (owner decision 2026-12-03). Null on older rows.
ALTER TABLE "RecentSearch" ADD COLUMN "nationality" TEXT;
