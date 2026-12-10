/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context } from '@nocobase/actions';
import { NAMESPACE } from '../constants';

/** Unique user columns a sign-up can be rejected on, mapped to the translation label. */
const FIELD_LABELS: Record<string, string> = { username: 'Username', email: 'Email', phone: 'Phone' };

/**
 * Reject values that already belong to a user.
 *
 * Called when a sign-up code is requested (so a taken target is reported before an SMS is paid for) and again
 * after the code has been verified (a username is only known at submit time). Only unique columns are checked:
 * a non-unique field may legitimately repeat, and this guard must never block a valid sign-up.
 */
export async function assertSignupFieldsAvailable(ctx: Context, values: Record<string, unknown>) {
  const collection = ctx.db.getCollection('users');
  for (const field of Object.keys(FIELD_LABELS)) {
    const value = values[field];
    if (value == null || value === '') {
      continue;
    }
    if (!collection?.getField(field)?.options?.unique) {
      continue;
    }
    const existing = await ctx.db.getRepository('users').findOne({ filter: { [field]: String(value) } });
    if (existing) {
      ctx.log.warn(`[auth-basic-enhancement] sign-up rejected: ${field} is already registered`);
      ctx.throw(
        400,
        ctx.t('This {{field}} is already registered. Please sign in instead, or use another one.', {
          ns: NAMESPACE,
          field: ctx.t(FIELD_LABELS[field], { ns: NAMESPACE }),
        }),
      );
    }
  }
}
