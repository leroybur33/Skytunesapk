export interface ApiKeyAttemptResult<T> {
  ok: boolean;
  value?: T;
  status?: number;
  errorText?: string;
  rateLimited?: boolean;
  invalidKey?: boolean;
}

export interface ApiKeyPoolStats {
  totalKeys: number;
  healthyKeys: number;
  cooledDownKeys: number;
}

const DEFAULT_TRANSIENT_COOLDOWN_MS = 60_000;
const DEFAULT_QUOTA_COOLDOWN_MS = 15 * 60_000;
const DEFAULT_INVALID_KEY_COOLDOWN_MS = 24 * 60 * 60_000;

export function parseApiKeyList(...rawInputs: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of rawInputs) {
    if (!raw || typeof raw !== 'string') continue;
    const parts = raw.split(/[\s,;]+/);
    for (const part of parts) {
      const cleaned = part.trim().replace(/^['"]|['"]$/g, '');
      if (!cleaned) continue;
      if (/^MY_[A-Z0-9_]+$/i.test(cleaned)) continue;
      if (cleaned.length < 12) continue;
      if (seen.has(cleaned)) continue;
      seen.add(cleaned);
      result.push(cleaned);
    }
  }

  return result;
}

export function classifyApiKeyError(
  status: number | undefined,
  bodyText = ''
): { rateLimited: boolean; invalidKey: boolean; cooldownMs: number } {
  const lower = bodyText.toLowerCase();

  const invalidKey =
    lower.includes('api_key_invalid') ||
    lower.includes('keyinvalid') ||
    lower.includes('api key not valid') ||
    lower.includes('api key expired') ||
    lower.includes('keyexpired') ||
    status === 401;

  if (invalidKey) {
    return {
      rateLimited: false,
      invalidKey: true,
      cooldownMs: DEFAULT_INVALID_KEY_COOLDOWN_MS,
    };
  }

  const dailyQuota =
    lower.includes('quotaexceeded') ||
    lower.includes('dailylimitexceeded') ||
    lower.includes('downloadquotaexceeded') ||
    lower.includes('sharingratelimitexceeded');

  if (dailyQuota) {
    return {
      rateLimited: true,
      invalidKey: false,
      cooldownMs: DEFAULT_QUOTA_COOLDOWN_MS,
    };
  }

  const rateLimited =
    status === 429 ||
    (status === 403 &&
      (lower.includes('ratelimit') ||
        lower.includes('userratelimitexceeded') ||
        lower.includes('quota') ||
        lower.includes('too many') ||
        lower.includes('limit'))) ||
    lower.includes('userratelimitexceeded') ||
    lower.includes('ratelimitexceeded');

  return {
    rateLimited,
    invalidKey: false,
    cooldownMs: rateLimited ? DEFAULT_TRANSIENT_COOLDOWN_MS : 0,
  };
}

export function isQuotaOrRateLimitResponse(status: number | undefined, bodyText = ''): boolean {
  const info = classifyApiKeyError(status, bodyText);
  return info.rateLimited || info.invalidKey;
}

export class ApiKeyPool {
  private readonly keys: string[];
  private readonly cooldownUntil = new Map<string, number>();
  private cursor = 0;

  constructor(keys: string[]) {
    this.keys = parseApiKeyList(...keys);
  }

  get size(): number {
    return this.keys.length;
  }

  getStats(now = Date.now()): ApiKeyPoolStats {
    let cooledDownKeys = 0;
    for (const key of this.keys) {
      const until = this.cooldownUntil.get(key) ?? 0;
      if (until > now) {
        cooledDownKeys++;
      }
    }
    return {
      totalKeys: this.keys.length,
      healthyKeys: Math.max(0, this.keys.length - cooledDownKeys),
      cooledDownKeys,
    };
  }

  getOrderedKeys(now = Date.now()): string[] {
    if (this.keys.length === 0) return [];
    const total = this.keys.length;
    const start = this.cursor % total;
    this.cursor = (this.cursor + 1) % total;

    const healthy: string[] = [];
    const cooled: Array<{ key: string; until: number }> = [];

    for (let offset = 0; offset < total; offset++) {
      const key = this.keys[(start + offset) % total];
      const until = this.cooldownUntil.get(key) ?? 0;
      if (until <= now) {
        this.cooldownUntil.delete(key);
        healthy.push(key);
      } else {
        cooled.push({ key, until });
      }
    }

    cooled.sort((a, b) => a.until - b.until);
    return [...healthy, ...cooled.map((entry) => entry.key)];
  }

  markRateLimited(key: string, status?: number, bodyText = '', now = Date.now()): number {
    const info = classifyApiKeyError(status, bodyText);
    const duration =
      info.cooldownMs > 0 ? info.cooldownMs : DEFAULT_TRANSIENT_COOLDOWN_MS;
    this.cooldownUntil.set(key, now + duration);
    return duration;
  }

  async runWithFallback<T>(
    executor: (apiKey: string) => Promise<ApiKeyAttemptResult<T>>,
    now = Date.now()
  ): Promise<ApiKeyAttemptResult<T>> {
    const candidates = this.getOrderedKeys(now);
    if (candidates.length === 0) {
      return { ok: false, errorText: 'No API keys configured' };
    }

    let lastResult: ApiKeyAttemptResult<T> = { ok: false, errorText: 'All API keys failed' };

    for (const key of candidates) {
      try {
        const res = await executor(key);
        if (res.ok) {
          return res;
        }
        lastResult = res;
        const classified = classifyApiKeyError(res.status, res.errorText || '');
        if (res.rateLimited || res.invalidKey || classified.rateLimited || classified.invalidKey) {
          this.markRateLimited(key, res.status, res.errorText || '', Date.now());
          continue;
        }
        // For non-quota errors (e.g., 404 Not Found), still stop unless next key could help
        if (res.status === 404) {
          return res;
        }
      } catch (err: unknown) {
        lastResult = {
          ok: false,
          errorText: err instanceof Error ? err.message : 'API key request failed',
        };
      }
    }

    return lastResult;
  }
}

export function createDriveApiKeyPoolFromEnv(
  env: Record<string, string | undefined> = process.env
): ApiKeyPool {
  const keys = parseApiKeyList(
    env.GOOGLE_DRIVE_API_KEYS,
    env.GOOGLE_DRIVE_API_KEY,
    env.FALLBACK_GOOGLE_DRIVE_API_KEYS,
    env.GOOGLE_API_KEYS,
    env.GOOGLE_API_KEY
  );
  return new ApiKeyPool(keys);
}

export function createYouTubeApiKeyPoolFromEnv(
  env: Record<string, string | undefined> = process.env
): ApiKeyPool {
  const keys = parseApiKeyList(
    env.YOUTUBE_API_KEYS,
    env.YOUTUBE_API_KEY,
    env.FALLBACK_YOUTUBE_API_KEYS,
    env.GOOGLE_API_KEYS,
    env.GOOGLE_API_KEY
  );
  return new ApiKeyPool(keys);
}
