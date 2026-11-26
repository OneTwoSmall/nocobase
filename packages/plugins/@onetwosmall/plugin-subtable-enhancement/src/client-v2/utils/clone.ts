/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * 递归深拷贝“纯数据”值。用于行复制时把单元格值（尤其 belongsTo 关联列存放的
 * 目标记录对象）与原行彻底隔离，避免复制行后续编辑通过共享引用覆盖原始行数据。
 *
 * 仅克隆纯对象/数组/Date；类实例（dayjs 等带私有内部状态的对象）保持共享引用，
 * 避免克隆破坏其内部结构。
 */
function isPlainObject(value: unknown): value is Record<string, any> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function deepCloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneValue(item)) as unknown as T;
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as T;
  }
  if (isPlainObject(value)) {
    const result: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      result[key] = deepCloneValue(value[key]);
    }
    return result as unknown as T;
  }
  return value;
}

/**
 * 复制行时必须重置的系统审计字段。
 *
 * 复制产生的是一条**新记录**，其创建时间与创建人应当记录“这次复制”，
 * 而不是沿用源行的历史值。因此复制时把这些字段直接剔除，交由服务端在创建时写入；
 * 否则子表审计信息会被源行污染（复制出来的行看起来是当初那个人那个时刻创建的）。
 */
export const ROW_AUDIT_FIELDS = [
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'createdById',
  'updatedById',
] as const;

/** 系统审计字段的 interface：字段名可能被自定义，interface 才是可靠标识 */
export const ROW_AUDIT_INTERFACES = ['createdAt', 'updatedAt', 'createdBy', 'updatedBy'] as const;

/**
 * 从复制行中剔除系统审计字段（就地修改传入的副本，调用方需先做深拷贝）。
 * extraFields 用于补充按 interface 识别出的审计字段（字段名被自定义的情况）。
 */
export function stripRowAuditFields<T extends Record<string, any>>(row: T, extraFields?: Iterable<string>): T {
  for (const key of ROW_AUDIT_FIELDS) {
    delete row[key];
  }
  if (extraFields) {
    for (const key of extraFields) {
      delete row[key];
    }
  }
  return row;
}

export function deepCloneRow<T extends Record<string, any>>(row: T): T {
  return deepCloneValue(row);
}
