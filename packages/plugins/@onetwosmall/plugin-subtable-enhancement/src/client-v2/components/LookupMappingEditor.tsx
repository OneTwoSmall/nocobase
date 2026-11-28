/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Select, Space, Typography } from 'antd';
import { useFlowEngine } from '@nocobase/flow-engine';
import React, { useMemo, useState } from 'react';

import { useT } from '../locale';
import { isCrossDataSourceLookup } from '../utils/lookup';
import type { LookupConfig, LookupMapping } from '../utils/types';

export interface LookupMappingEditorProps {
  value?: LookupConfig;
  onChange?: (value: LookupConfig) => void;
  dataSourceKey?: string;
  collectionName?: string;
  /** 关联列不允许跨数据源：这类列的记录必须来自子表所在数据源。 */
  disableDataSourceSelection?: boolean;
}

/** 目标表下拉每批渲染的条数：先渲染一批，滚动到底部再追加下一批。 */
const COLLECTION_BATCH_SIZE = 50;

function getFieldOptions(collection: any, options: { scalarOnly?: boolean } = {}) {
  return (collection?.getFields?.() ?? [])
    .filter((field: any) => !!field.interface && (!options.scalarOnly || !field.target))
    .map((field: any) => ({
      label: field.uiSchema?.title ?? field.title ?? field.name,
      value: field.name,
    }));
}

/** 规范化历史/残缺的查找回填配置：保证必填字段与数组存在，避免旧数据导致运行时崩溃。 */
function normalizeConfig(cfg?: LookupConfig | null): LookupConfig {
  return {
    targetDataSourceKey: cfg?.targetDataSourceKey || undefined,
    targetCollection: cfg?.targetCollection ?? '',
    targetField: cfg?.targetField ?? '',
    mappings: Array.isArray(cfg?.mappings)
      ? cfg.mappings.filter((mapping) => mapping && typeof mapping === 'object')
      : [],
    searchFields: Array.isArray(cfg?.searchFields) ? cfg.searchFields.filter(Boolean) : [],
    displayFields: Array.isArray(cfg?.displayFields) ? cfg.displayFields.filter(Boolean) : undefined,
  };
}

export function LookupMappingEditor({
  value,
  onChange,
  dataSourceKey,
  collectionName,
  disableDataSourceSelection,
}: LookupMappingEditorProps) {
  const t = useT();
  const flowEngine = useFlowEngine();
  const config = normalizeConfig(value);
  const dataSourceManager = flowEngine?.context?.dataSourceManager;
  // 目标表所在数据源：配置优先，未配置时跟随子表所属表的数据源
  const targetDataSourceKey = config.targetDataSourceKey || dataSourceKey;
  // 跨数据源只能回填标量列：关联列（m2o/o2o 等）不在可选项里出现
  const crossDataSource = isCrossDataSourceLookup(config, dataSourceKey);

  const dataSourceOptions = useMemo(() => {
    const list = dataSourceManager?.getDataSources?.() ?? [];
    return list.map((dataSource: any) => ({
      label: dataSource.displayName || dataSource.key,
      value: dataSource.key,
    }));
  }, [dataSourceManager]);

  // 目标表可能成百上千张：未打开下拉也先加载一小批用于回显，滚动到底部再逐批追加，
  // 避免一次性创建全部选项造成卡顿。
  const [collectionSearch, setCollectionSearch] = useState('');
  const [collectionLimit, setCollectionLimit] = useState(COLLECTION_BATCH_SIZE);

  const sourceCollections = useMemo(() => {
    if (!targetDataSourceKey) return [];
    const dataSource = dataSourceManager?.getDataSource?.(targetDataSourceKey);
    if (!dataSource) return [];
    return (dataSource.getCollections() ?? []).filter(
      (collection: any) => crossDataSource || collection.name !== collectionName,
    );
  }, [collectionName, crossDataSource, dataSourceManager, targetDataSourceKey]);

  // 只过滤集合引用、不生成选项对象，表很多时这一步依然很轻
  const matchedCollections = useMemo(() => {
    const keyword = collectionSearch.trim().toLowerCase();
    if (!keyword) return sourceCollections;
    return sourceCollections.filter((collection: any) =>
      `${collection.title ?? ''} ${collection.name}`.toLowerCase().includes(keyword),
    );
  }, [collectionSearch, sourceCollections]);

  const collectionOptions = useMemo(() => {
    const options = matchedCollections.slice(0, collectionLimit).map((collection: any) => ({
      label: collection.title || collection.name,
      value: collection.name,
    }));
    // 已选中的表即使不在当前批次里也要保留，否则下拉框会退化成显示原始表名
    const selectedName = config.targetCollection;
    if (selectedName && !options.some((option) => option.value === selectedName)) {
      const selected = sourceCollections.find((collection: any) => collection.name === selectedName);
      if (selected) {
        options.unshift({ label: selected.title || selected.name, value: selected.name });
      }
    }
    return options;
  }, [collectionLimit, config.targetCollection, matchedCollections, sourceCollections]);

  const loadedCollectionCount = Math.min(collectionLimit, matchedCollections.length);
  const hasMoreCollections = matchedCollections.length > collectionLimit;

  const targetCollection = useMemo(() => {
    if (!targetDataSourceKey) return null;
    return dataSourceManager?.getDataSource?.(targetDataSourceKey)?.getCollection?.(config.targetCollection);
  }, [config.targetCollection, dataSourceManager, targetDataSourceKey]);

  const targetFieldOptions = useMemo(() => getFieldOptions(targetCollection), [targetCollection]);

  const columnOptions = useMemo(() => {
    if (!dataSourceKey) return [];
    const collection = dataSourceManager?.getDataSource?.(dataSourceKey)?.getCollection?.(collectionName);
    // 跨数据源时隐藏关联列：外源记录无法写入本数据源的关联字段
    return getFieldOptions(collection, { scalarOnly: crossDataSource });
  }, [collectionName, crossDataSource, dataSourceKey, dataSourceManager]);
  // 弹窗默认展示「匹配字段 + 回填来源字段」；用户配置后以其为准
  const derivedDisplayFields = useMemo(() => {
    const list = [config.targetField, ...config.mappings.map((mapping) => mapping.sourceField)];
    return list.filter((name, index, arr) => !!name && arr.indexOf(name) === index);
  }, [config.targetField, config.mappings]);
  const effectiveDisplayFields = config.displayFields?.length ? config.displayFields : derivedDisplayFields;

  const update = (patch: Partial<LookupConfig>) => {
    onChange?.({ ...config, ...patch });
  };

  // 切换目标数据源：目标表相关配置全部失效，一并重置
  const changeDataSource = (key?: string) => {
    setCollectionSearch('');
    setCollectionLimit(COLLECTION_BATCH_SIZE);
    update({
      targetDataSourceKey: !key || key === dataSourceKey ? undefined : key,
      targetCollection: '',
      targetField: '',
      mappings: [],
      searchFields: [],
      displayFields: [],
    });
  };

  // 选择目标表：清空与之绑定的匹配/映射配置
  const changeTargetCollection = (next?: string) => {
    setCollectionSearch('');
    setCollectionLimit(COLLECTION_BATCH_SIZE);
    update({ targetCollection: next, targetField: '', mappings: [], searchFields: [], displayFields: [] });
  };

  const updateMapping = (index: number, patch: Partial<LookupMapping>) => {
    const mappings = config.mappings.map((mapping, i) => (i === index ? { ...mapping, ...patch } : mapping));
    update({ mappings });
  };

  const removeMapping = (index: number) => {
    update({ mappings: config.mappings.filter((_, i) => i !== index) });
  };

  const addMapping = () => {
    update({ mappings: [...config.mappings, { sourceField: '', targetColumn: '' }] });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {!disableDataSourceSelection && dataSourceOptions.length > 1 && (
        <Space>
          <Typography.Text style={{ width: 80, display: 'inline-block' }}>{t('Target data source')}</Typography.Text>
          <Select
            style={{ minWidth: 200 }}
            value={targetDataSourceKey || undefined}
            placeholder={t('Target data source')}
            options={dataSourceOptions}
            onChange={changeDataSource}
            allowClear
          />
        </Space>
      )}
      <Space>
        <Typography.Text style={{ width: 80, display: 'inline-block' }}>{t('Target collection')}</Typography.Text>
        <Select
          style={{ minWidth: 200 }}
          value={config.targetCollection || undefined}
          placeholder={t('Target collection')}
          options={collectionOptions}
          showSearch
          // 选项已按表名/标题过滤并按批渲染，不再交给 antd 二次过滤
          filterOption={false}
          onSearch={(keyword) => {
            setCollectionSearch(keyword);
            setCollectionLimit(COLLECTION_BATCH_SIZE);
          }}
          // 滚动到底部时追加下一批，避免一次渲染全部表
          onPopupScroll={(event) => {
            const target = event.currentTarget as HTMLElement;
            if (target.scrollTop + target.clientHeight >= target.scrollHeight - 32) {
              setCollectionLimit((current) =>
                Math.min(current + COLLECTION_BATCH_SIZE, Math.max(matchedCollections.length, COLLECTION_BATCH_SIZE)),
              );
            }
          }}
          onDropdownVisibleChange={(open) => {
            if (!open) setCollectionSearch('');
          }}
          onChange={(next) => changeTargetCollection(next)}
          allowClear
        />
        {hasMoreCollections && (
          <Typography.Text type="secondary">
            {t('{{loaded}} / {{total}} loaded, scroll down for more', {
              loaded: loadedCollectionCount,
              total: matchedCollections.length,
            })}
          </Typography.Text>
        )}
      </Space>
      {config.targetCollection && (
        <>
          <Space>
            <Typography.Text style={{ width: 80, display: 'inline-block' }}>{t('Match field')}</Typography.Text>
            <Select
              style={{ minWidth: 200 }}
              value={config.targetField || undefined}
              placeholder={t('Match field')}
              options={targetFieldOptions}
              onChange={(targetField) => update({ targetField, searchFields: [targetField] })}
              allowClear
            />
          </Space>
          <Space align="start">
            <Typography.Text style={{ width: 80, display: 'inline-block' }}>{t('Display fields')}</Typography.Text>
            <Select
              mode="multiple"
              style={{ minWidth: 260 }}
              value={effectiveDisplayFields}
              placeholder={t('Display fields')}
              options={targetFieldOptions}
              onChange={(displayFields) => update({ displayFields })}
              allowClear
            />
          </Space>
          <div>
            <Typography.Text style={{ width: 80, display: 'inline-block' }}>{t('Fill mappings')}</Typography.Text>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
              {config.mappings.map((mapping, index) => (
                <Space key={index}>
                  <Select
                    style={{ minWidth: 140 }}
                    size="small"
                    value={mapping.sourceField || undefined}
                    placeholder={t('Source field')}
                    options={targetFieldOptions}
                    onChange={(sourceField) => updateMapping(index, { sourceField })}
                    allowClear
                  />
                  <span>-&gt;</span>
                  <Select
                    style={{ minWidth: 140 }}
                    size="small"
                    value={mapping.targetColumn || undefined}
                    placeholder={t('Target column')}
                    options={columnOptions}
                    onChange={(targetColumn) => updateMapping(index, { targetColumn })}
                    allowClear
                  />
                  <Button
                    type="text"
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => removeMapping(index)}
                  />
                </Space>
              ))}
              <Button type="dashed" size="small" icon={<PlusOutlined />} onClick={addMapping} style={{ width: 160 }}>
                {t('Add mapping')}
              </Button>
            </div>
          </div>
          {crossDataSource && (
            <Typography.Text type="secondary">
              {t('Relation columns cannot be filled across data sources')}
            </Typography.Text>
          )}
          <Space>
            <Typography.Text style={{ width: 80, display: 'inline-block' }}>{t('Search fields')}</Typography.Text>
            <Select
              mode="multiple"
              style={{ minWidth: 240 }}
              value={config.searchFields || []}
              placeholder={t('Search fields')}
              options={targetFieldOptions}
              onChange={(searchFields) => update({ searchFields })}
              allowClear
            />
          </Space>
        </>
      )}
    </div>
  );
}

export default LookupMappingEditor;
