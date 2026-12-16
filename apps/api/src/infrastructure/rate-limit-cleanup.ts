import { prisma } from "./prisma.js";

/** Deletes expired shared rate-limit buckets in bounded batches. */
export async function pruneExpiredRateLimitBuckets(batchSize = 10_000): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ deleted: number }>>`
    WITH expired AS (
      SELECT "key"
      FROM "RateLimitBucket"
      WHERE "expiresAt" < CURRENT_TIMESTAMP
      ORDER BY "expiresAt" ASC
      LIMIT ${batchSize}
    ), removed AS (
      DELETE FROM "RateLimitBucket" bucket
      USING expired
      WHERE bucket."key" = expired."key"
      RETURNING 1
    )
    SELECT COUNT(*)::int AS deleted FROM removed
  `;
  return rows[0]?.deleted ?? 0;
}
