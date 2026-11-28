/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DetailsItemModel, FormAssociationItemModel } from '@nocobase/client-v2';
import { DisplayItemModel } from '@nocobase/flow-engine';
import React from 'react';

import { EnhancedDisplaySubTable } from '../components/EnhancedDisplaySubTable';
import { tExpr } from '../locale';
import { getSortableFieldOptions, normalizeSortRules } from '../utils/sort';

const SUPPORTED_INTERFACES = ['m2m', 'o2m', 'mbm'];

/** 未配置「表格高度」时的默认纵向滚动高度（0 表示不限制） */
const DEFAULT_SCROLL_HEIGHT = 300;

function isSupportedField(_ctx: unknown, field: any) {
  // 文件类集合不支持子表格展示，与原生「子表格」保持一致
  return !field?.targetCollection || field.targetCollection.template !== 'file';
}

/**
 * 详情区块（只读）的增强子表格。
 *
 * 说明：核心的 `DisplaySubTableFieldModel` 没有从 `@nocobase/client-v2` 包根导出，
 * 插件不能直接继承（也不能改核心代码或走包内深路径），因此这里基于对外导出的
 * `DisplayItemModel` 自行实现同样的展示数据来源：
 * - `context.collection` 指向目标表（关联字段的 targetCollection）
 * - 列来自 `columns` 子模型中的 `TableColumnModel`，与原生展示子表格一致
 * - 在此之上提供「默认排序」设置（多字段、持久化到字段设置）
 */
export class EnhancedDisplaySubTableFieldModel extends DisplayItemModel {
  disableTitleField = true;
  defaultOverflowMode = 'ellipsis';

  get collection() {
    return this.context.collection;
  }

  get collectionField() {
    return this.context.collectionField;
  }

  onInit(options?: any): void {
    super.onInit(options);
    this.context.defineProperty('resourceName', {
      get: () => this.context.collectionField.target,
      cache: false,
    });
    this.context.defineProperty('collection', {
      get: () => this.context.collectionField.targetCollection,
    });
    this.context.defineProperty('prefixFieldPath', {
      get: () => this.context.fieldPath,
    });
    this.context.defineProperty('actionName', {
      get: () => 'view',
      cache: false,
    });
  }

  getBaseColumns() {
    return this.mapSubModels(
      'columns',
      (column: any) => column.use === 'TableColumnModel' && column.getColumnProps(),
    ).filter((column) => column && !column.hidden);
  }

  render() {
    const sort = normalizeSortRules((this.props as { defaultSort?: unknown }).defaultSort);
    // 子表内容多时在表格内部滚动，避免把详情区块整体撑高、把分页与编辑工具条挤出可视区。
    // 旧配置里可能存的是 0（早期“不限高”），统一回落到默认高度。
    const rawScrollHeight = (this.props as { scrollHeight?: unknown }).scrollHeight;
    const parsedScrollHeight = Number(rawScrollHeight);
    const scrollHeight =
      Number.isFinite(parsedScrollHeight) && parsedScrollHeight > 0 ? parsedScrollHeight : DEFAULT_SCROLL_HEIGHT;
    return (
      <EnhancedDisplaySubTable
        {...this.props}
        model={this}
        columns={this.getBaseColumns()}
        collection={this.collection}
        filterTargetKey={this.collection?.filterTargetKey}
        sort={sort}
        scrollHeight={scrollHeight}
      />
    );
  }
}

EnhancedDisplaySubTableFieldModel.define({
  label: tExpr('Enhanced sub-table (read-only)'),
});

EnhancedDisplaySubTableFieldModel.registerFlow({
  key: 'enhancedDisplaySubTableSettings',
  title: tExpr('Enhanced sub-table settings'),
  sort: 260,
  steps: {
    init: {
      async handler(ctx) {
        // 与原生展示子表格一致：先让列子模型完成各自的 beforeRender 流程
        await ctx.model.applySubModelsBeforeRenderFlows('columns');
      },
    },
    pageSize: {
      title: tExpr('Page size'),
      uiMode: {
        type: 'select',
        key: 'pageSize',
        props: {
          options: [5, 10, 20, 50, 100].map((value) => ({ label: String(value), value })),
        },
      },
      defaultParams: {
        pageSize: 10,
      },
      handler(ctx, params) {
        ctx.model.setProps({ pageSize: params.pageSize });
      },
    },
    scrollHeight: {
      title: tExpr('Table height'),
      uiMode: {
        type: 'select',
        key: 'scrollHeight',
        props: {
          // 只提供固定高度档位：子表内容多时在表格内部滚动，
          // 避免把详情区块整体撑高、并把分页与编辑工具条挤出可视区
          options: [200, 300, 400, 500, 600].map((value) => ({ label: String(value), value })),
        },
      },
      defaultParams: {
        scrollHeight: 300,
      },
      handler(ctx, params) {
        ctx.model.setProps({ scrollHeight: params.scrollHeight });
      },
    },
    defaultSort: {
      title: tExpr('Default sorting'),
      // 集合里没有可排序字段时不需要暴露该设置
      hideInSettings(ctx) {
        return !getSortableFieldOptions(ctx.model.collection).length;
      },
      uiSchema: (ctx) => ({
        defaultSort: {
          type: 'array',
          title: tExpr('Default sorting'),
          'x-decorator': 'FormItem',
          'x-component': 'SortFieldsEditor',
          'x-component-props': {
            options: getSortableFieldOptions(ctx.model.collection),
          },
        },
      }),
      defaultParams: {
        defaultSort: [],
      },
      handler(ctx, params) {
        ctx.model.setProps({
          defaultSort: normalizeSortRules(params.defaultSort),
        });
      },
    },
  },
});

// 绑定到「详情」区块与表单关联区块的字段项。这里做防御式注册：必要时宿主版本可能不提供
// 某个区块模型，此时不应让异常冒泡到模块顶层——否则整个插件入口会加载失败，
// 表现为所有插件模型都提示 “not found”。
function bindReadOnlySubTable(itemModel: any, label: string) {
  if (!itemModel || typeof itemModel.bindModelToInterface !== 'function') return;
  try {
    itemModel.bindModelToInterface('EnhancedDisplaySubTableFieldModel', SUPPORTED_INTERFACES, {
      order: 260,
      when: isSupportedField,
    });
  } catch (error) {
    console.warn(`[subtable-enhancement] failed to bind the read-only sub-table to ${label}`, error);
  }
}

bindReadOnlySubTable(DetailsItemModel, 'DetailsItemModel');
bindReadOnlySubTable(FormAssociationItemModel, 'FormAssociationItemModel');
