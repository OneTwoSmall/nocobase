/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { getFieldDisplayTitle } from './fieldMeta';

export type SortDirection = 'asc' | 'desc';

export interface SortRule {
  field: string;
  direction: SortDirection;
}

export interface SortableFieldMeta {
  name?: string;
  interface?: string;
  uiSchema?: { title?: string; enum?: Array<{ value?: unknown } | string | number> };
  target?: string;
  targetCollectionTitleFieldName?: string;
  getInterfaceOptions?: () => { sortable?: boolean } | undefined;
}

export interface SortOption {
  label: string;
  value: string;
}

/** 没有 interface 元数据时的兜底：这些类型天然可排序 */
const SORTABLE_INTERFACES = new Set([
  'input',
  'textarea',
  'integer',
  'number',
  'decimal',
  'percent',
  'date',
  'datetime',
  'datetimeNoTz',
  'datetimeTz',
  'time',
  'checkbox',
  'boolean',
  'select',
  'radioGroup',
  'multipleSelect',
  'm2o',
  'obo',
]);

const NUMERIC_INTERFACES = new Set(['integer', 'number', 'decimal', 'percent', 'bigInteger', 'float', 'double', 'id']);
const DATE_INTERFACES = new Set(['date', 'datetime', 'datetimeNoTz', 'datetimeTz', 'dateTime']);
const BOOLEAN_INTERFACES = new Set(['checkbox', 'boolean', 'switch']);
const SELECT_INTERFACES = new Set(['select', 'radioGroup', 'multipleSelect', 'checkboxGroup']);

function isBlankValue(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

export function isSortableField(field: SortableFieldMeta | null | undefined): boolean {
  if (!field?.name) return false;
  let interfaceOptions: { sortable?: boolean } | undefined;
  try {
    interfaceOptions = typeof field.getInterfaceOptions === 'function' ? field.getInterfaceOptions() : undefined;
  } catch {
    // 个别字段的 interface 元数据可能取不到，按已知可排序类型兜底，避免设置面板整块报错
    interfaceOptions = undefined;
  }
  if (interfaceOptions && typeof interfaceOptions.sortable === 'boolean') {
    return interfaceOptions.sortable;
  }
  // 缺少 interface 元数据（例如纯对象字段描述）时按已知可排序类型兜底
  return !field.interface || SORTABLE_INTERFACES.has(field.interface);
}

/** 排序字段下拉选项：与核心表格区块的默认排序口径一致，只列出可排序字段 */
export function getSortableFieldOptions(collection: any): SortOption[] {
  const fields: SortableFieldMeta[] = typeof collection?.getFields === 'function' ? collection.getFields() : [];
  return fields
    .filter((field) => isSortableField(field))
    .map((field) => ({ label: getFieldDisplayTitle(field) || String(field.name), value: String(field.name) }));
}

/** 归一化已保存的排序配置：丢弃空字段、按字段去重、方向只认 asc/desc */
export function normalizeSortRules(raw: unknown): SortRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const rules: SortRule[] = [];
  for (const item of raw) {
    const field = typeof item?.field === 'string' ? item.field.trim() : '';
    if (!field || seen.has(field)) continue;
    seen.add(field);
    rules.push({ field, direction: item?.direction === 'desc' ? 'desc' : 'asc' });
  }
  return rules;
}

function getEnumOrder(meta?: SortableFieldMeta): unknown[] {
  const options = meta?.uiSchema?.enum;
  if (!Array.isArray(options)) return [];
  return options.map((option) =>
    option !== null && typeof option === 'object' ? (option as { value?: unknown }).value : option,
  );
}

/**
 * 取字段用于比较的值。
 * 关联字段的单元格值是记录对象，优先用目标标题字段，便于按“显示文本”排序。
 */
export function getSortValue(record: Record<string, any> | null | undefined, field: string, meta?: SortableFieldMeta) {
  const raw = record?.[field];
  if (raw === null || raw === undefined) return raw;
  if (typeof raw !== 'object' || raw instanceof Date || Array.isArray(raw)) return raw;
  const titleField = meta?.targetCollectionTitleFieldName;
  if (titleField) {
    // 配置了目标标题字段时，缺失标题的记录视为空值（排在末尾），
    // 避免用 id 与标题文本混排导致顺序难以预期
    const titleValue = (raw as Record<string, any>)[titleField];
    return titleValue === undefined ? null : titleValue;
  }
  const candidate = raw as Record<string, any>;
  return candidate.title ?? candidate.label ?? candidate.name ?? candidate.id ?? null;
}

function comparePlainValues(a: unknown, b: unknown, meta?: SortableFieldMeta): number {
  const fieldInterface = meta?.interface;
  if (fieldInterface && NUMERIC_INTERFACES.has(fieldInterface)) {
    const left = Number(a);
    const right = Number(b);
    if (!Number.isNaN(left) && !Number.isNaN(right)) return left - right;
  }
  if (fieldInterface && DATE_INTERFACES.has(fieldInterface)) {
    const left = Date.parse(String(a));
    const right = Date.parse(String(b));
    if (!Number.isNaN(left) && !Number.isNaN(right)) return left - right;
  }
  if (fieldInterface && BOOLEAN_INTERFACES.has(fieldInterface)) {
    return Number(Boolean(a)) - Number(Boolean(b));
  }
  if (fieldInterface && SELECT_INTERFACES.has(fieldInterface)) {
    const order = getEnumOrder(meta);
    const left = order.indexOf(a);
    const right = order.indexOf(b);
    if (left !== -1 && right !== -1 && left !== right) return left - right;
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function compareByRule(
  left: Record<string, any>,
  right: Record<string, any>,
  rule: SortRule,
  meta?: SortableFieldMeta,
): number {
  const leftValue = getSortValue(left, rule.field, meta);
  const rightValue = getSortValue(right, rule.field, meta);
  const leftBlank = isBlankValue(leftValue);
  const rightBlank = isBlankValue(rightValue);
  // 空值恒排末尾，不随升降序翻转
  if (leftBlank || rightBlank) {
    if (leftBlank && rightBlank) return 0;
    return leftBlank ? 1 : -1;
  }
  const result = comparePlainValues(leftValue, rightValue, meta);
  return rule.direction === 'desc' ? -result : result;
}

/**
 * 多字段稳定排序：按规则顺序依次比较，全部相等时保持原有行序。
 * 未配置规则时原样返回，保证与原生子表格一致。
 */
export function sortRecords<T extends Record<string, any>>(
  records: T[],
  rules: SortRule[],
  fields?: Map<string, SortableFieldMeta> | Record<string, SortableFieldMeta>,
): T[] {
  if (!Array.isArray(records)) return [];
  const effectiveRules = normalizeSortRules(rules);
  if (!records.length || !effectiveRules.length) return records;

  const getMeta = (field: string): SortableFieldMeta | undefined => {
    if (!fields) return undefined;
    if (fields instanceof Map) return fields.get(field);
    return fields[field];
  };

  return records
    .map((record, index) => ({ record, index }))
    .sort((left, right) => {
      for (const rule of effectiveRules) {
        const result = compareByRule(left.record, right.record, rule, getMeta(rule.field));
        if (result !== 0) return result;
      }
      return left.index - right.index;
    })
    .map((entry) => entry.record);
}
