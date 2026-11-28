/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DetailsItemModel, FormAssociationItemModel } from '@nocobase/client-v2';
import { FlowEngine } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';

import { EnhancedDisplaySubTableFieldModel } from '../models/EnhancedDisplaySubTableFieldModel';

const collection = {
  getFields: () => [
    {
      name: 'title',
      interface: 'input',
      uiSchema: { title: '标题' },
      getInterfaceOptions: () => ({ sortable: true }),
    },
    {
      name: 'amount',
      interface: 'number',
      uiSchema: { title: '金额' },
      getInterfaceOptions: () => ({ sortable: true }),
    },
    {
      name: 'memo',
      interface: 'textarea',
      uiSchema: { title: '备注' },
      getInterfaceOptions: () => ({ sortable: false }),
    },
  ],
};

const modelNames = (model: typeof DetailsItemModel) =>
  (model.bindings.get('o2m') ?? []).map((binding: any) => binding.modelName);

describe('EnhancedDisplaySubTableFieldModel', () => {
  it('binds the read-only model to details items and form association items', () => {
    expect(modelNames(DetailsItemModel)).toContain('EnhancedDisplaySubTableFieldModel');
    expect(modelNames(FormAssociationItemModel)).toContain('EnhancedDisplaySubTableFieldModel');
    expect(modelNames(DetailsItemModel).indexOf('EnhancedDisplaySubTableFieldModel')).toBeGreaterThanOrEqual(0);
  });

  it('registers the default sorting flow with sortable field options', () => {
    const engine = new FlowEngine();
    engine.registerModels({ EnhancedDisplaySubTableFieldModel });
    const model = engine.createModel<any>({
      use: 'EnhancedDisplaySubTableFieldModel',
      uid: 'EnhancedDisplaySubTableFieldModel-settings',
      props: {},
    });

    const flow = model.getFlows().get('enhancedDisplaySubTableSettings');
    expect(flow).toBeDefined();
    expect(flow.steps.defaultSort.defaultParams).toEqual({ defaultSort: [] });

    const schema = flow.steps.defaultSort.uiSchema({ model: { collection } } as any) as any;
    expect(schema.defaultSort['x-component']).toBe('SortFieldsEditor');
    expect(schema.defaultSort['x-component-props'].options).toEqual([
      { label: '标题', value: 'title' },
      { label: '金额', value: 'amount' },
    ]);
  });

  it('normalizes the saved sort rules into props on beforeRender', () => {
    const engine = new FlowEngine();
    engine.registerModels({ EnhancedDisplaySubTableFieldModel });
    const model = engine.createModel<any>({
      use: 'EnhancedDisplaySubTableFieldModel',
      uid: 'EnhancedDisplaySubTableFieldModel-handler',
      props: {},
    });
    const flow = model.getFlows().get('enhancedDisplaySubTableSettings');

    const setProps = vi.fn();
    flow.steps.defaultSort.handler({ model: { setProps } } as any, {
      defaultSort: [
        { field: 'amount', direction: 'desc' },
        { field: 'amount', direction: 'asc' },
        { field: '', direction: 'asc' },
      ],
    });

    expect(setProps).toHaveBeenCalledWith({ defaultSort: [{ field: 'amount', direction: 'desc' }] });
  });

  it('hides the setting when the target collection has no sortable field', () => {
    const engine = new FlowEngine();
    engine.registerModels({ EnhancedDisplaySubTableFieldModel });
    const model = engine.createModel<any>({
      use: 'EnhancedDisplaySubTableFieldModel',
      uid: 'EnhancedDisplaySubTableFieldModel-hide',
      props: {},
    });
    const flow = model.getFlows().get('enhancedDisplaySubTableSettings');

    expect(flow.steps.defaultSort.hideInSettings({ model: { collection } } as any)).toBe(false);
    expect(
      flow.steps.defaultSort.hideInSettings({
        model: {
          collection: {
            getFields: () => [
              { name: 'memo', interface: 'textarea', getInterfaceOptions: () => ({ sortable: false }) },
            ],
          },
        },
      } as any),
    ).toBe(true);
  });
});
