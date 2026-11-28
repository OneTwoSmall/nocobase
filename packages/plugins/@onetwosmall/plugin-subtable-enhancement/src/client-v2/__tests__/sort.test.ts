/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';

import { getSortableFieldOptions, normalizeSortRules, sortRecords, type SortableFieldMeta } from '../utils/sort';

type Row = Record<string, any>;

const fields = new Map<string, SortableFieldMeta>([
  ['name', { name: 'name', interface: 'input' }],
  ['qty', { name: 'qty', interface: 'number' }],
  ['due', { name: 'due', interface: 'datetime' }],
  ['done', { name: 'done', interface: 'checkbox' }],
  [
    'level',
    {
      name: 'level',
      interface: 'select',
      uiSchema: { enum: [{ value: 'low' }, { value: 'mid' }, { value: 'high' }] },
    },
  ],
  ['owner', { name: 'owner', interface: 'm2o', targetCollectionTitleFieldName: 'nickname' }],
]);

const names = (rows: Row[]) => rows.map((row) => row.name);

describe('normalizeSortRules', () => {
  it('drops empty fields, de-duplicates by field and keeps the first direction', () => {
    expect(
      normalizeSortRules([
        { field: ' name ', direction: 'desc' },
        { field: '', direction: 'asc' },
        { field: 'name', direction: 'asc' },
        { field: 'due' },
        { direction: 'desc' },
      ]),
    ).toEqual([
      { field: 'name', direction: 'desc' },
      { field: 'due', direction: 'asc' },
    ]);
  });

  it('returns an empty list for non-array input', () => {
    expect(normalizeSortRules(undefined)).toEqual([]);
    expect(normalizeSortRules(null)).toEqual([]);
    expect(normalizeSortRules({ field: 'name' } as any)).toEqual([]);
  });
});

describe('getSortableFieldOptions', () => {
  it('uses the interface sortable capability and the display title', () => {
    const options = getSortableFieldOptions({
      getFields: () => [
        {
          name: 'amount',
          interface: 'number',
          uiSchema: { title: '金额' },
          getInterfaceOptions: () => ({ sortable: true }),
        },
        { name: 'memo', interface: 'textarea', title: '备注', getInterfaceOptions: () => ({ sortable: false }) },
        { name: 'plain', interface: 'input', title: '普通' },
      ],
    });

    expect(options).toEqual([
      { label: '金额', value: 'amount' },
      { label: '普通', value: 'plain' },
    ]);
  });
});

describe('sortRecords', () => {
  it('returns the original order when no rule is configured', () => {
    const rows = [{ name: 'b' }, { name: 'a' }];
    expect(sortRecords(rows, [])).toBe(rows);
  });

  it('applies multiple rules in priority order', () => {
    const rows: Row[] = [
      { name: 'b', qty: 1 },
      { name: 'a', qty: 2 },
      { name: 'c', qty: 2 },
      { name: 'd', qty: 2 },
    ];
    // 仅按数量降序：同分组的原始顺序被保留
    expect(names(sortRecords(rows, [{ field: 'qty', direction: 'desc' }], fields))).toEqual(['a', 'c', 'd', 'b']);
    // 数量降序 + 名称升序：第二排序字段决定同分组内部顺序
    expect(
      names(
        sortRecords(
          rows,
          [
            { field: 'qty', direction: 'desc' },
            { field: 'name', direction: 'asc' },
          ],
          fields,
        ),
      ),
    ).toEqual(['a', 'c', 'd', 'b']);
    // 数量降序 + 名称降序
    expect(
      names(
        sortRecords(
          rows,
          [
            { field: 'qty', direction: 'desc' },
            { field: 'name', direction: 'desc' },
          ],
          fields,
        ),
      ),
    ).toEqual(['d', 'c', 'a', 'b']);
  });

  it('keeps the original order for equal values (stable sort)', () => {
    const rows: Row[] = [
      { name: 'first', qty: 1 },
      { name: 'second', qty: 1 },
      { name: 'third', qty: 1 },
    ];
    expect(names(sortRecords(rows, [{ field: 'qty', direction: 'asc' }], fields))).toEqual([
      'first',
      'second',
      'third',
    ]);
  });

  it('always puts blank values last, in both directions', () => {
    const rows: Row[] = [
      { name: 'empty', qty: null },
      { name: 'ten', qty: 10 },
      { name: 'blank', qty: '' },
      { name: 'two', qty: 2 },
      { name: 'missing' },
    ];
    expect(names(sortRecords(rows, [{ field: 'qty', direction: 'asc' }], fields))).toEqual([
      'two',
      'ten',
      'empty',
      'blank',
      'missing',
    ]);
    expect(names(sortRecords(rows, [{ field: 'qty', direction: 'desc' }], fields))).toEqual([
      'ten',
      'two',
      'empty',
      'blank',
      'missing',
    ]);
  });

  it('compares numbers numerically and dates chronologically', () => {
    const rows: Row[] = [
      { name: 'ten', qty: 10, due: '2024-03-01T00:00:00Z' },
      { name: 'nine', qty: 9, due: '2024-01-01T00:00:00Z' },
      { name: 'hundred', qty: 100, due: '2024-02-01T00:00:00Z' },
    ];
    expect(names(sortRecords(rows, [{ field: 'qty', direction: 'asc' }], fields))).toEqual(['nine', 'ten', 'hundred']);
    expect(names(sortRecords(rows, [{ field: 'due', direction: 'asc' }], fields))).toEqual(['nine', 'hundred', 'ten']);
  });

  it('sorts booleans and select options by their declared order', () => {
    const rows: Row[] = [
      { name: 'off', done: false, level: 'high' },
      { name: 'on', done: true, level: 'low' },
      { name: 'mid', done: false, level: 'mid' },
    ];
    expect(names(sortRecords(rows, [{ field: 'done', direction: 'desc' }], fields))).toEqual(['on', 'off', 'mid']);
    expect(names(sortRecords(rows, [{ field: 'level', direction: 'asc' }], fields))).toEqual(['on', 'mid', 'off']);
  });

  it('sorts association columns by the target title field and puts records without it last', () => {
    const rows: Row[] = [
      { name: 'b', owner: { id: 2, nickname: 'Bravo' } },
      { name: 'a', owner: { id: 1, nickname: 'Alpha' } },
      { name: 'c', owner: { id: 3 } },
    ];
    expect(names(sortRecords(rows, [{ field: 'owner', direction: 'asc' }], fields))).toEqual(['a', 'b', 'c']);
  });

  it('falls back to text comparison for unknown field metadata', () => {
    const rows: Row[] = [{ name: 'b' }, { name: 'a' }];
    expect(names(sortRecords(rows, [{ field: 'name', direction: 'asc' }]))).toEqual(['a', 'b']);
  });
});
