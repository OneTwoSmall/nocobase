/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { SettingOutlined } from '@ant-design/icons';
import { AddSubModelButton, FlowSettingsButton } from '@nocobase/flow-engine';
import { Table } from 'antd';
import React, { useEffect, useMemo, useState } from 'react';

import { useT } from '../locale';
import { getSubTableRowIdentity } from '../utils/paste';
import { normalizeSortRules, sortRecords, type SortableFieldMeta, type SortRule } from '../utils/sort';

export interface EnhancedDisplaySubTableProps {
  model?: any;
  value?: unknown;
  columns?: any[];
  pageSize?: number;
  /** 表格纵向滚动高度；0/未设置表示按内容撑开（配合分页使用） */
  scrollHeight?: number;
  sort?: SortRule[];
  collection?: any;
  filterTargetKey?: any;
}

/**
 * 归一化展示数据：详情区块给数组；表单关联项可能给 { rows: [...] } 或单个记录对象。
 * 与核心展示子表格的处理保持一致，避免在这些场景下渲染为空。
 */
function normalizeDisplayRows(value: unknown): Array<Record<string, any>> {
  if (Array.isArray(value)) return value as Array<Record<string, any>>;
  if (value && typeof value === 'object') {
    const rows = (value as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as Array<Record<string, any>>;
    return [value as Record<string, any>];
  }
  return [];
}

/** 固定列排在两侧、普通列居中，与表格区块的列顺序约定一致 */
function orderColumns(columns: any[]) {
  const leftFixed: any[] = [];
  const normal: any[] = [];
  const rightFixed: any[] = [];
  columns.forEach((column) => {
    if (column?.fixed === 'left') {
      leftFixed.push(column);
    } else if (column?.fixed === 'right') {
      rightFixed.push(column);
    } else {
      normal.push(column);
    }
  });
  return [...leftFixed, ...normal, ...rightFixed];
}

const AddFieldColumn = ({ model }: { model: any }) => {
  const t = useT();
  return (
    <AddSubModelButton model={model} subModelKey="columns" subModelBaseClasses={['TableColumnModel']} keepDropdownOpen>
      <FlowSettingsButton icon={<SettingOutlined />}>{t('Fields')}</FlowSettingsButton>
    </AddSubModelButton>
  );
};

/**
 * 详情区块的只读子表格：展示序号、核心列与分页，并按「默认排序」配置排序。
 * 排序在分页之前执行，排序结果只影响展示，不写回任何数据。
 */
export function EnhancedDisplaySubTable({
  value,
  columns: rawColumns,
  pageSize,
  scrollHeight,
  sort,
  collection,
  filterTargetKey,
  model,
}: EnhancedDisplaySubTableProps) {
  const t = useT();
  const rows = useMemo(() => normalizeDisplayRows(value), [value]);
  const rules = useMemo(() => normalizeSortRules(sort), [sort]);

  const fieldMeta = useMemo(() => {
    const map = new Map<string, SortableFieldMeta>();
    const fields = typeof collection?.getFields === 'function' ? collection.getFields() : [];
    fields.forEach((field: SortableFieldMeta) => {
      if (field?.name) map.set(String(field.name), field);
    });
    return map;
  }, [collection]);

  const sortedRows = useMemo(
    () => sortRecords(rows as Array<Record<string, any>>, rules, fieldMeta),
    [rows, rules, fieldMeta],
  );

  const configuredPageSize = typeof pageSize === 'number' && pageSize > 0 ? pageSize : 10;
  const [currentPage, setCurrentPage] = useState(1);
  const [currentPageSize, setCurrentPageSize] = useState(configuredPageSize);

  useEffect(() => {
    setCurrentPageSize(configuredPageSize);
  }, [configuredPageSize]);

  const sortKey = useMemo(() => JSON.stringify(rules), [rules]);
  useEffect(() => {
    setCurrentPage(1);
  }, [sortKey]);

  const pagedRows = useMemo(() => {
    const start = (currentPage - 1) * currentPageSize;
    return sortedRows.slice(start, start + currentPageSize);
  }, [currentPage, currentPageSize, sortedRows]);

  const pagination = useMemo(
    () =>
      ({
        current: currentPage,
        pageSize: currentPageSize,
        total: sortedRows.length,
        showSizeChanger: true,
        onChange: (page: number, size: number) => {
          setCurrentPage(page);
          setCurrentPageSize(size);
        },
        showTotal: (total: number) => t('Total {{count}} items', { count: total }),
      }) as any,
    [currentPage, currentPageSize, sortedRows.length, t],
  );

  const columns = useMemo(() => {
    const indexColumn = {
      key: '__index__',
      width: 48,
      align: 'center',
      fixed: 'left',
      render: (_value: unknown, _record: unknown, index: number) => (currentPage - 1) * currentPageSize + index + 1,
    };
    const result: any[] = [indexColumn, ...orderColumns(rawColumns ?? []), { key: '_empty' }];
    if (model?.context?.flowSettingsEnabled) {
      result.push({
        key: 'addColumn',
        fixed: 'right',
        width: 100,
        title: <AddFieldColumn model={model} />,
      });
    }
    return result;
  }, [currentPage, currentPageSize, model, rawColumns]);

  const getRowKey = (record: Record<string, any>, index: number) =>
    getSubTableRowIdentity(record, filterTargetKey) ?? `row:${(currentPage - 1) * currentPageSize + index}`;

  // 表格自身承载滚动：横向滚动让固定列（序号列）在容器内吸附而不是跟着整个区块移动，
  // 纵向滚动则避免内容把详情区块越撑越高、把分页与编辑工具条挤出可视区域。
  const scroll = useMemo(() => {
    const config: { x: string; y?: number } = { x: 'max-content' };
    if (typeof scrollHeight === 'number' && scrollHeight > 0) {
      config.y = scrollHeight;
    }
    return config;
  }, [scrollHeight]);
  return (
    <Table
      size="small"
      tableLayout="fixed"
      bordered={false}
      sticky
      scroll={scroll}
      rowKey={getRowKey}
      columns={columns}
      dataSource={pagedRows}
      pagination={pagination}
      locale={{ emptyText: t('No data') }}
    />
  );
}

export default EnhancedDisplaySubTable;
