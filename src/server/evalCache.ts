import crypto from "crypto";
import Redis from "ioredis";

export type TiebreakerStrategy = "keep_tie" | "weighted_rubric" | "escalate_pro";

export interface CacheStats {
  hits: number;
  misses: number;
  size: number;
  maxSize: number;
  evictions: number;
  hitRatio: number;
  backend: "redis" | "memory";
  redisConnected: boolean;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  createdAt: number;
  accessCount: number;
}

const REDIS_KEY_PREFIX = "verdict_lab:eval:";

export class EvaluationCache {
  private cache: Map<string, CacheEntry<any>> = new Map();
  private maxSize: number;
  private defaultTtlMs: number;
  private hits: number = 0;
  private misses: number = 0;
  private evictions: number = 0;
  private redisClient: Redis | null = null;
  private redisReady: boolean = false;
  private redisUrl: string | undefined;

  constructor(
    maxSize: number = 500,
    defaultTtlMs: number = 60 * 60 * 1000,
    redisUrl: string | undefined = process.env.REDIS_URL
  ) {
    this.maxSize = maxSize;
    this.defaultTtlMs = defaultTtlMs;
    this.configureRedis(redisUrl);
  }

  /**
   * Configures or reconfigures an optional Redis client when REDIS_URL is set.
   * Gracefully falls back to in-memory LRU if Redis is unavailable.
   */
  public configureRedis(redisUrl?: string): void {
    const normalized = typeof redisUrl === "string" ? redisUrl.trim() : "";
    if (!normalized) {
      if (this.redisClient) {
        this.redisClient.disconnect();
        this.redisClient = null;
      }
      this.redisUrl = undefined;
      this.redisReady = false;
      return;
    }

    if (this.redisUrl === normalized && this.redisClient) {
      return;
    }

    if (this.redisClient) {
      this.redisClient.disconnect();
    }

    this.redisUrl = normalized;
    this.redisReady = false;

    const client = new Redis(normalized, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 2000,
      retryStrategy: (times) => (times <= 2 ? 250 : null),
    });

    client.on("ready", () => {
      this.redisReady = true;
    });
    client.on("close", () => {
      this.redisReady = false;
    });
    client.on("error", () => {
      // Silently fall back to in-memory cache when Redis is unreachable
      this.redisReady = false;
    });

    client.connect().catch(() => {
      this.redisReady = false;
    });

    this.redisClient = client;
  }

  /**
   * Generates a deterministic SHA-256 cache key from an evaluation payload.
   */
  public generateKey(payload: {
    variantA: string;
    variantB: string;
    rubric?: Record<string, any>;
    hypothesis?: string;
    models?: string[];
    tiebreakerStrategy?: TiebreakerStrategy;
  }): string {
    const canonicalPayload = {
      variantA: (payload.variantA || "").trim(),
      variantB: (payload.variantB || "").trim(),
      hypothesis: (payload.hypothesis || "").trim(),
      rubric: payload.rubric
        ? Object.keys(payload.rubric)
            .sort()
            .reduce((acc: Record<string, any>, k) => {
              acc[k] = payload.rubric![k];
              return acc;
            }, {})
        : {},
      models: Array.isArray(payload.models) ? [...payload.models].sort() : ["gemini-3.5-flash"],
      tiebreakerStrategy: payload.tiebreakerStrategy || "keep_tie",
    };

    return crypto
      .createHash("sha256")
      .update(JSON.stringify(canonicalPayload))
      .digest("hex");
  }

  /**
   * Synchronous in-memory retrieval.
   */
  public get<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      this.misses++;
      return null;
    }

    entry.accessCount++;
    this.hits++;
    return entry.value as T;
  }

  /**
   * Async retrieval: checks Redis first when connected, falling back to in-memory LRU.
   */
  public async getAsync<T>(key: string): Promise<T | null> {
    if (this.redisClient && this.redisReady) {
      try {
        const raw = await this.redisClient.get(`${REDIS_KEY_PREFIX}${key}`);
        if (raw !== null) {
          this.hits++;
          return JSON.parse(raw) as T;
        }
        this.misses++;
        return null;
      } catch {
        this.redisReady = false;
      }
    }
    return this.get<T>(key);
  }

  /**
   * Synchronous in-memory storage with LRU/age eviction.
   */
  public set<T>(key: string, value: T, ttlMs?: number): void {
    const now = Date.now();
    const expiresAt = now + (ttlMs || this.defaultTtlMs);

    if (this.cache.size >= this.maxSize && !this.cache.has(key)) {
      this.evictOldest();
    }

    this.cache.set(key, {
      value,
      expiresAt,
      createdAt: now,
      accessCount: 0,
    });
  }

  /**
   * Async storage: writes to Redis (with TTL) if connected and updates local LRU store.
   */
  public async setAsync<T>(key: string, value: T, ttlMs?: number): Promise<void> {
    const effectiveTtl = ttlMs || this.defaultTtlMs;
    this.set(key, value, effectiveTtl);

    if (this.redisClient && this.redisReady) {
      try {
        await this.redisClient.set(
          `${REDIS_KEY_PREFIX}${key}`,
          JSON.stringify(value),
          "PX",
          effectiveTtl
        );
      } catch {
        this.redisReady = false;
      }
    }
  }

  /**
   * Synchronously clears all in-memory cache entries and resets counters.
   */
  public clear(): void {
    this.cache.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  /**
   * Clears both Redis namespaced evaluation keys (when connected) and local cache.
   */
  public async clearAsync(): Promise<void> {
    this.clear();
    if (this.redisClient && this.redisReady) {
      try {
        const keys = await this.redisClient.keys(`${REDIS_KEY_PREFIX}*`);
        if (keys.length > 0) {
          await this.redisClient.del(...keys);
        }
      } catch {
        this.redisReady = false;
      }
    }
  }

  /**
   * Returns current synchronous cache telemetry.
   */
  public getStats(): CacheStats {
    const totalRequests = this.hits + this.misses;
    const usingRedis = Boolean(this.redisClient && this.redisReady);
    return {
      hits: this.hits,
      misses: this.misses,
      size: this.cache.size,
      maxSize: this.maxSize,
      evictions: this.evictions,
      hitRatio: totalRequests > 0 ? Number((this.hits / totalRequests).toFixed(4)) : 0,
      backend: usingRedis ? "redis" : "memory",
      redisConnected: usingRedis,
    };
  }

  /**
   * Returns cache telemetry including Redis key count when connected.
   */
  public async getStatsAsync(): Promise<CacheStats> {
    const base = this.getStats();
    if (this.redisClient && this.redisReady) {
      try {
        const keys = await this.redisClient.keys(`${REDIS_KEY_PREFIX}*`);
        return {
          ...base,
          size: keys.length,
          backend: "redis",
          redisConnected: true,
        };
      } catch {
        this.redisReady = false;
      }
    }
    return base;
  }

  private evictOldest(): void {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;

    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt < Date.now()) {
        this.cache.delete(key);
        this.evictions++;
        return;
      }
      if (entry.createdAt < oldestTime) {
        oldestTime = entry.createdAt;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      this.cache.delete(oldestKey);
      this.evictions++;
    }
  }
}

export const evalCache = new EvaluationCache();
