/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { BoundedCache } from '../message-cache';

function createCache(now: { value: number }, options: { ttlMs?: number; maxBytes?: number; maxEntries?: number } = {}) {
  return new BoundedCache<string>({ now: () => now.value, ...options });
}

describe('BoundedCache', () => {
  it('serves an entry until its ttl expires', () => {
    const now = { value: 1000 };
    const cache = createCache(now, { ttlMs: 500 });

    cache.set('a', 'value', 10);
    expect(cache.get('a')).toBe('value');

    now.value = 1499;
    expect(cache.get('a')).toBe('value');

    now.value = 1500;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('drops the least recently used entry when the byte budget is exceeded', () => {
    const now = { value: 0 };
    const cache = createCache(now, { maxBytes: 30 });

    cache.set('a', 'A', 10);
    cache.set('b', 'B', 10);
    cache.set('c', 'C', 10);
    // Touching `a` makes `b` the least recently used one.
    expect(cache.get('a')).toBe('A');

    cache.set('d', 'D', 10);

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('A');
    expect(cache.bytes).toBe(30);
  });

  it('caps the number of entries', () => {
    const now = { value: 0 };
    const cache = createCache(now, { maxEntries: 2 });

    cache.set('a', 'A', 1);
    cache.set('b', 'B', 1);
    cache.set('c', 'C', 1);

    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBeUndefined();
  });

  it('refuses an entry larger than the whole budget', () => {
    const now = { value: 0 };
    const cache = createCache(now, { maxBytes: 20 });

    cache.set('huge', 'H', 21);

    expect(cache.get('huge')).toBeUndefined();
    expect(cache.bytes).toBe(0);
  });

  it('replacing a key does not double count its size', () => {
    const now = { value: 0 };
    const cache = createCache(now, { maxBytes: 100 });

    cache.set('a', 'first', 10);
    cache.set('a', 'second', 15);

    expect(cache.get('a')).toBe('second');
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(15);
  });
});
