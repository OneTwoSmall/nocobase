/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { render } from '@testing-library/react';
import { FlowEngine, FlowEngineProvider } from '@nocobase/flow-engine';
import React from 'react';
import { describe, expect, it } from 'vitest';

import { EnhancedDisplaySubTable, type EnhancedDisplaySubTableProps } from '../components/EnhancedDisplaySubTable';

const columns = [{ title: 'Title', dataIndex: 'title', key: 'title' }];

const rows = [
  { id: 1, title: 'charlie' },
  { id: 2, title: 'alpha' },
  { id: 3, title: 'bravo' },
];

function renderTable(props: Partial<EnhancedDisplaySubTableProps>) {
  const engine = new FlowEngine();
  return render(
    <FlowEngineProvider engine={engine}>
      <EnhancedDisplaySubTable columns={columns} {...props} />
    </FlowEngineProvider>,
  );
}

function renderedTitles(container: HTMLElement) {
  return [...container.querySelectorAll('tbody tr.ant-table-row')].map((row) =>
    (row.querySelectorAll('td')[1]?.textContent ?? '').trim(),
  );
}

describe('EnhancedDisplaySubTable', () => {
  it('keeps the original order when no default sorting is configured', () => {
    const { container } = renderTable({ value: rows });
    expect(renderedTitles(container)).toEqual(['charlie', 'alpha', 'bravo']);
  });

  it('sorts rows by the default sorting configuration', () => {
    const { container } = renderTable({ value: rows, sort: [{ field: 'title', direction: 'asc' }] });
    expect(renderedTitles(container)).toEqual(['alpha', 'bravo', 'charlie']);
  });

  it('applies sorting before pagination and keeps row numbers continuous', () => {
    const { container } = renderTable({
      value: rows,
      sort: [{ field: 'title', direction: 'desc' }],
      pageSize: 2,
    });

    expect(renderedTitles(container)).toEqual(['charlie', 'bravo']);
    const indexCells = [...container.querySelectorAll('tbody tr.ant-table-row')].map((row) =>
      (row.querySelectorAll('td')[0]?.textContent ?? '').trim(),
    );
    expect(indexCells).toEqual(['1', '2']);
  });

  it('treats a non-array value as an empty table', () => {
    const { container } = renderTable({ value: undefined });
    expect(renderedTitles(container)).toEqual([]);
  });

  it('normalizes { rows: [...] } and single-record values like the native display table', () => {
    const withRows = renderTable({ value: { rows } });
    expect(renderedTitles(withRows.container)).toEqual(['charlie', 'alpha', 'bravo']);

    const single = renderTable({ value: rows[0] });
    expect(renderedTitles(single.container)).toEqual(['charlie']);
  });

  it('gives the table its own scroll container so fixed columns and the toolbar stay in place', () => {
    const withHeight = renderTable({ value: rows, scrollHeight: 200 });
    const body = withHeight.container.querySelector('.ant-table-body') as HTMLElement | null;
    expect(body).toBeTruthy();
    expect(body?.getAttribute('style') || '').toMatch(/max-height:\s*(200px|calc\(200px\))/);
    withHeight.unmount();

    // 未设置高度时不做纵向滚动，只保留横向滚动容器
    const auto = renderTable({ value: rows, scrollHeight: 0 });
    const autoBody = auto.container.querySelector('.ant-table-body') as HTMLElement | null;
    expect(autoBody?.getAttribute('style') || '').not.toMatch(/max-height/);
  });
});
