/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/** How long a parsed message stays reusable; long enough for a user to open several attachments in a row. */
export const MESSAGE_CACHE_TTL_MS = 5 * 60 * 1000;

/** Upper bound of cached message sources, so a large mailbox cannot grow the process without limit. */
export const MESSAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;

/** Upper bound of cached messages regardless of their size. */
export const MESSAGE_CACHE_MAX_ENTRIES = 20;

interface CacheEntry<V> {
  value: V;
  size: number;
  expiresAt: number;
}

/**
 * A small TTL + least-recently-used cache bounded by both entry count and total size.
 *
 * Reading a message out of Exmail costs seconds (a 20MB mail took 6.5s), and a message is read again for every
 * attachment and inline image of the same mail, so the parsed result is kept briefly. Bounds matter: parsed messages
 * hold file contents in memory.
 */
export class BoundedCache<V> {
  private readonly entries = new Map<string, CacheEntry<V>>();

  private totalSize = 0;

  constructor(
    private readonly options: { ttlMs?: number; maxBytes?: number; maxEntries?: number; now?: () => number } = {},
  ) {}

  private get now() {
    return this.options.now || Date.now;
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= this.now()) {
      this.delete(key);
      return undefined;
    }
    // Re-insert so the iteration order keeps the most recently used entry last.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, size: number) {
    this.delete(key);
    const maxBytes = this.options.maxBytes ?? MESSAGE_CACHE_MAX_BYTES;
    if (size > maxBytes) {
      return;
    }
    this.entries.set(key, { value, size, expiresAt: this.now() + (this.options.ttlMs ?? MESSAGE_CACHE_TTL_MS) });
    this.totalSize += size;
    this.evict();
  }

  delete(key: string) {
    const entry = this.entries.get(key);
    if (!entry) {
      return;
    }
    this.totalSize -= entry.size;
    this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
    this.totalSize = 0;
  }

  get size() {
    return this.entries.size;
  }

  get bytes() {
    return this.totalSize;
  }

  private evict() {
    const maxEntries = this.options.maxEntries ?? MESSAGE_CACHE_MAX_ENTRIES;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= this.now()) {
        this.delete(key);
      }
    }
    // Map iterates in insertion order, so the first key is the least recently used one.
    while (this.entries.size > maxEntries || this.totalSize > (this.options.maxBytes ?? MESSAGE_CACHE_MAX_BYTES)) {
      const oldest = this.entries.keys().next();
      if (oldest.done) {
        break;
      }
      this.delete(oldest.value);
    }
  }
}
