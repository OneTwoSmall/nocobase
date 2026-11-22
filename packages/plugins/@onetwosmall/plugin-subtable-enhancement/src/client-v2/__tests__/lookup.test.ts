/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  applyLookupFill,
  clearLookupFields,
  buildLookupSort,
  collectLookupRecordAppends,
  createAssociationPathMatcher,
  isCrossDataSourceLookup,
  lookupRecord,
  requestList,
  resolveLookupDataSourceKey,
  resolveLookupRecordsByText,
  resolveRecordsByFields,
} from '../utils/lookup';
import type { LookupConfig } from '../utils/types';

const config: LookupConfig = {
  targetCollection: 'materials',
  targetField: 'material_code',
  mappings: [
    { sourceField: 'name', targetColumn: 'materialName' },
    { sourceField: 'specification', targetColumn: 'specification' },
    { sourceField: 'primary_unit.unit_name', targetColumn: 'second_unit_name' },
  ],
  searchFields: ['material_code', 'name', 'specification'],
};

describe('requestList', () => {
  it('requests the list action with params and returns items and meta', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({
        data: { data: [{ id: 1 }], meta: { count: 1, page: 1, pageSize: 10 } },
      }),
    };
    const result = await requestList(api, 'main', 'materials', { page: 1, pageSize: 10 });
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'materials:list', method: 'get', params: { page: 1, pageSize: 10 } }),
    );
    expect(result.items).toEqual([{ id: 1 }]);
    expect(result.meta.count).toBe(1);
  });

  it('adds the X-Data-Source header for non-main data sources', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [], meta: {} } }),
    };
    await requestList(api, 'erp', 'materials', {});
    expect(api.request).toHaveBeenCalledWith(expect.objectContaining({ headers: { 'X-Data-Source': 'erp' } }));
  });
});

describe('lookupRecord', () => {
  it('queries by the target field with equality filter', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({
        data: { data: [{ id: 9, material_code: 'M-001' }], meta: { count: 1 } },
      }),
    };
    const record = await lookupRecord(api, 'main', config, 'M-001');
    expect(record).toEqual({ id: 9, material_code: 'M-001' });
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          filter: JSON.stringify({ material_code: 'M-001' }),
          pageSize: 1,
        }),
      }),
    );
  });

  it('returns null when no record matches', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [], meta: { count: 0 } } }),
    };
    expect(await lookupRecord(api, 'main', config, 'NOPE')).toBeNull();
  });

  it('returns null for missing config or empty value', async () => {
    const api = { request: vi.fn() };
    expect(await lookupRecord(api, 'main', undefined, 'x')).toBeNull();
    expect(await lookupRecord(api, 'main', config, '')).toBeNull();
    expect(api.request).not.toHaveBeenCalled();
  });
});

describe('resolveLookupRecordsByText', () => {
  it('batches a single $in query on the target field and maps matched records', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({
        data: {
          data: [
            { id: 1, material_code: 'M-001', name: '螺栓' },
            { id: 2, material_code: 'M-002', name: '螺母' },
          ],
          meta: {},
        },
      }),
    };
    const map = await resolveLookupRecordsByText(api, 'main', config, ['M-001', 'M-002', 'M-001']);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          filter: JSON.stringify({ material_code: { $in: ['M-001', 'M-002'] } }),
        }),
      }),
    );
    expect(map.get('M-001')).toEqual({ id: 1, material_code: 'M-001', name: '螺栓' });
    expect(map.get('M-002')).toEqual({ id: 2, material_code: 'M-002', name: '螺母' });
    expect(map.has('NOPE')).toBe(false);
  });

  it('falls back to search fields when the target field does not match', async () => {
    const api = {
      request: vi
        .fn()
        .mockResolvedValueOnce({ data: { data: [], meta: {} } })
        .mockResolvedValueOnce({ data: { data: [{ id: 3, material_code: 'M-003', name: '垫圈' }], meta: {} } }),
    };
    const map = await resolveLookupRecordsByText(api, 'main', config, ['垫圈']);
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(api.request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        params: expect.objectContaining({ filter: JSON.stringify({ name: { $in: ['垫圈'] } }) }),
      }),
    );
    expect(map.get('垫圈')).toEqual({ id: 3, material_code: 'M-003', name: '垫圈' });
  });

  it('returns an empty map without querying when config is missing', async () => {
    const api = { request: vi.fn() };
    expect((await resolveLookupRecordsByText(api, 'main', undefined, ['x'])).size).toBe(0);
    expect((await resolveLookupRecordsByText(api, 'main', config, [])).size).toBe(0);
    expect(api.request).not.toHaveBeenCalled();
  });
});

describe('collectLookupRecordAppends & appends forwarding', () => {
  it('derives deduplicated top-level append fields from a lookup config', () => {
    expect(collectLookupRecordAppends(config)).toEqual(['material_code', 'name', 'specification', 'primary_unit']);
  });

  it('requests appends when resolving lookup records', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 1, material_code: 'M-001' }], meta: {} } }),
    };
    await resolveLookupRecordsByText(api, 'main', config, ['M-001']);
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ appends: expect.arrayContaining(['primary_unit']) }),
      }),
    );
  });

  it('returns only the target field when there are no mappings/search fields', () => {
    expect(collectLookupRecordAppends({ targetCollection: 't', targetField: 'code', mappings: [] })).toEqual(['code']);
  });

  it('includes configured display fields in appends', () => {
    expect(
      collectLookupRecordAppends({
        targetCollection: 't',
        targetField: 'code',
        mappings: [],
        displayFields: ['name', 'primary_unit.unit_name'],
      }),
    ).toEqual(['code', 'name', 'primary_unit']);
  });
});

describe('resolveRecordsByFields error isolation', () => {
  it('recovers per token when a whole-chunk query rejects', async () => {
    const api = {
      request: vi
        .fn()
        .mockRejectedValueOnce(new Error('invalid input syntax for type bigint: "A4"'))
        .mockResolvedValueOnce({ data: { data: [{ id: 9, code: 'A' }], meta: {} } })
        .mockResolvedValueOnce({ data: { data: [], meta: {} } }),
    };
    // 整组 $in ['A','B'] 失败 → 逐条降级：'A' 命中、'B' 未命中，不向调用方抛错
    const map = await resolveRecordsByFields(api, 'main', 'materials', ['code'], ['A', 'B']);
    expect(map.get('A')).toEqual({ id: 9, code: 'A' });
    expect(map.has('B')).toBe(false);
    expect(api.request).toHaveBeenCalledTimes(3);
  });
});

describe('applyLookupFill', () => {
  it('fills mapped columns from the record including nested paths', () => {
    const row = { material_code: 'M-001' };
    const record = {
      material_code: 'M-001',
      name: '螺栓',
      specification: 'M8',
      primary_unit: { unit_name: '个' },
    };
    const filled = applyLookupFill(row, config, record);
    expect(filled).toMatchObject({
      material_code: 'M-001',
      materialName: '螺栓',
      specification: 'M8',
      second_unit_name: '个',
    });
  });

  it('keeps the original row object untouched', () => {
    const row: Record<string, any> = { material_code: 'M-001' };
    applyLookupFill(row, config, { name: 'x' });
    expect(row.materialName).toBeUndefined();
  });
});

describe('clearLookupFields', () => {
  it('clears mapped columns', () => {
    const row = { material_code: 'M-001', materialName: '螺栓', specification: 'M8' };
    const cleared = clearLookupFields(row, config);
    expect(cleared.materialName).toBeUndefined();
    expect(cleared.specification).toBeUndefined();
    expect(cleared.material_code).toBe('M-001');
  });
});

describe('resolveLookupDataSourceKey / isCrossDataSourceLookup', () => {
  it('falls back to the owner data source when the config has no target data source', () => {
    expect(resolveLookupDataSourceKey(config, 'main')).toBe('main');
    expect(resolveLookupDataSourceKey(undefined, 'main')).toBe('main');
  });

  it('prefers the configured target data source', () => {
    const external = { ...config, targetDataSourceKey: 'erp' };
    expect(resolveLookupDataSourceKey(external, 'main')).toBe('erp');
    expect(isCrossDataSourceLookup(external, 'main')).toBe(true);
    expect(isCrossDataSourceLookup({ ...config, targetDataSourceKey: 'main' }, 'main')).toBe(false);
    expect(isCrossDataSourceLookup(config, 'main')).toBe(false);
  });

  it('queries the configured external data source with the X-Data-Source header', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 1 }], meta: {} } }),
    };
    await lookupRecord(api, 'main', { ...config, targetDataSourceKey: 'erp' }, 'M-001');
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'materials:list', headers: { 'X-Data-Source': 'erp' } }),
    );
  });
});

describe('applyLookupFill 类型归一', () => {
  it('coerces numeric and boolean values to the target column interface', () => {
    const lookup: LookupConfig = {
      targetCollection: 'materials',
      targetField: 'material_code',
      mappings: [
        { sourceField: 'qty', targetColumn: 'quantity' },
        { sourceField: 'active', targetColumn: 'enabled' },
        { sourceField: 'name', targetColumn: 'materialName' },
      ],
    };
    const columns = [
      { dataIndex: 'quantity', field: { interface: 'integer' } },
      { dataIndex: 'enabled', field: { interface: 'checkbox' } },
      { dataIndex: 'materialName', field: { interface: 'input' } },
    ] as any;
    const filled = applyLookupFill({}, lookup, { qty: '12', active: '0', name: 5 }, columns);
    expect(filled).toEqual({ quantity: 12, enabled: false, materialName: 5 });
  });
});

describe('collectLookupRecordAppends 关联过滤', () => {
  it('keeps only association paths when a matcher is provided', () => {
    expect(
      collectLookupRecordAppends(
        {
          targetCollection: 't',
          targetField: 'code',
          mappings: [{ sourceField: 'name', targetColumn: 'name2' }],
          displayFields: ['name', 'primary_unit.unit_name'],
        },
        (top) => top === 'primary_unit',
      ),
    ).toEqual(['primary_unit']);
  });

  it('createAssociationPathMatcher only matches association fields', () => {
    const collection = {
      getField: (name: string) => (name === 'primary_unit' ? { targetCollection: { name: 'units' } } : { name }),
    };
    const isAssociation = createAssociationPathMatcher(collection);
    expect(isAssociation('primary_unit')).toBe(true);
    expect(isAssociation('name')).toBe(false);
    expect(createAssociationPathMatcher(undefined)('any')).toBe(false);
  });

  it('forwards the matcher to the batch resolve request', async () => {
    const api = { request: vi.fn().mockResolvedValue({ data: { data: [], meta: {} } }) };
    await resolveLookupRecordsByText(
      api,
      'main',
      {
        targetCollection: 'materials',
        targetField: 'material_code',
        mappings: [],
        displayFields: ['name', 'primary_unit'],
      },
      ['M-001'],
      (top) => top === 'primary_unit',
    );
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ appends: ['primary_unit'] }) }),
    );
  });
});

describe('buildLookupSort', () => {
  const cfg: LookupConfig = { targetCollection: 't', targetField: 'code', mappings: [] };

  it('prefers the filter target key, then falls back to the match field', () => {
    expect(buildLookupSort(cfg, 'id')).toEqual(['id']);
    expect(buildLookupSort(cfg, ['a', 'b'])).toEqual(['a']);
    expect(buildLookupSort(cfg)).toEqual(['code']);
    expect(buildLookupSort(undefined)).toEqual([]);
  });

  it('sends a sort with single-record lookups so pagination stays valid', async () => {
    const api = { request: vi.fn().mockResolvedValue({ data: { data: [], meta: {} } }) };
    await lookupRecord(api, 'main', cfg, 'A1');
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ sort: ['code'] }) }),
    );
  });
});

describe('lookupRecord 搜索字段兜底', () => {
  it('falls back to search fields when the match field misses', async () => {
    const api = {
      request: vi
        .fn()
        .mockResolvedValueOnce({ data: { data: [], meta: {} } })
        .mockResolvedValueOnce({ data: { data: [{ id: 2, name: '王爱玲' }], meta: {} } }),
    };
    const record = await lookupRecord(
      api,
      'main',
      { targetCollection: 't', targetField: 'code', mappings: [], searchFields: ['name'] },
      '王爱玲',
    );
    expect(record).toEqual({ id: 2, name: '王爱玲' });
    expect(api.request).toHaveBeenCalledTimes(2);
  });
});
