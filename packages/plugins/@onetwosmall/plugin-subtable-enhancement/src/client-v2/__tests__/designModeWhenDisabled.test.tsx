/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { Form } from 'antd';
import { FlowEngine, FlowEngineProvider } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';

import { EnhancedSubTableField } from '../components/EnhancedSubTableField';

// 设计态表头控件本身与禁用无关：这里用占位组件隔离，专注验证「禁用时是否仍渲染表头」。
vi.mock('../components/AddFieldColumn', () => ({
  AddFieldColumn: () => <span data-testid="add-field" />,
  default: () => <span data-testid="add-field" />,
}));

vi.mock('../components/CopyFieldsButton', () => ({
  CopyFieldsButton: () => <span data-testid="copy-fields" />,
  default: () => <span data-testid="copy-fields" />,
}));

vi.mock('../components/ActionsColumnSettings', () => ({
  ActionsColumnSettings: () => <span data-testid="actions-settings" />,
  default: () => <span data-testid="actions-settings" />,
}));

vi.mock('../components/LookupPickerModal', () => ({
  LookupPickerModal: () => null,
  default: () => null,
}));

function renderField({ disabled, isConfigMode }: { disabled?: boolean; isConfigMode?: boolean }) {
  const engine = new FlowEngine();
  const model = {
    mapSubModels: () => [],
    props: {},
    context: {},
  };
  const columns = [
    {
      key: 'name',
      dataIndex: 'name',
      title: 'Name',
      render: ({ value }: any) => <span>{value}</span>,
    },
  ];

  return render(
    <FlowEngineProvider engine={engine}>
      <Form>
        <EnhancedSubTableField
          model={model as any}
          columns={columns as any}
          enhancedColumns={[{ dataIndex: 'name', field: { interface: 'input' } }] as any}
          disabled={disabled}
          isConfigMode={isConfigMode}
          pageSize={10}
          filterTargetKey="id"
          allowCopyRow
          getCurrentValue={() => [{ id: 1, name: 'admin' }]}
        />
      </Form>
    </FlowEngineProvider>,
  );
}

describe('EnhancedSubTableField design mode with a disabled field', () => {
  it('keeps the header design controls in design mode', () => {
    const { getByTestId } = renderField({ disabled: true, isConfigMode: true });

    expect(getByTestId('add-field')).toBeTruthy();
    expect(getByTestId('copy-fields')).toBeTruthy();
    expect(getByTestId('actions-settings')).toBeTruthy();
  });

  it('keeps row-level data operations unavailable while disabled', () => {
    const { container } = renderField({ disabled: true, isConfigMode: true });

    expect(container.querySelector('.anticon-copy')).toBeNull();
    expect(container.querySelector('.anticon-delete')).toBeNull();
  });

  it('drops the whole actions column when disabled outside design mode', () => {
    const { queryByTestId, container } = renderField({ disabled: true, isConfigMode: false });

    expect(queryByTestId('add-field')).toBeNull();
    expect(queryByTestId('copy-fields')).toBeNull();
    expect(queryByTestId('actions-settings')).toBeNull();
    expect(container.querySelector('.anticon-copy')).toBeNull();
    expect(container.querySelector('.anticon-delete')).toBeNull();
  });

  it('renders header design controls and row operations when enabled', () => {
    const { container, getByTestId } = renderField({ disabled: false, isConfigMode: true });

    expect(getByTestId('add-field')).toBeTruthy();
    expect(getByTestId('copy-fields')).toBeTruthy();
    expect(container.querySelector('.anticon-copy')).toBeTruthy();
    expect(container.querySelector('.anticon-delete')).toBeTruthy();
  });
});
