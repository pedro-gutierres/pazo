// Mock em memória de Cloudflare KVNamespace para testes unitários e de integração.

interface StoredEntry {
  value: string;
  expiresAt?: number;
  metadata?: unknown;
}

export class MockKVNamespace {
  private readonly store = new Map<string, StoredEntry>();
  public now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  private getActive(key: string): StoredEntry | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== undefined && entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return null;
    }
    return entry;
  }

  async get(key: string, options?: { type?: 'text' | 'json' } | 'text' | 'json'): Promise<any> {
    const entry = this.getActive(key);
    if (!entry) return null;
    const type = typeof options === 'string' ? options : options?.type;
    if (type === 'json') return JSON.parse(entry.value);
    return entry.value;
  }

  async getWithMetadata(
    key: string,
    options?: { type?: 'text' | 'json' } | 'text' | 'json',
  ): Promise<{ value: any; metadata: unknown; cacheStatus: string | null }> {
    const entry = this.getActive(key);
    if (!entry) return { value: null, metadata: null, cacheStatus: null };
    const type = typeof options === 'string' ? options : options?.type;
    return {
      value: type === 'json' ? JSON.parse(entry.value) : entry.value,
      metadata: entry.metadata ?? null,
      cacheStatus: null,
    };
  }

  async put(
    key: string,
    value: string,
    options?: { expiration?: number; expirationTtl?: number; metadata?: unknown },
  ): Promise<void> {
    let expiresAt: number | undefined;
    if (typeof options?.expirationTtl === 'number') {
      expiresAt = this.now() + options.expirationTtl * 1000;
    } else if (typeof options?.expiration === 'number') {
      expiresAt = options.expiration * 1000;
    }
    this.store.set(key, { value, expiresAt, metadata: options?.metadata });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async list(options?: { prefix?: string; limit?: number }): Promise<{
    keys: { name: string; expiration?: number; metadata?: unknown }[];
    list_complete: boolean;
    cacheStatus: string | null;
  }> {
    const keys: { name: string; expiration?: number; metadata?: unknown }[] = [];
    for (const key of this.store.keys()) {
      if (options?.prefix && !key.startsWith(options.prefix)) continue;
      const entry = this.getActive(key);
      if (!entry) continue;
      keys.push({
        name: key,
        ...(entry.expiresAt ? { expiration: Math.floor(entry.expiresAt / 1000) } : {}),
        ...(entry.metadata !== undefined ? { metadata: entry.metadata } : {}),
      });
      if (options?.limit && keys.length >= options.limit) break;
    }
    return { keys, list_complete: true, cacheStatus: null };
  }

  clear(): void {
    this.store.clear();
  }
}
