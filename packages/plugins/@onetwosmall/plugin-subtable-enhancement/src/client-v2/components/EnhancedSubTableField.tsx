/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CopyOutlined, DeleteOutlined, SearchOutlined, ZoomInOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Checkbox, Form, Popconfirm, Space, Table, Tag, Tooltip, message as antdMessage } from 'antd';
import { css } from '@emotion/css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useT } from '../locale';
import {
  appendRow,
  copyRowAt,
  getSubTableRowIdentity,
  normalizeSubTableRows,
  parsePasteText,
  applyPasteMatrix,
  removeRowAt,
  type PasteTarget,
} from '../utils/paste';
import { ROW_AUDIT_INTERFACES } from '../utils/clone';
import { recalcFormulas } from '../utils/formula';
import {
  collectAssociationPasteTexts,
  collectBelongsToColumnIndexes,
  collectLookupPasteTexts,
  fetchAssociationRecordById,
  getAssociationColumnMeta,
  getAssociationFillMeta,
  isBelongsToAssociationColumn,
  resolveAssociationLookupFill,
  resolveAssociationRecordsByText,
} from '../utils/association';
import {
  clearLookupFields,
  collectLookupRecordAppends,
  createAssociationPathMatcher,
  isCrossDataSourceLookup,
  lookupRecord,
  resolveLookupDataSourceKey,
  resolveLookupRecordsByText,
} from '../utils/lookup';
import { createRow, type EnhancedColumnConfig, type EnhancedSubTableRow, type LookupConfig } from '../utils/types';
import { syncColumnDisabled } from '../utils/columnDisabled';
import { ActionsColumnSettings } from './ActionsColumnSettings';
import { AddFieldColumn } from './AddFieldColumn';
import { CopyFieldsButton } from './CopyFieldsButton';
import { LookupPickerModal } from './LookupPickerModal';

type NamePath = Array<string | number>;

function isSamePathPrefix(prefix: NamePath, path: NamePath) {
  if (!prefix.length || prefix.length > path.length) return false;
  return prefix.every((segment, index) => segment === path[index]);
}

function isRelatedPath(a: NamePath, b: NamePath) {
  return isSamePathPrefix(a, b) || isSamePathPrefix(b, a);
}

function normalizeChangedPath(path: unknown): NamePath | null {
  const rawPath = Array.isArray(path) ? path : typeof path === 'string' ? [path] : null;
  if (!rawPath) return null;
  const normalized = rawPath
    .flatMap((segment) => {
      if (typeof segment === 'number') return [String(segment)];
      if (typeof segment !== 'string') return [];
      return segment.split('.');
    })
    .filter((part) => part.length > 0);
  return normalized.length ? normalized : null;
}

function shouldRefreshForChangedPaths(fieldPath: unknown, changedPaths: unknown) {
  const currentFieldPath = normalizeChangedPath(fieldPath);
  if (!currentFieldPath) return false;
  const paths = Array.isArray(changedPaths) ? changedPaths : [];
  return paths.some((path) => {
    const changedPath = normalizeChangedPath(path);
    return changedPath ? isRelatedPath(currentFieldPath, changedPath) : false;
  });
}

function stripGhostKey(row: EnhancedSubTableRow): EnhancedSubTableRow {
  if (!row || !('_ghost' in row)) return row;
  const { _ghost, ...rest } = row;
  return rest;
}

function initRows(value: any[] | undefined, seedBlank: boolean): EnhancedSubTableRow[] {
  const source = (Array.isArray(value) ? normalizeSubTableRows(value) : []).map(stripGhostKey);
  if (source.length) {
    // 同一行对象在 value 中被复用两次时（外部赋值复用了同一引用），克隆后出现的重复引用，保证每行可独立编辑
    const seen = new Set<object>();
    return source.map((row) => {
      if (!row || typeof row !== 'object') return row;
      if (!seen.has(row)) {
        seen.add(row);
        return row;
      }
      return { ...row };
    });
  }
  // 新增（create）表单默认给一行空行便于直接录入；编辑表单按实际数据显示（空则空）
  return seedBlank ? [createRow()] : [];
}

/**
 * 构建用于选择弹窗/回填的有效查找配置。关联下拉列允许 targetCollection/targetField
 * 留空：此处按字段自身推导目标集合与标题字段，运行期始终按“标题字段→主键”匹配。
 */
function resolvePickerLookup(column: EnhancedColumnConfig | undefined): LookupConfig | null {
  if (!column?.lookup) return null;
  if (!isBelongsToAssociationColumn(column)) return column.lookup;
  const field = column.field;
  const titleField = column.titleField || field?.targetCollectionTitleFieldName;
  return {
    ...column.lookup,
    targetCollection: column.lookup.targetCollection || field?.target || '',
    targetField: column.lookup.targetField || titleField || '',
    searchFields: column.lookup.searchFields?.length ? column.lookup.searchFields : titleField ? [titleField] : [],
  };
}

export interface EnhancedSubTableFieldProps {
  model?: any;
  columns?: any[];
  components?: any;
  enhancedColumns?: EnhancedColumnConfig[];
  disabled?: boolean;
  allowAddNew?: boolean;
  allowSelectExistingRecord?: boolean;
  onSelectExitRecordClick?: (setCurrentPage: (page: number) => void, currentPageSize: number) => void;
  allowDisassociation?: boolean;
  pageSize?: number;
  allowCreate?: boolean;
  isConfigMode?: boolean;
  isCreateForm?: boolean;
  parentFieldIndex?: any;
  parentItem?: any;
  resetPage?: string;
  filterTargetKey?: string | string[];
  getCurrentValue?: () => any[];
  fieldPathArray?: any;
  formValuesChangeEmitter?: any;
  onResetFieldValue?: () => void;
  onChange?: (value: any[]) => void;
  allowBatchDelete?: boolean;
  allowClearAll?: boolean;
  allowCopyRow?: boolean;
  copyFields?: string[];
  allowPaste?: boolean;
  actionsColumnWidth?: number;
  actionsColumnFixed?: 'left' | 'right';
  api?: any;
  dataSourceKey?: string;
}

export function EnhancedSubTableField(props: EnhancedSubTableFieldProps) {
  const t = useT();
  const {
    components,
    columns,
    enhancedColumns = [],
    disabled,
    allowAddNew,
    allowSelectExistingRecord,
    onSelectExitRecordClick,
    pageSize,
    allowCreate,
    isConfigMode,
    isCreateForm,
    parentFieldIndex,
    parentItem,
    resetPage,
    filterTargetKey = 'id',
    getCurrentValue,
    fieldPathArray,
    formValuesChangeEmitter,
    onResetFieldValue,
    onChange,
    allowBatchDelete = true,
    allowClearAll = true,
    allowCopyRow = true,
    copyFields,
    allowPaste = true,
    actionsColumnWidth = 80,
    actionsColumnFixed = 'right',
    api,
    dataSourceKey,
  } = props;

  // 优先使用上下文绑定的 message（跟随应用语言），回退到 antd 静态 message
  const ctxMessage = props.model?.context?.message;
  const notify = useMemo(
    () => ({
      success: (content: any) => (ctxMessage?.success ?? antdMessage.success)(content),
      warning: (content: any) => (ctxMessage?.warning ?? antdMessage.warning)(content),
      info: (content: any) => (ctxMessage?.info ?? antdMessage.info)(content),
      error: (content: any) => (ctxMessage?.error ?? antdMessage.error)(content),
    }),
    [ctxMessage],
  );

  // 新增表单默认为一行空行；仅当可编辑且允许新增时才补空行，编辑表单按实际数据显示
  const canAddRows = allowCreate !== false && allowAddNew !== false && !disabled;
  const seedBlank = !!isCreateForm && canAddRows;

  const [currentPage, setCurrentPage] = useState(1);
  const [currentPageSize, setCurrentPageSize] = useState(pageSize);
  const [rows, setRows] = useState<EnhancedSubTableRow[]>(() => initRows(getCurrentValue?.() ?? [], seedBlank));
  const [selectedRowKeys, setSelectedRowKeys] = useState<any[]>([]);
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null);
  const [pickerState, setPickerState] = useState<{ rowIndex: number; dataIndex: string } | null>(null);
  // 粘贴后 +1，用于重建单元格（下拉/日期等带本地展示状态的字段需要从新值重新挂载）
  const [pasteTick, setPasteTick] = useState(0);
  const [, forceRefresh] = useState(0);

  const rowsRef = useRef(rows);
  const pickerStateRef = useRef(pickerState);
  const lastWrittenRef = useRef('[]');
  // 首次挂载（含公式首次重算）视为程序化初始化，不回写表单，避免把子表格字段标记为“用户已修改”
  const didInitWriteRef = useRef(false);
  const didInitFormulaRef = useRef(false);
  const pendingLookupsRef = useRef<PasteTarget[]>([]);
  // 粘贴预解析结果：dataIndex → (文本 → 目标记录)；未命中的文本以 undefined 值占位，
  // 让 runLookupTasks 直接判定失败而无需再发请求
  const pendingLookupRecordsRef = useRef<Record<string, Map<string, any>>>({});
  // 关联下拉列（带 lookup 回填）原生选择 → 回填触发相关状态
  const enhancedColumnsRef = useRef(enhancedColumns);

  // 关联列签名是否已完成首轮登记（避免挂载时对历史数据触发回填）
  const assocSignatureSeededRef = useRef(false);

  // 关联列回填后短暂抑制“表单→行”同步的时间戳
  const suppressFormSyncUntilRef = useRef(0);
  const assocPendingRef = useRef(false);
  const assocLastSigRef = useRef<Map<string, string>>(new Map());
  const assocPasteFilledRef = useRef<Set<string>>(new Set());
  // 列集合标识：字段禁用期间若增删列，需要为新列补做禁用透传
  const columnsKey = useMemo(
    () => (columns ?? []).map((column: any) => column?.dataIndex ?? column?.key ?? '').join('|'),
    [columns],
  );

  // 字段级 disabled 透传到列模型：禁用时所有单元格不可编辑；恢复后还原列自身禁用。
  // 快照保存在模块级 WeakMap（见 syncColumnDisabled），因此组件重新挂载后仍能正确还原。
  useEffect(() => {
    const model = props.model;
    if (!model?.mapSubModels) return;
    const columnModels = model.mapSubModels('columns', (column: any) => column) ?? [];
    syncColumnDisabled(columnModels, !!disabled);
  }, [props.model, disabled, columnsKey]);

  useEffect(() => {
    enhancedColumnsRef.current = enhancedColumns;
  }, [enhancedColumns]);

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    pickerStateRef.current = pickerState;
  }, [pickerState]);

  useEffect(() => {
    setCurrentPageSize(pageSize);
  }, [pageSize]);

  useEffect(() => {
    resetPage && setCurrentPage(1);
  }, [resetPage]);

  // 写入表单值
  useEffect(() => {
    const projected = rows.map(stripGhostKey);
    const key = JSON.stringify(projected);
    if (!didInitWriteRef.current) {
      // 首次挂载：只记录初始值，不回写表单。回写会经 antd 的 updateValue 触发 onValuesChange，
      // 进而被 FormBlockModel 标记为“用户已修改”，导致未编辑也提示“未保存修改”。
      didInitWriteRef.current = true;
      lastWrittenRef.current = key;
      return;
    }
    if (key !== lastWrittenRef.current) {
      lastWrittenRef.current = key;
      onChange?.(projected);
    }
  }, [onChange, rows]);

  // 外部表单值变化 → 重新初始化行。子表格单元格由原生编辑器直接写入表单，
  // 本地 rows 可能滞后；凡表单值（含单元格提交）与我们最近一次写入不一致就重同步，
  // 避免 copy/add 等基于 rows 的操作把单元格刚改的数据覆盖回旧值。
  useEffect(() => {
    if (!formValuesChangeEmitter?.on || !formValuesChangeEmitter?.off) return;
    const listener = (payload: any) => {
      if (!shouldRefreshForChangedPaths(fieldPathArray, payload?.changedPaths)) return;

      // 关联列回填写入行数据后，表单可能回传尚未包含回填值的快照，此窗口内忽略
      if (Date.now() < suppressFormSyncUntilRef.current) {
        return;
      }

      // 关联下拉列（带 lookup 回填）的单元格值由原生下拉直接写入表单，
      // 当变更路径命中该列（叶子）时标记“需要回填”，由下方 effect 统一处理。
      const assocLookupIndexes = enhancedColumnsRef.current
        .filter((column) => isBelongsToAssociationColumn(column) && !!column.lookup)
        .map((column) => column.dataIndex);
      const basePath = (normalizeChangedPath(fieldPathArray) ?? []).map(String);
      const hitAssocLeaf = (Array.isArray(payload?.changedPaths) ? payload.changedPaths : []).some((path) => {
        const segments = normalizeChangedPath(path);
        if (!segments || segments.length !== basePath.length + 2) return false;
        if (!basePath.every((segment, index) => segments[index] === segment)) return false;
        return assocLookupIndexes.includes(String(segments[segments.length - 1]));
      });
      if (hitAssocLeaf) {
        assocPendingRef.current = true;
      }

      const latest = getCurrentValue?.();
      const latestArray = Array.isArray(latest) ? latest : [];
      if (JSON.stringify(latestArray) !== lastWrittenRef.current) {
        setRows(initRows(latestArray, seedBlank));
      } else {
        forceRefresh((v) => v + 1);
      }
    };
    formValuesChangeEmitter.on('formValuesChange', listener);
    return () => {
      formValuesChangeEmitter.off('formValuesChange', listener);
    };
  }, [fieldPathArray, formValuesChangeEmitter, getCurrentValue, seedBlank]);

  useEffect(() => {
    if (!formValuesChangeEmitter?.on || !formValuesChangeEmitter?.off || !onResetFieldValue) return;
    const listener = () => {
      onResetFieldValue();
      forceRefresh((v) => v + 1);
    };
    formValuesChangeEmitter.on('onFieldReset', listener);
    return () => {
      formValuesChangeEmitter.off('onFieldReset', listener);
    };
  }, [formValuesChangeEmitter, onResetFieldValue]);

  // 外部同步：加载/重置/规则赋值等一次性重同步
  useEffect(() => {
    const latest = getCurrentValue?.();
    const latestArray = Array.isArray(latest) ? latest : [];
    if (JSON.stringify(latestArray) !== lastWrittenRef.current) {
      setRows(initRows(latestArray, seedBlank));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 公式即时计算
  useEffect(() => {
    if (!enhancedColumns.some((column) => column.formula)) return;
    const isFirstRun = !didInitFormulaRef.current;
    didInitFormulaRef.current = true;
    setRows((prev) => {
      const result = recalcFormulas(prev, enhancedColumns);
      if (!result.changed) return prev;
      if (isFirstRun) {
        // 首次重算视为程序化初始化：同步基准值，避免随后的回写触发“用户已修改”标记
        lastWrittenRef.current = JSON.stringify(result.rows.map(stripGhostKey));
      }
      return result.rows;
    });
  }, [enhancedColumns, rows]);

  // 粘贴后批量查找验证
  useEffect(() => {
    if (!pendingLookupsRef.current.length) return;
    const tasks = pendingLookupsRef.current;
    pendingLookupsRef.current = [];
    runLookupTasks(tasks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const reseedIfEmpty = useCallback(
    (next: EnhancedSubTableRow[]): EnhancedSubTableRow[] => (next.length === 0 && seedBlank ? [createRow()] : next),
    [seedBlank],
  );

  const handleCellChange = useCallback((rowIdx: number, dataIndex: string, value: any) => {
    setRows((prev) => {
      const next = [...prev];
      const current = next[rowIdx];
      if (!current) return prev;
      next[rowIdx] = {
        ...current,
        [dataIndex]: value?.target?.value ?? value,
      };
      return next;
    });
    setSelectedRowKeys([]);
  }, []);

  const handleAdd = useCallback(() => {
    if (allowCreate === false) return;
    setRows((prev) => {
      const next = appendRow(prev);
      setCurrentPage(Math.max(1, Math.ceil(next.length / currentPageSize)));
      return next;
    });
    setSelectedRowKeys([]);
  }, [allowCreate, currentPageSize]);

  const handleDeleteRow = useCallback(
    (rowIdx: number) => {
      setRows((prev) => {
        const next = reseedIfEmpty(removeRowAt(prev, rowIdx));
        const lastPage = Math.max(1, Math.ceil(next.length / currentPageSize));
        setCurrentPage((page) => (page > lastPage ? lastPage : page));
        return next;
      });
      setSelectedRowKeys([]);
    },
    [currentPageSize, reseedIfEmpty],
  );

  const handleBatchDelete = useCallback(() => {
    if (!selectedRowKeys.length) return;
    const identitySet = new Set(selectedRowKeys);
    setRows((prev) => {
      const remaining = prev.filter((row, index) => {
        const identity = getSubTableRowIdentity(row, filterTargetKey) ?? `row:${index}`;
        return !identitySet.has(identity);
      });
      const next = reseedIfEmpty(remaining);
      const lastPage = Math.max(1, Math.ceil(next.length / currentPageSize));
      setCurrentPage((page) => (page > lastPage ? lastPage : page));
      return next;
    });
    setSelectedRowKeys([]);
    notify.success(t('Batch delete'));
  }, [currentPageSize, filterTargetKey, notify, reseedIfEmpty, selectedRowKeys, t]);

  // 全部删除：一次清空子表格所有行（跨分页），新增表单仍保留一行空行便于继续录入
  const handleClearAll = useCallback(() => {
    setRows(() => reseedIfEmpty([]));
    setCurrentPage(1);
    setSelectedRowKeys([]);
    notify.success(t('All rows deleted'));
  }, [notify, reseedIfEmpty, t]);

  // 系统审计字段（按 interface 识别，兼容字段名被自定义）：复制行时必须重置，
  // 让新记录由服务端记录本次复制的时间与操作人
  const auditFieldIndexes = useMemo(
    () =>
      enhancedColumns
        .filter(
          (column) =>
            typeof column.field?.interface === 'string' &&
            (ROW_AUDIT_INTERFACES as readonly string[]).includes(column.field.interface),
        )
        .map((column) => column.dataIndex),
    [enhancedColumns],
  );

  const handleCopyRow = useCallback(
    (rowIdx: number) => {
      const source = rowsRef.current[rowIdx];
      if (!source) return;
      // 先失焦提交单元格内未写完的内容，再以表单里的最新提交值为快照复制，
      // 避免复制到旧值，也不会把源行单元格刚填的数据覆盖回旧值
      const activeElement = document.activeElement as HTMLElement | null;
      activeElement?.blur?.();
      setRows((prev) => {
        const live = getCurrentValue?.();
        const liveArray = Array.isArray(live) ? live : null;
        const sourceOverride = liveArray && rowIdx >= 0 && rowIdx < liveArray.length ? liveArray[rowIdx] : undefined;
        return (
          copyRowAt(prev, rowIdx, {
            filterTargetKey,
            sourceOverride,
            fields: copyFields,
            auditFields: auditFieldIndexes,
          }) ?? prev
        );
      });
      setSelectedRowKeys([]);
      notify.success(t('Row copied'));
    },
    [auditFieldIndexes, copyFields, filterTargetKey, getCurrentValue, notify, t],
  );

  // belongsTo 关联列 dataIndex 集合：查找回填落到这些列时需写成记录对象
  const belongsToIndexes = useMemo(() => collectBelongsToColumnIndexes(enhancedColumns), [enhancedColumns]);

  // 已被映射占用的目标列：这些列的值由映射决定，不再用匹配字段值覆盖
  const mappedTargetColumns = useMemo(() => {
    const set = new Set<string>();
    enhancedColumns.forEach((column) => {
      (column.lookup?.mappings || []).forEach((mapping) => {
        if (mapping?.targetColumn) {
          set.add(mapping.targetColumn);
        }
      });
    });
    return set;
  }, [enhancedColumns]);

  // 目标表可能位于外部数据源：append 只保留关联路径（普通字段随记录返回）
  const resolveAssociationMatcher = useCallback(
    (lookup: LookupConfig) => {
      const dataSourceManager = props.model?.context?.dataSourceManager;
      const targetKey = resolveLookupDataSourceKey(lookup, dataSourceKey);
      const collection = targetKey
        ? dataSourceManager?.getDataSource?.(targetKey)?.getCollection?.(lookup.targetCollection)
        : undefined;
      return collection ? createAssociationPathMatcher(collection) : undefined;
    },
    [dataSourceKey, props.model],
  );

  const runLookupTasks = useCallback(
    async (tasks: PasteTarget[]) => {
      if (!api || !tasks.length) return;
      let ok = 0;
      let fail = 0;
      for (const task of tasks) {
        const enhancedCol = enhancedColumns.find((column) => column.dataIndex === task.dataIndex);
        if (!enhancedCol?.lookup) continue;
        const lookup = enhancedCol.lookup;
        const row = rowsRef.current[task.rowIndex];
        const value = String(row?.[task.dataIndex] ?? '').trim();
        if (!value) continue;
        let record: any = null;
        const preResolved = pendingLookupRecordsRef.current[task.dataIndex];
        if (preResolved?.has(value)) {
          // 粘贴时已批量解析：命中返回记录，未命中以 undefined 占位直接判为失败
          record = preResolved.get(value) ?? null;
        } else {
          try {
            record = await lookupRecord(api, dataSourceKey, lookup, value);
          } catch {
            record = null;
          }
        }
        if (record) {
          const current = rowsRef.current[task.rowIndex];
          if (current) {
            const filled = await resolveAssociationLookupFill(
              api,
              dataSourceKey,
              current,
              lookup,
              record,
              enhancedColumns,
              belongsToIndexes,
            );
            setRows((prev) => {
              const next = [...prev];
              if (!next[task.rowIndex]) return prev;
              next[task.rowIndex] = filled;
              return next;
            });
          }
          ok += 1;
        } else {
          setRows((prev) => {
            const next = [...prev];
            const current = next[task.rowIndex];
            if (!current) return prev;
            next[task.rowIndex] = {
              ...current,
              [task.dataIndex]: '',
              ...clearLookupFields(current, lookup),
            };
            return next;
          });
          fail += 1;
        }
      }
      pendingLookupRecordsRef.current = {};
      if (tasks.length === 1 && ok) {
        notify.success(
          t('{{name}} validated', { name: String(rowsRef.current[tasks[0].rowIndex]?.[tasks[0].dataIndex] ?? '') }),
        );
      } else if (tasks.length === 1 && fail) {
        notify.warning(
          t('{{value}} not found, cleared', {
            value: String(rowsRef.current[tasks[0].rowIndex]?.[tasks[0].dataIndex] ?? ''),
          }),
        );
      } else if (tasks.length > 1) {
        notify.info(t('Lookup validated: {{ok}} passed, {{fail}} invalid', { ok, fail }));
      }
    },
    [api, belongsToIndexes, dataSourceKey, enhancedColumns, notify, t],
  );

  const handleCellPaste = useCallback(
    async (event: React.ClipboardEvent, startRowIdx: number, startColIdx: number) => {
      if (!allowPaste) return;
      const clipboardData = event.clipboardData || (event as any).originalEvent?.clipboardData;
      const text = clipboardData?.getData('text/plain');
      if (!text) return;
      const matrix = parsePasteText(text);
      if (!matrix.length) return;
      event.preventDefault();
      event.stopPropagation();

      // 关联（下拉）列：先按显示文本批量解析目标记录，再执行矩阵写入。
      // 逐列独立解析：任一列的匹配失败（如个别值触发查询错误）不影响其它列/其它行继续成功。
      const assocRecords: Record<string, Map<string, any>> = {};
      const associationTasks = collectAssociationPasteTexts(matrix, startRowIdx, startColIdx, enhancedColumns);
      if (associationTasks.length && api) {
        await Promise.all(
          associationTasks.map(async ({ columnIndex, texts }) => {
            const column = enhancedColumns[columnIndex];
            const meta = getAssociationColumnMeta(column, dataSourceKey);
            if (!meta) return;
            try {
              // 关联下拉列若配置了回填，一并把回填所需来源字段 append 查回
              // 只 append 关联路径：外部数据源对非关联 append 会报错
              const appends = column.lookup
                ? collectLookupRecordAppends(
                    column.lookup,
                    createAssociationPathMatcher(column.field?.targetCollection),
                  )
                : [];
              const recordMap = await resolveAssociationRecordsByText(api, meta, texts, appends);
              assocRecords[meta.dataIndex] = recordMap;
            } catch {
              // 该列解析失败：不写入记录映射，单元格将按“未匹配”保留原文并汇总提示
            }
          }),
        );
      }

      // 查找回填列：按列批量解析粘贴文本 → 目标记录，粘贴后不再逐格发请求。
      // 未命中的文本以 undefined 占位，runLookupTasks 直接判失败并保留原文供提示。
      try {
        const lookupTasks = collectLookupPasteTexts(matrix, startRowIdx, startColIdx, enhancedColumns);
        if (lookupTasks.length && api) {
          const resolved: Array<{ dataIndex: string; texts: string[]; recordMap: Map<string, any> }> = [];
          await Promise.all(
            lookupTasks.map(async ({ columnIndex, texts }) => {
              const column = enhancedColumns[columnIndex];
              if (!column?.lookup) return;
              const recordMap = await resolveLookupRecordsByText(
                api,
                dataSourceKey,
                column.lookup,
                texts,
                resolveAssociationMatcher(column.lookup),
              );
              resolved.push({ dataIndex: column.dataIndex, texts, recordMap });
            }),
          );
          for (const { dataIndex, texts, recordMap } of resolved) {
            const mapWithMissing = new Map(recordMap);
            for (const text of texts) {
              const key = text.trim();
              if (key && !mapWithMissing.has(key)) {
                mapWithMissing.set(key, undefined);
              }
            }
            pendingLookupRecordsRef.current[dataIndex] = mapWithMissing;
          }
        }
      } catch {
        // 解析失败时回退到逐格校验路径
        pendingLookupRecordsRef.current = {};
      }

      const result = applyPasteMatrix(rowsRef.current, startRowIdx, startColIdx, matrix, enhancedColumns, assocRecords);
      if (result.lookupTargets.length) {
        pendingLookupsRef.current.push(...result.lookupTargets);
      }

      // 关联列未命中的提示单独汇总，其它类型 issue 仍按原文保留提示
      const nonAssocIssues = result.issues.filter((issue) => {
        const column = enhancedColumns.find((c) => c.dataIndex === issue.dataIndex);
        return !column || !isBelongsToAssociationColumn(column);
      });
      if (nonAssocIssues.length) {
        notify.warning(
          t('{{count}} cells could not be converted and were kept as text', { count: nonAssocIssues.length }),
        );
      }

      // 关联列匹配统计：命中多少、哪些值未命中（成功行/列不受影响）
      let assocOk = 0;
      const assocFailed: string[] = [];
      const assocFailedUnique: string[] = [];
      for (let ri = 0; ri < matrix.length; ri++) {
        for (let ci = 0; ci < matrix[ri].length; ci++) {
          const column = enhancedColumns[startColIdx + ci];
          if (!column || !isBelongsToAssociationColumn(column)) continue;
          const text = matrix[ri][ci].trim();
          if (!text) continue;
          if (assocRecords[column.dataIndex]?.has(text)) {
            assocOk += 1;
          } else {
            assocFailed.push(text);
            if (!assocFailedUnique.includes(text)) {
              assocFailedUnique.push(text);
            }
          }
        }
      }
      if (assocFailed.length) {
        const base = t('Association paste: {{ok}} matched, {{fail}} not found', {
          ok: assocOk,
          fail: assocFailed.length,
        });
        const examples = t('Not matched: {{names}}', {
          names: assocFailedUnique.slice(0, 3).join(', '),
        });
        notify.warning(`${base} ${examples}`);
      }

      // 关联下拉列（belongsTo + lookup 回填）粘贴命中记录 → 单元格写入记录对象并同步回填映射列
      const assocFillTargets: Array<{ rowIndex: number; dataIndex: string; record: any }> = [];
      const assocFilledKeys = new Set<string>();
      for (let ri = 0; ri < matrix.length; ri++) {
        const rowIndex = startRowIdx + ri;
        const rowForKey = result.rows[rowIndex];
        if (!rowForKey) continue;
        for (let ci = 0; ci < matrix[ri].length; ci++) {
          const column = enhancedColumns[startColIdx + ci];
          if (!column || !column.lookup || !isBelongsToAssociationColumn(column)) continue;
          const text = matrix[ri][ci].trim();
          if (!text) continue;
          const record = assocRecords[column.dataIndex]?.get(text);
          if (!record) continue;
          assocFillTargets.push({ rowIndex, dataIndex: column.dataIndex, record });
          const rowKey = getSubTableRowIdentity(rowForKey, filterTargetKey) ?? `row:${rowIndex}`;
          assocFilledKeys.add(`${rowKey}:${column.dataIndex}`);
        }
      }
      let nextRows = reseedIfEmpty(result.rows);
      if (assocFillTargets.length) {
        const copy = [...nextRows];
        for (const target of assocFillTargets) {
          const lookup = enhancedColumns.find((column) => column.dataIndex === target.dataIndex)?.lookup;
          if (!lookup) continue;
          const row = copy[target.rowIndex];
          if (!row) continue;
          const filled = await resolveAssociationLookupFill(
            api,
            dataSourceKey,
            row,
            lookup,
            target.record,
            enhancedColumns,
            belongsToIndexes,
          );
          copy[target.rowIndex] = { ...filled, [target.dataIndex]: target.record };
        }
        nextRows = copy;
      }
      if (assocFilledKeys.size) {
        assocPasteFilledRef.current = new Set([...assocPasteFilledRef.current, ...assocFilledKeys]);
      }
      setRows(nextRows);
      // 重建单元格，让下拉/日期等带本地展示状态的字段立即从新值刷新
      setPasteTick((value) => value + 1);
      // 粘贴内容若落在当前页之后，自动跳到包含最后一行粘贴数据的页，便于查看新增行
      const pastedCount = result.rows.length;
      const lastPastedIndex = startRowIdx + result.rowCount - 1;
      const targetPage = Math.max(
        1,
        Math.ceil(Math.min(pastedCount, Math.max(0, lastPastedIndex) + 1) / currentPageSize),
      );
      setCurrentPage((page) => (page < targetPage ? targetPage : page));
      setSelectedRowKeys([]);
    },
    [
      allowPaste,
      api,
      belongsToIndexes,
      currentPageSize,
      dataSourceKey,
      enhancedColumns,
      filterTargetKey,
      notify,
      reseedIfEmpty,
      resolveAssociationMatcher,
      t,
    ],
  );

  const handleCellKeyDown = useCallback(
    (event: React.KeyboardEvent, rowIndex: number, enhancedCol: EnhancedColumnConfig) => {
      if (event.key !== 'Enter' || !enhancedCol.lookup) return;
      // 关联下拉列使用原生下拉选择，不参与“回车文本校验”
      if (isBelongsToAssociationColumn(enhancedCol)) return;
      event.preventDefault();
      runLookupTasks([{ rowIndex, dataIndex: enhancedCol.dataIndex }]);
    },
    [runLookupTasks],
  );

  const handleLookupPick = useCallback(
    async (record: any) => {
      const state = pickerStateRef.current;
      if (!state) return;
      const { rowIndex, dataIndex } = state;
      const enhancedCol = enhancedColumns.find((column) => column.dataIndex === dataIndex);
      if (!enhancedCol?.lookup) {
        setPickerState(null);
        return;
      }
      const lookup = enhancedCol.lookup;
      const current = rowsRef.current[rowIndex];
      if (current) {
        const filled = await resolveAssociationLookupFill(
          api,
          dataSourceKey,
          current,
          lookup,
          record,
          enhancedColumns,
          belongsToIndexes,
        );
        let row = filled;
        if (isBelongsToAssociationColumn(enhancedCol)) {
          // 关联下拉列：单元格写入目标记录对象（下拉框据此回显选中记录）；
          // 跨数据源查找只回填标量列，避免把外源记录写进本数据源的关联字段
          if (!isCrossDataSourceLookup(lookup, dataSourceKey)) {
            row = { ...filled, [dataIndex]: record };
          }
        } else if (!mappedTargetColumns.has(dataIndex)) {
          // 该列已被显式映射（例如把“性别”映射回查找列本身）时，以映射结果为准，
          // 不再用匹配字段值覆盖，避免空匹配值把回填结果清掉
          const targetValue = record?.[lookup.targetField];
          if (targetValue !== undefined && targetValue !== null && targetValue !== '') {
            row = { ...filled, [dataIndex]: targetValue };
          }
        }
        setRows((prev) => {
          const next = [...prev];
          if (!next[rowIndex]) return prev;
          next[rowIndex] = row;
          return next;
        });
      }
      setPickerState(null);
      setSelectedRowKeys([]);
    },
    [api, belongsToIndexes, dataSourceKey, enhancedColumns, mappedTargetColumns],
  );

  // 原生下拉直接选择关联记录 → 取回完整记录并自动回填映射列（选择即回填）。
  // 不依赖 formValuesChange 的 changedPaths（新建列、整体写回数组等场景命中不到关联叶子路径），
  // 改为按关联值签名变化自动检测；首次挂载只登记签名，避免覆盖已有数据。
  useEffect(() => {
    if (!api) return;
    const assocColumns = enhancedColumns.filter((column) => isBelongsToAssociationColumn(column) && !!column.lookup);
    if (!assocColumns.length || !rows.length) return;
    const seedingSignatures = !assocSignatureSeededRef.current;

    const pendingCells: Array<{
      rowIndex: number;
      column: EnhancedColumnConfig;
      meta: any;
      key: string;
      signature: string;
    }> = [];
    const signatureMap = assocLastSigRef.current;
    rows.forEach((row, rowIndex) => {
      if (!row) return;
      const rowKey = getSubTableRowIdentity(row, filterTargetKey) ?? `row:${rowIndex}`;
      for (const column of assocColumns) {
        const key = `${rowKey}:${column.dataIndex}`;
        const value = row[column.dataIndex];
        const meta = getAssociationFillMeta(column, dataSourceKey);
        if (!value || typeof value !== 'object' || !meta?.idField || !meta?.collectionName) continue;
        const idValue = value[meta.idField];
        if (idValue == null) continue;
        const signature = String(idValue);
        if (assocPasteFilledRef.current.has(key)) {
          // 粘贴路径已同步处理并填充，避免重复请求
          assocPasteFilledRef.current.delete(key);
          continue;
        }
        if (seedingSignatures) {
          // 首次挂载：只登记已有签名，不触发回填，避免覆盖历史数据
          signatureMap.set(key, signature);
          continue;
        }
        if (signatureMap.get(key) === signature) continue;
        pendingCells.push({ rowIndex, column, meta, key, signature });
      }
    });
    assocSignatureSeededRef.current = true;
    if (!pendingCells.length) return;
    for (const cell of pendingCells) {
      signatureMap.set(cell.key, cell.signature);
    }

    (async () => {
      const updates: Array<{
        rowIndex: number;
        column: EnhancedColumnConfig;
        record: any;
        filled: Record<string, any>;
        idField: string;
        signature: string;
      }> = [];
      for (const cell of pendingCells) {
        try {
          const lookup = cell.column.lookup;
          if (!lookup) continue;
          const recordValue = rows[cell.rowIndex]?.[cell.column.dataIndex];
          const idValue = recordValue?.[cell.meta.idField];
          const appends = collectLookupRecordAppends(lookup, resolveAssociationMatcher(lookup));
          const fullRecord = await fetchAssociationRecordById(api, cell.meta, idValue, appends);
          const record = fullRecord || recordValue;
          const current = rowsRef.current[cell.rowIndex];
          if (!current) continue;
          const filled = await resolveAssociationLookupFill(
            api,
            dataSourceKey,
            current,
            lookup,
            record,
            enhancedColumns,
            belongsToIndexes,
          );
          updates.push({
            rowIndex: cell.rowIndex,
            column: cell.column,
            record,
            filled,
            idField: cell.meta.idField,
            signature: cell.signature,
          });
        } catch {
          // 单个单元格回填失败不影响其它行
        }
      }
      if (!updates.length) return;
      // 回填刚写入行数据：短时间内忽略表单回传的旧快照，避免把回填结果覆盖掉
      suppressFormSyncUntilRef.current = Date.now() + 1500;
      // 不能在 effect 重跑时取消在途回填：选择关联记录本身会触发一次行重同步，
      // 若在请求返回前重跑，取消会让已经算好的回填结果被直接丢弃。
      // 改为写入前校验行内关联记录仍是发起请求时的那一条，避免覆盖用户之后的选择。
      setRows((prev) => {
        const next = [...prev];
        for (const update of updates) {
          const row = next[update.rowIndex];
          if (!row) continue;
          const value = row[update.column.dataIndex];
          const currentId = value && typeof value === 'object' ? value[update.idField] : undefined;
          if (String(currentId) !== update.signature) continue;
          next[update.rowIndex] = { ...update.filled, [update.column.dataIndex]: update.record };
        }
        return next;
      });
    })();
  }, [api, belongsToIndexes, dataSourceKey, enhancedColumns, filterTargetKey, resolveAssociationMatcher, rows]);

  const pagination = useMemo(
    () =>
      ({
        style: { position: 'absolute', right: '0px', bottom: '0px' },
        current: currentPage,
        pageSize: currentPageSize,
        total: rows.length,
        onChange: (page: number, size: number) => {
          setCurrentPage(page);
          setCurrentPageSize(size);
        },
        showSizeChanger: true,
        showTotal: () => t('Total {{count}} items', { count: rows.length }),
      }) as any,
    [currentPage, currentPageSize, rows, t],
  );

  const renderEnhancedCell = useCallback(
    (col: any, inner: any, pageRowIdx: number) => {
      const enhancedIndex = enhancedColumns.findIndex((column) => column.dataIndex === col.dataIndex);
      const enhancedCol = enhancedIndex >= 0 ? enhancedColumns[enhancedIndex] : undefined;
      // 公式列不再强制只读：直接渲染原生单元格（inner），由原生按列的“显示模式”决定
      // 可编辑 / 禁用 / 仅显示；公式结果已写入行数据，原生编辑器或展示组件会显示它。
      const isLookup = !!enhancedCol?.lookup && !enhancedCol?.formula && !disabled;
      return (
        <div
          className="nb-subtable-cell"
          style={{
            width: '100%',
            boxSizing: 'border-box',
            position: 'relative',
            paddingRight: isLookup ? 24 : undefined,
            backgroundColor: isLookup ? '#fffbe6' : undefined,
          }}
          onPaste={
            allowPaste && enhancedCol && !enhancedCol.formula
              ? (event) => handleCellPaste(event, pageRowIdx, enhancedIndex)
              : undefined
          }
          onKeyDown={
            isLookup && !isBelongsToAssociationColumn(enhancedCol)
              ? (event) => handleCellKeyDown(event, pageRowIdx, enhancedCol)
              : undefined
          }
        >
          {inner}
          {isLookup && (
            <SearchOutlined
              style={{
                position: 'absolute',
                right: 6,
                top: '50%',
                transform: 'translateY(-50%)',
                fontSize: 12,
                color: '#1677ff',
                cursor: 'pointer',
                zIndex: 10,
              }}
              onClick={(event) => {
                event.stopPropagation();
                setPickerState({ rowIndex: pageRowIdx, dataIndex: enhancedCol.dataIndex });
              }}
            />
          )}
        </div>
      );
    },
    [allowPaste, disabled, enhancedColumns, handleCellKeyDown, handleCellPaste],
  );

  const pagedDataSource = useMemo(() => {
    if (!rows.length) return [];
    const start = (currentPage - 1) * currentPageSize;
    return rows.slice(start, start + currentPageSize);
  }, [currentPage, currentPageSize, rows]);

  // 渲染行 key：有主键 / 新增行临时键时用身份；没有身份的行（如联动规则整体写入的行）
  // 用「页起始位置 + 页内序号」生成稳定 key —— 单元格编辑、公式重算产生的对象拷贝不会改变位置，
  // key 因此保持稳定；同一批数据内重复身份再追加序号，保证任何时刻 key 唯一。
  // 不能用 rowsRef.indexOf(record)：值刚被联动整体覆盖时 rowsRef 还是旧数组，多行会同时得到 -1，
  // 重复 key 会让表格残留旧行，表现为占位行越积越多。
  const rowRenderKeyMap = useMemo(() => {
    const keys = new WeakMap<object, string>();
    const occurrences = new Map<string, number>();
    const pageStart = (currentPage - 1) * currentPageSize;
    pagedDataSource.forEach((record: any, index: number) => {
      const base = getSubTableRowIdentity(record, filterTargetKey) ?? `row:${pageStart + index}`;
      const seen = occurrences.get(base) ?? 0;
      occurrences.set(base, seen + 1);
      if (record && typeof record === 'object') {
        keys.set(record, seen === 0 ? base : `${base}#${seen}`);
      }
    });
    return keys;
  }, [currentPage, currentPageSize, filterTargetKey, pagedDataSource]);

  const getRowRenderKey = useCallback(
    (record: any) => {
      if (record && typeof record === 'object') {
        const mapped = rowRenderKeyMap.get(record);
        if (mapped) return mapped;
      }
      const identity = getSubTableRowIdentity(record, filterTargetKey);
      if (identity) return identity;
      const index = pagedDataSource.indexOf(record);
      return `row:${(currentPage - 1) * currentPageSize + (index >= 0 ? index : 0)}`;
    },
    [currentPage, currentPageSize, filterTargetKey, pagedDataSource, rowRenderKeyMap],
  );
  const getRowSelectionKey = useCallback(
    (record: any, pageRowIdx: number) => getSubTableRowIdentity(record, filterTargetKey) ?? `row:${pageRowIdx}`,
    [filterTargetKey],
  );

  const selectionEnabled = allowBatchDelete && !disabled;

  const pageSelectableKeys = useMemo(
    () =>
      pagedDataSource.map((record, index) => getRowSelectionKey(record, (currentPage - 1) * currentPageSize + index)),
    [currentPage, currentPageSize, getRowSelectionKey, pagedDataSource],
  );

  const allSelectedOnPage =
    pageSelectableKeys.length > 0 && pageSelectableKeys.every((key) => selectedRowKeys.includes(key));
  const someSelectedOnPage = pageSelectableKeys.some((key) => selectedRowKeys.includes(key));

  const toggleRowSelection = useCallback((identity: string, checked: boolean) => {
    setSelectedRowKeys((prev) =>
      checked ? Array.from(new Set([...prev, identity])) : prev.filter((key) => key !== identity),
    );
  }, []);

  const togglePageSelect = useCallback(
    (checked: boolean) => {
      setSelectedRowKeys((prev) => {
        if (checked) {
          return Array.from(new Set([...prev, ...pageSelectableKeys]));
        }
        const keySet = new Set(pageSelectableKeys);
        return prev.filter((key) => !keySet.has(key));
      });
    },
    [pageSelectableKeys],
  );

  const editableColumns = useMemo(() => {
    const hasIndexColumn = (columns ?? []).some((col) => col.key === '__index__');
    const selectionHeader = (
      <Checkbox
        checked={allSelectedOnPage}
        indeterminate={someSelectedOnPage && !allSelectedOnPage}
        disabled={disabled}
        title={allSelectedOnPage ? t('Deselect all') : t('Select all')}
        onChange={(event) => togglePageSelect(event.target.checked)}
      />
    );

    const dataColumns = (columns ?? [])
      .map((col) => {
        // 保留无 render 的占位列（_empty）：吸收表格多余宽度，使数据列保持各自配置的列宽，
        // 与原生「表格」区块（empty 占位列）及原生行内子表格（_empty）行为一致
        if (!col.render) return { ...col };
        // 序号列：展示序号，启用批量删除时首列并入选择框
        if (col.key === '__index__') {
          return {
            ...col,
            title: selectionEnabled ? selectionHeader : col.title,
            width: selectionEnabled ? 64 : col.width ?? 48,
            align: col.align ?? 'center',
            render: (text: any, record: any, rowIdx: number) => {
              const pageRowIdx = (currentPage - 1) * currentPageSize + rowIdx;
              const identity = getRowSelectionKey(record, pageRowIdx);
              // 默认显示序号；鼠标移到序号单元格上、该单元格获得焦点、或该行已被勾选时，
              // 才切换为勾选框（悬停整行不会触发）
              const showCheck = selectionEnabled && (hoveredRowKey === identity || selectedRowKeys.includes(identity));
              const cellProps = selectionEnabled
                ? {
                    onMouseEnter: () => setHoveredRowKey(identity),
                    onMouseLeave: () => setHoveredRowKey((prev) => (prev === identity ? null : prev)),
                    onFocusCapture: () => setHoveredRowKey(identity),
                    onBlurCapture: (event: React.FocusEvent<HTMLDivElement>) => {
                      const next = event.relatedTarget as Node | null;
                      if (next && event.currentTarget.contains(next)) return;
                      setHoveredRowKey((prev) => (prev === identity ? null : prev));
                    },
                  }
                : {};
              return (
                <div
                  {...cellProps}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '100%',
                    height: '100%',
                  }}
                >
                  {showCheck ? (
                    <Checkbox
                      checked={selectedRowKeys.includes(identity)}
                      disabled={disabled}
                      onChange={(event) => toggleRowSelection(identity, event.target.checked)}
                    />
                  ) : (
                    <span>{pageRowIdx + 1}</span>
                  )}
                </div>
              );
            },
          };
        }
        return {
          ...col,
          render: (text: any, record: any, rowIdx: number) => {
            const pageRowIdx = (currentPage - 1) * currentPageSize + rowIdx;
            const rowIdentity = getSubTableRowIdentity(record, filterTargetKey) ?? `row:${pageRowIdx}`;
            // 把列的有效 disabled 并入单元格 key：原生 MemoCell 的 memo 比较器不含 disabled，
            // 列禁用状态变化时 key 变化可强制其重渲染，否则刷新后需交互一次才显示为禁用
            const rowBindingKey = `${rowIdentity}:${pageRowIdx}:v${pasteTick}:d${col.disabled ? 1 : 0}`;
            const columnKey = col.dataIndex ?? col.key ?? 'cell';
            const inner = col.render({
              record,
              rowIdx: pageRowIdx,
              id: `field-${String(columnKey)}-${rowBindingKey}`,
              value: text,
              parentFieldIndex,
              parentItem,
              onChange: (value: any) => {
                handleCellChange(pageRowIdx, col.dataIndex, value?.target?.value ?? value);
              },
              ['aria-describedby']: `field-${String(columnKey)}-${rowBindingKey}`,
            });
            return renderEnhancedCell(col, inner, pageRowIdx);
          },
        };
      })
      .filter(Boolean) as any[];

    // 字段（区块）禁用时仍保留设计态操作列：表头承载「字段 / 复制 / 配置」等界面配置，
    // 这类设计操作不应随禁用一起消失；行级数据操作（复制行 / 删除行）仍按禁用状态隐藏。
    const showActionsColumn = !disabled || isConfigMode;
    const actionsColumn = showActionsColumn
      ? {
          // 配置模式下操作列表头承载「字段」「复制」「配置」控件；退出后恢复为用户设置的宽度
          title: isConfigMode ? (
            <Space size={4} align="center">
              <AddFieldColumn model={props.model} />
              {allowCopyRow && <CopyFieldsButton model={props.model} />}
              <ActionsColumnSettings model={props.model} />
            </Space>
          ) : (
            ''
          ),
          key: 'actions',
          width: isConfigMode ? actionsColumnWidth + 120 : actionsColumnWidth,
          align: 'center',
          fixed: actionsColumnFixed,
          render: (_: any, record: any, index: number) => {
            // 禁用时只保留设计态表头：行级复制/删除属于数据操作，仍保持不可用（与原生子表格一致）
            if (disabled) return null;
            const pageRowIdx = (currentPage - 1) * currentPageSize + index;
            return (
              <Space size={2}>
                {allowCopyRow && (
                  <Tooltip title={t('Copy row')}>
                    <Button
                      type="link"
                      size="small"
                      icon={<CopyOutlined />}
                      onClick={() => handleCopyRow(pageRowIdx)}
                    />
                  </Tooltip>
                )}
                <Popconfirm
                  title={t('Delete this row')}
                  onConfirm={() => handleDeleteRow(pageRowIdx)}
                  okText={t('OK')}
                  cancelText={t('Cancel')}
                >
                  <Tooltip title={t('Delete this row')}>
                    <Button type="link" size="small" danger icon={<DeleteOutlined />} />
                  </Tooltip>
                </Popconfirm>
              </Space>
            );
          },
        }
      : null;

    // 操作列位置：右固定追加到最后；左固定插入到序号列之后
    if (actionsColumn) {
      if (actionsColumnFixed === 'left') {
        const indexPos = dataColumns.findIndex((column) => column.key === '__index__');
        dataColumns.splice(indexPos >= 0 ? indexPos + 1 : 0, 0, actionsColumn);
      } else {
        dataColumns.push(actionsColumn);
      }
    }

    // 未启用序号列时，仍提供独立的选择列
    if (selectionEnabled && !hasIndexColumn) {
      dataColumns.unshift({
        title: selectionHeader,
        key: '__selection__',
        width: 40,
        align: 'center',
        fixed: 'left',
        render: (_: any, record: any, index: number) => {
          const pageRowIdx = (currentPage - 1) * currentPageSize + index;
          const identity = getRowSelectionKey(record, pageRowIdx);
          // 与序号列一致的交互：默认空位；鼠标移到该单元格/获得焦点/已勾选时显示勾选框
          const showCheck = hoveredRowKey === identity || selectedRowKeys.includes(identity);
          return (
            <div
              onMouseEnter={() => setHoveredRowKey(identity)}
              onMouseLeave={() => setHoveredRowKey((prev) => (prev === identity ? null : prev))}
              onFocusCapture={() => setHoveredRowKey(identity)}
              onBlurCapture={(event) => {
                const next = event.relatedTarget as Node | null;
                if (next && event.currentTarget.contains(next)) return;
                setHoveredRowKey((prev) => (prev === identity ? null : prev));
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '100%',
                height: '100%',
              }}
            >
              {showCheck ? (
                <Checkbox
                  checked={selectedRowKeys.includes(identity)}
                  disabled={disabled}
                  onChange={(event) => toggleRowSelection(identity, event.target.checked)}
                />
              ) : (
                <span style={{ display: 'inline-block', width: 16, height: 16 }} />
              )}
            </div>
          );
        },
      });
    }
    return dataColumns;
  }, [
    actionsColumnFixed,
    actionsColumnWidth,
    allSelectedOnPage,
    allowCopyRow,
    columns,
    currentPage,
    currentPageSize,
    disabled,
    filterTargetKey,
    getRowSelectionKey,
    handleCellChange,
    handleCopyRow,
    handleDeleteRow,
    hoveredRowKey,
    isConfigMode,
    parentFieldIndex,
    parentItem,
    pasteTick,
    props.model,
    renderEnhancedCell,
    selectedRowKeys,
    selectionEnabled,
    someSelectedOnPage,
    t,
    togglePageSelect,
    toggleRowSelection,
  ]);

  return (
    <Form.Item>
      {allowPaste && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
          <span style={{ fontSize: 12, color: '#999' }}>
            {t('Tip: batch delete | lookup column press Enter to validate | click magnifier to pick | Ctrl+V to paste')}
          </span>
        </div>
      )}
      <Table
        dataSource={pagedDataSource}
        columns={editableColumns}
        components={components}
        rowKey={getRowRenderKey}
        tableLayout="fixed"
        scroll={{ x: 'max-content' }}
        pagination={pagination}
        locale={{
          emptyText: (
            <span>
              {disabled ? t('No data') : allowAddNew && allowSelectExistingRecord ? t('Select record') : t('No data')}
            </span>
          ),
        }}
        className={css`
          .ant-table-cell-ellipsis.ant-table-cell-fix-right-first .ant-table-cell-content {
            display: inline;
          }
          /* 让单元格内容填满实际列宽：表格为 fixed 布局且会拉伸到容器宽度，
             原生单元格包裹层带有固定的内联 width，这里用 !important 覆盖为 100%，
             使输入框/下拉等元素随列宽一起伸缩 */
          .nb-subtable-cell {
            width: 100%;
            box-sizing: border-box;
          }
          .nb-subtable-cell > div {
            width: 100% !important;
            box-sizing: border-box;
          }
          .ant-table-footer {
            padding: 0;
            button {
              margin-top: 4px !important;
              margin-bottom: 4px;
            }
          }
        `}
        footer={() => (
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-start',
              alignItems: 'center',
              minHeight: '36px',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <Space size={4} wrap>
              {allowAddNew && (allowCreate || isConfigMode) && (
                <Button type="link" onClick={handleAdd} disabled={disabled}>
                  <PlusOutlined />
                  {t('Add new')}
                </Button>
              )}
              {allowSelectExistingRecord && (
                <Button
                  type="link"
                  onClick={() => onSelectExitRecordClick?.(setCurrentPage, currentPageSize)}
                  disabled={disabled}
                >
                  <ZoomInOutlined /> {t('Select record')}
                </Button>
              )}
              {allowBatchDelete && selectedRowKeys.length > 0 && (
                <>
                  <Tag color="blue">{t('Selected {{count}} rows', { count: selectedRowKeys.length })}</Tag>
                  <Popconfirm
                    title={t('Delete selected rows')}
                    description={t('Are you sure to delete the selected {{count}} rows?', {
                      count: selectedRowKeys.length,
                    })}
                    onConfirm={handleBatchDelete}
                    okText={t('OK')}
                    cancelText={t('Cancel')}
                    okButtonProps={{ danger: true }}
                  >
                    <Button size="small" danger icon={<DeleteOutlined />}>
                      {t('Batch delete')}
                    </Button>
                  </Popconfirm>
                </>
              )}
              {allowClearAll && !disabled && rows.length > 0 && (
                <Popconfirm
                  title={t('Delete all rows')}
                  description={t('Are you sure to delete all {{count}} rows?', { count: rows.length })}
                  onConfirm={handleClearAll}
                  okText={t('OK')}
                  cancelText={t('Cancel')}
                  okButtonProps={{ danger: true }}
                >
                  <Button size="small" danger icon={<DeleteOutlined />}>
                    {t('Delete all')}
                  </Button>
                </Popconfirm>
              )}
            </Space>
          </div>
        )}
      />
      <LookupPickerModal
        open={!!pickerState}
        onClose={() => setPickerState(null)}
        config={
          pickerState
            ? resolvePickerLookup(enhancedColumns.find((column) => column.dataIndex === pickerState.dataIndex))
            : null
        }
        dataSourceKey={dataSourceKey}
        api={api}
        onSelect={handleLookupPick}
      />
    </Form.Item>
  );
}

export default EnhancedSubTableField;
