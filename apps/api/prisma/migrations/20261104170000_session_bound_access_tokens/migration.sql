-- Bind access JWTs to a specific refresh-token family and invalidate all
-- previously issued access tokens after account-wide security events.
ALTER TABLE "User"
  ADD COLUMN "authVersion" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "RefreshToken_userId_familyId_revokedAt_expiresAt_idx"
  ON "RefreshToken"("userId", "familyId", "revokedAt", "expiresAt");
