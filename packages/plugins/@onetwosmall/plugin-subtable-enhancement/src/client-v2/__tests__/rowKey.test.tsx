/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { Form } from 'antd';
import { FlowEngine, FlowEngineProvider } from '@nocobase/flow-engine';
import { describe, expect, it } from 'vitest';

import { EnhancedSubTableField } from '../components/EnhancedSubTableField';

type Listener = (payload: any) => void;

/** 最小事件总线：模拟表单区块的 formValuesChangeEmitter。 */
function createEmitter() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    on(event: string, listener: Listener) {
      const set = listeners.get(event) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(event, set);
    },
    off(event: string, listener: Listener) {
      listeners.get(event)?.delete(listener);
    },
    emit(event: string, payload: any) {
      listeners.get(event)?.forEach((listener) => listener(payload));
    },
  };
}

function linkageRow(inquiryItemId: number, materialCode: string) {
  // 联动规则写入的行：没有主键、没有 __is_new__/__index__，与 srm 复现材料一致
  return {
    inquiry_item: { id: inquiryItemId, material_code: materialCode },
    inquiry_item_id: inquiryItemId,
    round_id: 'round-1',
    material_code: materialCode,
    quantity: 1,
  };
}

function dataRowKeys(container: HTMLElement) {
  return Array.from(container.querySelectorAll('tbody tr[data-row-key]')).map(
    (row) => row.getAttribute('data-row-key') as string,
  );
}

function renderField() {
  const engine = new FlowEngine();
  const emitter = createEmitter();
  const model = { mapSubModels: () => [], props: {}, context: {} };
  const columns = [
    {
      key: 'material_code',
      dataIndex: 'material_code',
      title: 'Material code',
      render: ({ value }: any) => <span>{value}</span>,
    },
  ];
  let formValue: any[] = [];

  const view = render(
    <FlowEngineProvider engine={engine}>
      <Form>
        <EnhancedSubTableField
          model={model as any}
          columns={columns as any}
          enhancedColumns={[{ dataIndex: 'material_code', field: { interface: 'input' } }] as any}
          isCreateForm
          pageSize={10}
          filterTargetKey="id"
          getCurrentValue={() => formValue}
          formValuesChangeEmitter={emitter as any}
          fieldPathArray={['items']}
          onChange={() => undefined}
        />
      </Form>
    </FlowEngineProvider>,
  );

  const setFormValue = async (next: any[]) => {
    formValue = next;
    await act(async () => {
      emitter.emit('formValuesChange', { changedPaths: [['items']] });
    });
  };

  return { ...view, setFormValue };
}

describe('EnhancedSubTableField row keys', () => {
  it('seeds exactly one draft row for an empty create form', () => {
    const { container } = renderField();

    const keys = dataRowKeys(container);
    expect(keys).toHaveLength(1);
    expect(keys[0].startsWith('tmp:')).toBe(true);
  });

  it('renders overwritten linkage rows with unique keys (no -1 duplicates)', async () => {
    const { container, setFormValue } = renderField();

    await setFormValue([linkageRow(101, 'A1002100001'), linkageRow(102, 'A1002100002')]);

    const keys = dataRowKeys(container);
    expect(keys).toHaveLength(2);
    expect(keys).not.toContain('-1');
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('stays idempotent across repeated setFieldsValue writes', async () => {
    const { container, setFormValue } = renderField();

    for (let round = 0; round < 3; round += 1) {
      await setFormValue([]);
      await setFormValue([linkageRow(201 + round, 'B1002100001'), linkageRow(202 + round, 'B1002100002')]);

      const keys = dataRowKeys(container);
      expect(keys).toHaveLength(2);
      expect(keys).not.toContain('-1');
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('keeps keys unique when the form value reuses the same row object', async () => {
    const { container, setFormValue } = renderField();
    const shared = linkageRow(301, 'D1002100001');

    await setFormValue([shared, shared]);

    const keys = dataRowKeys(container);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('keeps the same key when an edit-style clone replaces the row object', async () => {
    const { container, setFormValue } = renderField();
    const rows = [linkageRow(401, 'E1002100001'), linkageRow(402, 'E1002100002')];

    await setFormValue(rows);
    const before = dataRowKeys(container);

    // 单元格编辑 / 公式重算会将行展开为新对象，渲染 key 不能因此变化（否则输入框会反复重挂载）
    await setFormValue(rows.map((row) => ({ ...row, quantity: 2 })));
    const after = dataRowKeys(container);

    expect(after).toEqual(before);
    expect(new Set(after).size).toBe(2);
  });
});
