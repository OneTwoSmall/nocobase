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
  collectAssociationPasteTexts,
  collectBelongsToColumnIndexes,
  collectLookupPasteTexts,
  fetchAssociationRecordById,
  getAssociationColumnMeta,
  isBelongsToAssociationColumn,
  resolveAssociationLookupFill,
  resolveAssociationRecordsByText,
  resolveAssociationTargetRecord,
  toAssociationCellValue,
  wrapAssociationLookupFill,
} from '../utils/association';
import { applyPasteMatrix, convertCellValue } from '../utils/paste';
import { createRow, type EnhancedColumnConfig } from '../utils/types';

const targetCollectionFields: Record<string, any> = {
  name: { name: 'name', interface: 'input', type: 'string' },
  id: { name: 'id', interface: 'integer', type: 'bigInt' },
  code: { name: 'code', interface: 'input', type: 'string' },
};
const m2oField: any = {
  interface: 'm2o',
  type: 'belongsTo',
  target: 'categories',
  targetCollectionTitleFieldName: 'name',
  targetCollection: {
    filterTargetKey: 'id',
    getField: (name: string) => targetCollectionFields[name],
  },
  collection: { dataSourceKey: 'main' },
};
const m2oColumn: EnhancedColumnConfig = { dataIndex: 'category', field: m2oField };

describe('isBelongsToAssociationColumn', () => {
  it('detects belongsTo single association columns only', () => {
    expect(isBelongsToAssociationColumn(m2oColumn)).toBe(true);
    expect(isBelongsToAssociationColumn({ dataIndex: 'x', field: { interface: 'obo', target: 'a' } })).toBe(true);
    expect(isBelongsToAssociationColumn({ dataIndex: 'x', field: { interface: 'o2m', target: 'a' } })).toBe(false);
    expect(isBelongsToAssociationColumn({ dataIndex: 'x', field: { interface: 'oho', target: 'a' } })).toBe(false);
    expect(
      isBelongsToAssociationColumn({
        dataIndex: 'x',
        field: { interface: 'm2o', target: 'a' },
        lookup: { targetCollection: 'a', targetField: 'id', mappings: [] },
      }),
    ).toBe(true);
    expect(
      isBelongsToAssociationColumn({ dataIndex: 'x', field: { interface: 'm2o', target: 'a' }, formula: 'a' }),
    ).toBe(false);
    expect(isBelongsToAssociationColumn({ dataIndex: 'x', field: { interface: 'select' } })).toBe(false);
  });
});

describe('getAssociationColumnMeta', () => {
  it('resolves the title field and data source of the target collection', () => {
    const meta = getAssociationColumnMeta(m2oColumn);
    expect(meta).toEqual({
      dataIndex: 'category',
      collectionName: 'categories',
      titleField: 'name',
      idField: 'id',
      dataSourceKey: 'main',
    });
  });

  it('falls back to the target filterTargetKey when no title field is configured', () => {
    const col: EnhancedColumnConfig = {
      dataIndex: 'category',
      field: { interface: 'm2o', target: 'categories', targetCollection: { filterTargetKey: 'id' } },
    };
    expect(getAssociationColumnMeta(col)?.titleField).toBe('id');
  });

  it('prefers the currently displayed column field over the collection title field', () => {
    const col: EnhancedColumnConfig = { dataIndex: 'category', titleField: 'code', field: m2oField };
    expect(getAssociationColumnMeta(col)?.titleField).toBe('code');
  });

  it('skips columns without a usable title field or target', () => {
    const noTarget: EnhancedColumnConfig = { dataIndex: 'category', field: { interface: 'm2o' } };
    expect(getAssociationColumnMeta(noTarget)).toBeNull();
    const composite: EnhancedColumnConfig = {
      dataIndex: 'category',
      field: { interface: 'm2o', target: 'categories', targetCollection: { filterTargetKey: ['a', 'b'] } },
    };
    expect(getAssociationColumnMeta(composite)).toBeNull();
  });
});

describe('toAssociationCellValue / wrapAssociationLookupFill (关联列回填包装)', () => {
  it('wraps a scalar id into a target-record object', () => {
    expect(toAssociationCellValue(m2oField, 5)).toEqual({ id: 5 });
    expect(toAssociationCellValue(m2oField, 'cat-1')).toEqual({ id: 'cat-1' });
    expect(toAssociationCellValue(m2oField, null)).toBeNull();
    expect(toAssociationCellValue(m2oField, undefined)).toBeUndefined();
  });

  it('keeps object values untouched', () => {
    const record = { id: 5, name: '分类A' };
    expect(toAssociationCellValue(m2oField, record)).toBe(record);
  });

  it('uses a custom targetKey when configured', () => {
    const field = { ...m2oField, targetKey: 'code' };
    expect(toAssociationCellValue(field, 'c1')).toEqual({ code: 'c1' });
  });

  it('wraps association mapping targets during lookup fill', () => {
    const textColumn: EnhancedColumnConfig = { dataIndex: 'note', field: { interface: 'input' } };
    const indexes = collectBelongsToColumnIndexes([m2oColumn, textColumn]);
    expect(indexes.has('category')).toBe(true);
    expect(indexes.has('note')).toBe(false);

    const lookup = {
      targetCollection: 'materials',
      targetField: 'material_code',
      mappings: [
        { sourceField: 'categoryId', targetColumn: 'category' },
        { sourceField: 'name', targetColumn: 'note' },
      ],
    };
    const row = { material_code: 'M-001' };
    const record = { material_code: 'M-001', categoryId: 9, name: '螺栓' };
    const filled = wrapAssociationLookupFill(row, lookup, record, [m2oColumn, textColumn], indexes);
    expect(filled.category).toEqual({ id: 9 });
    expect(filled.note).toBe('螺栓');
  });
});

describe('resolveAssociationTargetRecord (关联目标列标量解析)', () => {
  it('matches the text title field with a string value', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 1, name: '分类A' }], meta: {} } }),
    };
    const record = await resolveAssociationTargetRecord(api, 'main', m2oField, '分类A');
    expect(record).toEqual({ id: 1, name: '分类A' });
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'categories:list',
        params: expect.objectContaining({
          page: 1,
          pageSize: 1,
          filter: JSON.stringify({ name: '分类A' }),
        }),
      }),
    );
  });

  it('matches a numeric value against both the text title and the bigint key with correct types', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 9, name: '分类9' }], meta: {} } }),
    };
    await resolveAssociationTargetRecord(api, 'main', m2oField, 9);
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          filter: JSON.stringify({ $or: [{ name: '9' }, { id: 9 }] }),
        }),
      }),
    );
  });

  it('skips numeric fields for non-numeric values (no bigint type error)', async () => {
    const api = { request: vi.fn().mockResolvedValue({ data: { data: [], meta: {} } }) };
    await resolveAssociationTargetRecord(api, 'main', m2oField, 'KG');
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ filter: JSON.stringify({ name: 'KG' }) }),
      }),
    );
  });

  it('supports a non-primary-key association key', async () => {
    const field = { ...m2oField, targetKey: 'code', targetCollectionTitleFieldName: undefined };
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 3, code: 'KG' }], meta: {} } }),
    };
    const record = await resolveAssociationTargetRecord(api, 'main', field, 'KG');
    expect(record).toEqual({ id: 3, code: 'KG' });
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ filter: JSON.stringify({ code: 'KG' }) }),
      }),
    );
  });

  it('returns null without querying for objects, empty values or missing api/target', async () => {
    const api = { request: vi.fn() };
    expect(await resolveAssociationTargetRecord(api, 'main', m2oField, { id: 1 })).toBeNull();
    expect(await resolveAssociationTargetRecord(api, 'main', m2oField, null)).toBeNull();
    expect(await resolveAssociationTargetRecord(undefined, 'main', m2oField, 'x')).toBeNull();
    expect(await resolveAssociationTargetRecord(api, 'main', { interface: 'm2o' }, 'x')).toBeNull();
    expect(api.request).not.toHaveBeenCalled();
  });

  it('returns null when nothing matches', async () => {
    const api = { request: vi.fn().mockResolvedValue({ data: { data: [], meta: {} } }) };
    expect(await resolveAssociationTargetRecord(api, 'main', m2oField, 'NOPE')).toBeNull();
  });
});

describe('resolveAssociationLookupFill (关联目标列回填解析)', () => {
  const textColumn: EnhancedColumnConfig = { dataIndex: 'note', field: { interface: 'input' } };
  const lookup = {
    targetCollection: 'materials',
    targetField: 'material_code',
    mappings: [
      { sourceField: 'categoryId', targetColumn: 'category' },
      { sourceField: 'name', targetColumn: 'note' },
    ],
  };
  const columns = [m2oColumn, textColumn];
  const indexes = collectBelongsToColumnIndexes(columns);

  it('replaces the scalar with the resolved record and keeps scalar mappings', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 9, name: '分类A' }], meta: {} } }),
    };
    const row = { material_code: 'M-001' };
    const record = { material_code: 'M-001', categoryId: 9, name: '螺栓' };
    const filled = await resolveAssociationLookupFill(api, 'main', row, lookup, record, columns, indexes);
    expect(filled.category).toEqual({ id: 9, name: '分类A' });
    expect(filled.note).toBe('螺栓');
  });

  it('keeps the original scalar when the association record is not found', async () => {
    const api = { request: vi.fn().mockResolvedValue({ data: { data: [], meta: {} } }) };
    const row = { material_code: 'M-001' };
    const record = { material_code: 'M-001', categoryId: 9, name: '螺栓' };
    const filled = await resolveAssociationLookupFill(api, 'main', row, lookup, record, columns, indexes);
    expect(filled.category).toBe(9);
    expect(filled.note).toBe('螺栓');
  });
});

describe('resolveAssociationLookupFill 跨数据源', () => {
  const textColumn: EnhancedColumnConfig = { dataIndex: 'note', field: { interface: 'input' } };
  const externalLookup = {
    targetDataSourceKey: 'erp',
    targetCollection: 'materials',
    targetField: 'material_code',
    mappings: [
      { sourceField: 'categoryId', targetColumn: 'category' },
      { sourceField: 'name', targetColumn: 'note' },
    ],
  };
  const columns = [m2oColumn, textColumn];
  const indexes = collectBelongsToColumnIndexes(columns);

  it('只回填标量列，不再向外源解析关联记录', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 9, name: '分类A' }], meta: {} } }),
    };
    const filled = await resolveAssociationLookupFill(
      api,
      'main',
      {},
      externalLookup,
      { categoryId: 9, name: '螺栓' },
      columns,
      indexes,
    );
    expect(filled).toEqual({ category: 9, note: '螺栓' });
    expect(api.request).not.toHaveBeenCalled();
  });

  it('wrapAssociationLookupFill 同样跳过关联列包装', () => {
    const filled = wrapAssociationLookupFill(
      {},
      externalLookup,
      { categoryId: 9, name: '螺栓' },
      columns,
      indexes,
      'main',
    );
    expect(filled).toEqual({ category: 9, note: '螺栓' });
  });
});

describe('resolveAssociationRecordsByText', () => {
  it('queries the target collection once with $in and maps text to records', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({
        data: {
          data: [
            { id: 1, name: '分类A' },
            { id: 2, name: '分类B' },
          ],
          meta: {},
        },
      }),
    };
    const meta = getAssociationColumnMeta(m2oColumn);
    if (!meta) throw new Error('expected association column meta');
    const map = await resolveAssociationRecordsByText(api, meta, ['分类A', '分类B', '分类A']);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'categories:list',
        params: expect.objectContaining({
          page: 1,
          pageSize: 2,
          filter: JSON.stringify({ name: { $in: ['分类A', '分类B'] } }),
        }),
      }),
    );
    expect(map.get('分类A')).toEqual({ id: 1, name: '分类A' });
    expect(map.get('分类B')).toEqual({ id: 2, name: '分类B' });
    expect(map.has('不存在')).toBe(false);
  });

  it('returns an empty map when nothing is queried', async () => {
    const api = { request: vi.fn() };
    const meta = getAssociationColumnMeta(m2oColumn);
    if (!meta) throw new Error('expected association column meta');
    expect((await resolveAssociationRecordsByText(api, meta, [])).size).toBe(0);
    expect((await resolveAssociationRecordsByText(undefined as any, meta, ['x'])).size).toBe(0);
    expect(api.request).not.toHaveBeenCalled();
  });

  it('falls back to matching numeric values against the target primary key', async () => {
    const api = {
      request: vi
        .fn()
        .mockResolvedValueOnce({ data: { data: [{ id: 1, name: '分类A' }], meta: {} } })
        .mockResolvedValueOnce({ data: { data: [], meta: {} } }),
    };
    const meta = getAssociationColumnMeta(m2oColumn);
    if (!meta) throw new Error('expected association column meta');
    // '分类A' 标题命中；'7' 标题未命中但为数字形式 → 回退按 id 再查一次，仍无匹配
    const map = await resolveAssociationRecordsByText(api, meta, ['分类A', '7']);
    expect(map.get('分类A')).toEqual({ id: 1, name: '分类A' });
    expect(map.has('7')).toBe(false);
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(api.request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        params: expect.objectContaining({
          filter: JSON.stringify({ id: { $in: ['7'] } }),
        }),
      }),
    );
  });

  it('skips the primary-key query for non-numeric unmatched text (no bigint type error)', async () => {
    const api = {
      request: vi.fn().mockResolvedValueOnce({ data: { data: [{ id: 1, name: '分类A' }], meta: {} } }),
    };
    const meta = getAssociationColumnMeta(m2oColumn);
    if (!meta) throw new Error('expected association column meta');
    // 'A4' 这类非数字文本永远不会拼进数字主键查询
    const map = await resolveAssociationRecordsByText(api, meta, ['分类A', 'A4']);
    expect(map.get('分类A')).toEqual({ id: 1, name: '分类A' });
    expect(map.has('A4')).toBe(false);
    expect(api.request).toHaveBeenCalledTimes(1);
  });

  it('keeps matched rows intact when a fake non-numeric value is pasted alongside real ids', async () => {
    const api = {
      request: vi
        .fn()
        .mockResolvedValueOnce({ data: { data: [], meta: {} } })
        .mockResolvedValueOnce({ data: { data: [{ id: 7, name: '编号7' }], meta: {} } }),
    };
    const meta = getAssociationColumnMeta(m2oColumn);
    if (!meta) throw new Error('expected association column meta');
    const map = await resolveAssociationRecordsByText(api, meta, ['A4', '7']);
    // 仅数字形式 '7' 走主键回退并命中；'A4' 不触发数字主键查询
    expect(map.has('A4')).toBe(false);
    expect(map.get('7')).toEqual({ id: 7, name: '编号7' });
    expect(api.request).toHaveBeenCalledTimes(2);
    expect(api.request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        params: expect.objectContaining({
          filter: JSON.stringify({ id: { $in: ['7'] } }),
        }),
      }),
    );
  });

  it('matches pasted numeric ids against the record primary key', async () => {
    const api = {
      request: vi
        .fn()
        .mockResolvedValueOnce({ data: { data: [], meta: {} } })
        .mockResolvedValueOnce({
          data: { data: [{ id: 12, name: '分类12' }], meta: {} },
        }),
    };
    const meta = getAssociationColumnMeta(m2oColumn);
    if (!meta) throw new Error('expected association column meta');
    const map = await resolveAssociationRecordsByText(api, meta, ['12']);
    expect(map.get('12')).toEqual({ id: 12, name: '分类12' });
  });

  it('does not issue an id fallback query when idField equals titleField', async () => {
    const col: EnhancedColumnConfig = {
      dataIndex: 'category',
      field: {
        interface: 'm2o',
        target: 'categories',
        targetCollectionTitleFieldName: 'id',
        targetCollection: { filterTargetKey: 'id' },
      },
    };
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 3 }], meta: {} } }),
    };
    const meta = getAssociationColumnMeta(col);
    if (!meta) throw new Error('expected association column meta');
    const map = await resolveAssociationRecordsByText(api, meta, ['3']);
    expect(map.get('3')).toEqual({ id: 3 });
    expect(api.request).toHaveBeenCalledTimes(1);
  });
});

describe('convertCellValue for association columns', () => {
  it('writes the resolved target record for a matched text', () => {
    const map = new Map([['分类A', { id: 1, name: '分类A' }]]);
    expect(convertCellValue('分类A', m2oColumn, map)).toEqual({ value: { id: 1, name: '分类A' } });
  });

  it('keeps the raw text and flags an issue when no record matches', () => {
    const map = new Map([['分类A', { id: 1, name: '分类A' }]]);
    expect(convertCellValue('不存在的分类', m2oColumn, map)).toEqual({ value: '不存在的分类', issue: true });
    expect(convertCellValue('分类A', m2oColumn)).toEqual({ value: '分类A', issue: true });
  });
});

describe('applyPasteMatrix with association columns', () => {
  it('fills matched records and flags unmatched ones', () => {
    const rows = [createRow()];
    const map = new Map([['分类A', { id: 1, name: '分类A' }]]);
    const result = applyPasteMatrix(rows, 0, 0, [['分类A'], ['不存在']], [m2oColumn], { category: map });
    expect(result.rows[0]).toMatchObject({ category: { id: 1, name: '分类A' } });
    expect(result.rows[1]).toMatchObject({ category: '不存在' });
    expect(result.issues).toEqual([{ rowIndex: 1, dataIndex: 'category' }]);
  });
});

describe('collectAssociationPasteTexts', () => {
  it('collects deduplicated texts per association column from the matrix', () => {
    const textColumn: EnhancedColumnConfig = { dataIndex: 'note', field: { interface: 'input' } };
    const matrix = [
      ['分类A', '备注1'],
      ['分类B', '备注2'],
      ['分类A', '备注3'],
    ];
    const tasks = collectAssociationPasteTexts(matrix, 0, 0, [m2oColumn, textColumn]);
    expect(tasks).toEqual([{ columnIndex: 0, texts: ['分类A', '分类B'] }]);
  });

  it('respects the start column offset', () => {
    // 从第 2 个数据列(下标1，即 m2o 列)开始粘贴
    const textColumn: EnhancedColumnConfig = { dataIndex: 'note', field: { interface: 'input' } };
    const matrix = [['分类A']];
    const tasks = collectAssociationPasteTexts(matrix, 0, 1, [textColumn, m2oColumn]);
    expect(tasks).toEqual([{ columnIndex: 1, texts: ['分类A'] }]);
  });
});

describe('collectLookupPasteTexts', () => {
  const lookupColumn: EnhancedColumnConfig = {
    dataIndex: 'material_code',
    field: { interface: 'input' },
    lookup: { targetCollection: 'materials', targetField: 'material_code', mappings: [] },
  };

  it('collects deduplicated texts from lookup configured columns only', () => {
    const matrix = [
      ['M-001', '分类A'],
      ['M-002', '分类B'],
      ['M-001', '分类A'],
    ];
    const tasks = collectLookupPasteTexts(matrix, 0, 0, [lookupColumn, m2oColumn]);
    expect(tasks).toEqual([{ columnIndex: 0, texts: ['M-001', 'M-002'] }]);
  });

  it('respects the start column offset and skips non-lookup columns', () => {
    const matrix = [['M-001']];
    const tasks = collectLookupPasteTexts(matrix, 0, 1, [m2oColumn, lookupColumn]);
    expect(tasks).toEqual([{ columnIndex: 1, texts: ['M-001'] }]);
  });
});

describe('association columns combined with lookup & fill', () => {
  const assocWithLookup: EnhancedColumnConfig = {
    dataIndex: 'category',
    titleField: 'name',
    field: m2oField,
    lookup: {
      targetCollection: 'categories',
      targetField: 'name',
      mappings: [{ sourceField: 'name', targetColumn: 'note' }],
      searchFields: ['name'],
    },
  };
  const noteColumn: EnhancedColumnConfig = { dataIndex: 'note', field: { interface: 'input' } };

  it('still resolves association meta when lookup is configured', () => {
    const meta = getAssociationColumnMeta(assocWithLookup);
    expect(meta).toMatchObject({ dataIndex: 'category', collectionName: 'categories', titleField: 'name' });
  });

  it('is collected as an association (belongsTo) paste column, not a plain lookup column', () => {
    const matrix = [
      ['分类A', 'M-001'],
      ['分类B', 'M-002'],
    ];
    // 关联列下标0：走关联粘贴解析；普通查找列下标1：走查找列批量解析
    const assocTasks = collectAssociationPasteTexts(matrix, 0, 0, [assocWithLookup, noteColumn]);
    expect(assocTasks).toEqual([{ columnIndex: 0, texts: ['分类A', '分类B'] }]);

    const lookupColumns: EnhancedColumnConfig[] = [
      {
        dataIndex: 'material_code',
        field: { interface: 'input' },
        lookup: { targetCollection: 'm', targetField: 'c', mappings: [] },
      },
      assocWithLookup,
    ];
    const matrix2 = [['M-001', '分类A']];
    const lookupTasks = collectLookupPasteTexts(matrix2, 0, 0, lookupColumns);
    expect(lookupTasks).toEqual([{ columnIndex: 0, texts: ['M-001'] }]);
  });

  it('forwards appends while resolving association records for fill', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({ data: { data: [{ id: 1, name: '分类A', note: 'x' }], meta: {} } }),
    };
    const meta = getAssociationColumnMeta(assocWithLookup);
    if (!meta) throw new Error('expected meta');
    await resolveAssociationRecordsByText(api, meta, ['分类A'], ['name', 'note']);
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          filter: JSON.stringify({ name: { $in: ['分类A'] } }),
          appends: ['name', 'note'],
        }),
      }),
    );
  });

  it('fetches a full record by its primary key', async () => {
    const api = {
      request: vi.fn().mockResolvedValue({
        data: { data: [{ id: 7, name: '分类A', note: '详细' }], meta: {} },
      }),
    };
    const meta = getAssociationColumnMeta(m2oColumn);
    if (!meta) throw new Error('expected meta');
    const record = await fetchAssociationRecordById(api, meta, 7, ['note']);
    expect(record).toEqual({ id: 7, name: '分类A', note: '详细' });
    expect(api.request).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          filter: JSON.stringify({ id: 7 }),
          appends: ['note'],
        }),
      }),
    );
  });

  it('returns null when fetching by id without a usable meta/id', async () => {
    const api = { request: vi.fn() };
    expect(await fetchAssociationRecordById(api, null as any, 1)).toBeNull();
    expect(api.request).not.toHaveBeenCalled();
  });
});
