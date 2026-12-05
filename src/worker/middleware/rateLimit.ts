export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export async function checkRateLimit(
  db: D1Database,
  bucketKey: string,
  limit: number,
  windowMs: number,
  nowMs = Date.now(),
): Promise<RateLimitResult> {
  const row = await db
    .prepare('SELECT window_start_ms, count FROM rate_limits WHERE bucket_key = ?')
    .bind(bucketKey)
    .first<{ window_start_ms: number; count: number }>();

  if (!row || nowMs - row.window_start_ms >= windowMs) {
    await db
      .prepare(
        `INSERT INTO rate_limits (bucket_key, window_start_ms, count)
         VALUES (?, ?, 1)
         ON CONFLICT(bucket_key) DO UPDATE SET window_start_ms = excluded.window_start_ms, count = 1`,
      )
      .bind(bucketKey, nowMs)
      .run();
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (row.count >= limit) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((row.window_start_ms + windowMs - nowMs) / 1000),
    );
    return { allowed: false, retryAfterSeconds };
  }

  await db
    .prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket_key = ?')
    .bind(bucketKey)
    .run();

  return { allowed: true, retryAfterSeconds: 0 };
}

export async function peekRateLimit(
  db: D1Database,
  bucketKey: string,
  limit: number,
  windowMs: number,
  nowMs = Date.now(),
): Promise<RateLimitResult> {
  const row = await db
    .prepare('SELECT window_start_ms, count FROM rate_limits WHERE bucket_key = ?')
    .bind(bucketKey)
    .first<{ window_start_ms: number; count: number }>();

  if (!row || nowMs - row.window_start_ms >= windowMs || row.count < limit) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const retryAfterSeconds = Math.max(1, Math.ceil((row.window_start_ms + windowMs - nowMs) / 1000));
  return { allowed: false, retryAfterSeconds };
}

export async function resetRateLimit(db: D1Database, bucketKey: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE bucket_key = ?').bind(bucketKey).run();
}
