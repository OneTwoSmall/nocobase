/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Radio, Select, Space } from 'antd';
import React from 'react';

import { useT } from '../locale';
import type { SortDirection, SortOption, SortRule } from '../utils/sort';

export interface SortFieldsEditorProps {
  value?: SortRule[];
  onChange?: (value: SortRule[]) => void;
  options?: SortOption[];
  disabled?: boolean;
}

/**
 * 多字段默认排序配置：每行 = 排序字段 + 方向，行顺序即排序优先级。
 */
export function SortFieldsEditor({ value, onChange, options = [], disabled }: SortFieldsEditorProps) {
  const t = useT();
  const rules = Array.isArray(value) ? value : [];

  const emit = (next: SortRule[]) => {
    onChange?.(next);
  };

  const updateRule = (index: number, patch: Partial<SortRule>) => {
    emit(rules.map((rule, ruleIndex) => (ruleIndex === index ? { ...rule, ...patch } : rule)));
  };

  const removeRule = (index: number) => {
    emit(rules.filter((_rule, ruleIndex) => ruleIndex !== index));
  };

  const addRule = () => {
    const used = new Set(rules.map((rule) => rule.field));
    const nextField = options.find((option) => !used.has(option.value))?.value ?? '';
    emit([...rules, { field: nextField, direction: 'asc' as SortDirection }]);
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {rules.map((rule, index) => (
        <Space key={`${rule.field || 'empty'}-${index}`} align="center" wrap>
          <span style={{ minWidth: 18, display: 'inline-block' }}>{index + 1}.</span>
          <Select
            value={rule.field || undefined}
            options={options}
            placeholder={t('Sort field')}
            style={{ width: 220 }}
            disabled={disabled}
            onChange={(field: string) => updateRule(index, { field })}
          />
          <Radio.Group
            optionType="button"
            value={rule.direction === 'desc' ? 'desc' : 'asc'}
            disabled={disabled}
            onChange={(event) => updateRule(index, { direction: event.target.value })}
          >
            <Radio.Button value="asc">{t('Ascending')}</Radio.Button>
            <Radio.Button value="desc">{t('Descending')}</Radio.Button>
          </Radio.Group>
          <Button
            type="text"
            danger
            disabled={disabled}
            icon={<DeleteOutlined />}
            aria-label={t('Remove sort field')}
            onClick={() => removeRule(index)}
          />
        </Space>
      ))}
      <Button type="dashed" block icon={<PlusOutlined />} disabled={disabled} onClick={addRule}>
        {t('Add sort field')}
      </Button>
    </Space>
  );
}

export default SortFieldsEditor;
