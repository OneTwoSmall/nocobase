/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { get } from 'lodash';

import { isNumericField } from './columnIdentity';
import type { EnhancedColumnConfig, LookupConfig } from './types';

export interface RequestListParams {
  page?: number;
  pageSize?: number;
  sort?: string[];
  filter?: string;
  appends?: string[];
  paginate?: boolean;
}

export interface ListResult {
  items: any[];
  meta: Record<string, any>;
}

export async function requestList(
  api: any,
  dataSourceKey: string | undefined,
  collectionName: string,
  params: RequestListParams = {},
): Promise<ListResult> {
  const headers = dataSourceKey && dataSourceKey !== 'main' ? { 'X-Data-Source': dataSourceKey } : undefined;
  const response = await api.request({
    url: `${collectionName}:list`,
    method: 'get',
    params,
    ...(headers ? { headers } : {}),
  });
  const body = response?.data ?? {};
  return {
    items: body?.data ?? [],
    meta: body?.meta ?? {},
  };
}

/** 目标表所在的数据源：配置优先，留空则沿用调用方（子表所属表）的数据源。 */
export function resolveLookupDataSourceKey(config: LookupConfig | undefined, fallback?: string): string | undefined {
  return config?.targetDataSourceKey || fallback;
}

function isSameDataSource(a: string | undefined, b: string | undefined): boolean {
  return (a || 'main') === (b || 'main');
}

/** 目标表是否位于另一个数据源：跨源只回填标量列（文本/数值/日期等），不写关联列。 */
export function isCrossDataSourceLookup(config: LookupConfig | undefined, ownerDataSourceKey?: string): boolean {
  if (!config?.targetDataSourceKey) return false;
  return !isSameDataSource(config.targetDataSourceKey, ownerDataSourceKey);
}

/**
 * 回填值的最小类型归一：目标列是数字接口时把数字文本转为数字，勾选列转为布尔；
 * 其余接口（日期、选项等）原样写入，交由表单提交校验。
 */
function coerceLookupValue(value: any, field: any): any {
  if (value == null || typeof value === 'object') return value;
  if (isNumericField(field?.interface)) {
    if (typeof value === 'number') return value;
    const text = String(value).trim();
    if (!text) return value;
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : value;
  }
  if (field?.interface === 'checkbox' || field?.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return !!value;
    return !['', '0', 'false', 'no', 'off'].includes(String(value).trim().toLowerCase());
  }
  return value;
}

export async function lookupRecord(
  api: any,
  dataSourceKey: string | undefined,
  config: LookupConfig | undefined,
  value: string,
): Promise<any | null> {
  if (!config?.targetCollection || !config?.targetField || !value) {
    return null;
  }
  const resolvedDataSourceKey = resolveLookupDataSourceKey(config, dataSourceKey);
  // 先按匹配字段，再按搜索字段依次兜底：匹配字段为空或不命中时，仍能按其它字段找到记录
  const matchFields = [config.targetField, ...(config.searchFields || [])].filter(
    (field, index, list): field is string => !!field && list.indexOf(field) === index,
  );
  for (const field of matchFields) {
    try {
      const { items } = await requestList(api, resolvedDataSourceKey, config.targetCollection, {
        page: 1,
        pageSize: 1,
        filter: JSON.stringify({ [field]: value }),
        sort: buildLookupSort(config),
      });
      if (items.length) {
        return items[0];
      }
    } catch {
      // 单个字段查询失败（如类型不匹配）时继续尝试下一个字段
    }
  }
  return null;
}

function normalizeKey(value: any) {
  return value == null ? '' : String(value).trim();
}

/** 取字段路径的首段并去重，用于 list 请求的 appends（如 'primary_unit.unit_name' → 'primary_unit'）。 */
export function buildAppendFields(fields: Array<string | undefined | null>): string[] {
  const result: string[] = [];
  for (const field of fields || []) {
    if (!field) continue;
    const top = String(field).split('.').filter(Boolean)[0];
    if (top && !result.includes(top)) {
      result.push(top);
    }
  }
  return result;
}

/**
 * 分页查询必须带排序：外部数据源中没有主键的表，服务端按空主键排序生成 SQL 时会抛
 * “Cannot read properties of null (reading 'replace')”。优先用主键/过滤键，其次用匹配字段兜底。
 */
export function buildLookupSort(config: LookupConfig | undefined, filterTargetKey?: string | string[]): string[] {
  const keys = Array.isArray(filterTargetKey) ? filterTargetKey : filterTargetKey ? [filterTargetKey] : [];
  const candidate = [...keys, config?.targetField, ...(config?.searchFields || [])].find(
    (name): name is string => typeof name === 'string' && !!name,
  );
  return candidate ? [candidate] : [];
}

/** 从查找回填配置收集所需的 append 字段：匹配字段、搜索字段、展示字段与所有映射来源字段。 */
export function collectLookupRecordAppends(
  config: LookupConfig | undefined,
  isAssociationPath?: (topField: string) => boolean,
): string[] {
  if (!config) return [];
  const appends = buildAppendFields([
    config.targetField,
    ...(config.searchFields || []),
    ...(config.displayFields || []),
    ...(config.mappings || []).map((mapping) => mapping?.sourceField),
  ]);
  // 普通字段本来就会随记录返回，无需 append；部分数据源（尤其外部数据源）对非关联 append 会直接报错
  return isAssociationPath ? appends.filter(isAssociationPath) : appends;
}

/** 生成“顶层字段是否为关联字段”的判断函数，用于把 append 限定在关联路径上。 */
export function createAssociationPathMatcher(collection: any): (topField: string) => boolean {
  return (topField: string) => {
    const field = collection?.getField?.(topField);
    return !!field?.targetCollection || !!field?.target;
  };
}

/**
 * 通用批量解析：按 matchFields 依次对去重后的文本做 $in 分块精确查询，
 * 前一个字段命中的文本不再参与后续字段，保证匹配顺序（先到先得）。
 */
export async function resolveRecordsByFields(
  api: any,
  dataSourceKey: string | undefined,
  collectionName: string,
  matchFields: Array<string | undefined | null>,
  texts: string[],
  appends: string[] = [],
  sort: string[] = [],
): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  const fields = (matchFields || [])
    .filter((field): field is string => !!field)
    .filter((field, index, list) => list.indexOf(field) === index);
  if (!api || !collectionName || !fields.length || !texts.length) return map;
  const unique = Array.from(new Set(texts.map((text) => text.trim()).filter(Boolean)));
  if (!unique.length) return map;

  const CHUNK_SIZE = 100;
  const putItems = (items: any[], keyField: string) => {
    for (const item of items) {
      const key = normalizeKey(item?.[keyField]);
      if (key && !map.has(key)) {
        map.set(key, item);
      }
    }
  };
  const params: RequestListParams = { page: 1 };
  if (appends.length) {
    params.appends = appends;
  }
  if (sort.length) {
    params.sort = sort;
  }

  for (let index = 0; index < unique.length; index += CHUNK_SIZE) {
    let remaining = unique.slice(index, index + CHUNK_SIZE);
    for (const field of fields) {
      if (!remaining.length) break;
      params.pageSize = remaining.length;
      params.filter = JSON.stringify({ [field]: { $in: remaining } });
      try {
        const { items } = await requestList(api, dataSourceKey, collectionName, { ...params });
        putItems(items, field);
      } catch {
        // 整组查询失败（如把非数字文本拼进数字字段触发的类型错误）时，
        // 逐条降级查询：成功的并入映射，无法查询的单条保持未匹配，避免影响其它数据。
        for (const token of remaining) {
          try {
            params.pageSize = 1;
            params.filter = JSON.stringify({ [field]: { $in: [token] } });
            const { items } = await requestList(api, dataSourceKey, collectionName, { ...params });
            putItems(items, field);
          } catch {
            // 忽略单条无法匹配的文本
          }
        }
      }
      remaining = remaining.filter((text) => !map.has(normalizeKey(text)));
    }
  }
  return map;
}

/**
 * 批量按查找配置解析粘贴文本 → 目标记录。匹配字段顺序：
 * 先按 config.targetField 精确匹配，再按配置的 searchFields 依次兜底。
 * 返回 文本(trim 后) → 记录 的映射，未命中的文本不在映射内。
 */
export async function resolveLookupRecordsByText(
  api: any,
  dataSourceKey: string | undefined,
  config: LookupConfig | undefined,
  texts: string[],
  isAssociationPath?: (topField: string) => boolean,
): Promise<Map<string, any>> {
  if (!api || !config?.targetCollection || !config?.targetField || !texts.length) {
    return new Map<string, any>();
  }
  return resolveRecordsByFields(
    api,
    resolveLookupDataSourceKey(config, dataSourceKey),
    config.targetCollection,
    [config.targetField, ...(config.searchFields || [])],
    texts,
    collectLookupRecordAppends(config, isAssociationPath),
    buildLookupSort(config),
  );
}

export function applyLookupFill(
  row: Record<string, any>,
  config: LookupConfig,
  record: any,
  columns?: EnhancedColumnConfig[],
): Record<string, any> {
  const next = { ...row };
  for (const mapping of config.mappings || []) {
    if (!mapping?.targetColumn) {
      continue;
    }
    const sourceValue = get(record, mapping.sourceField);
    if (sourceValue !== undefined) {
      const column = columns?.find((item) => item.dataIndex === mapping.targetColumn);
      next[mapping.targetColumn] = coerceLookupValue(sourceValue, column?.field);
    }
  }
  return next;
}

export function clearLookupFields(row: Record<string, any>, config: LookupConfig): Record<string, any> {
  const next = { ...row };
  for (const mapping of config.mappings || []) {
    if (mapping?.targetColumn) {
      next[mapping.targetColumn] = undefined;
    }
  }
  return next;
}
