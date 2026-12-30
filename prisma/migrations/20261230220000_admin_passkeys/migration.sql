-- Admin sign-in with a fingerprint or face instead of the 6-digit code (owner decision
-- 2026-12-30). A new table and new optional Session columns only: nothing existing is changed.

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "passkeyChallenge" TEXT,
ADD COLUMN     "passkeyExpiresAt" TIMESTAMP(3),
ADD COLUMN     "passkeyPurpose" TEXT,
ADD COLUMN     "passkeyVerified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "AdminPasskey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT[],
    "name" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminPasskey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminPasskey_credentialId_key" ON "AdminPasskey"("credentialId");

-- CreateIndex
CREATE INDEX "AdminPasskey_userId_createdAt_idx" ON "AdminPasskey"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "AdminPasskey" ADD CONSTRAINT "AdminPasskey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
