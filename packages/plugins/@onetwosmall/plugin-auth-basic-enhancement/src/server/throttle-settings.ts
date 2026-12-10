/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context } from '@nocobase/actions';
import {
  DEFAULT_SEND_CODE_MAX,
  DEFAULT_SEND_CODE_WINDOW_SECONDS,
  SEND_CODE_MAX_CEILING,
  SEND_CODE_WINDOW_CEILING_SECONDS,
  SETTINGS_COLLECTION,
} from '../constants';

export type ThrottleSettings = {
  /** Codes one receiver may request inside the window. `0` disables the quota. */
  sendCodeMax: number;
  sendCodeWindowSeconds: number;
};

export const DEFAULT_THROTTLE_SETTINGS: ThrottleSettings = {
  sendCodeMax: DEFAULT_SEND_CODE_MAX,
  sendCodeWindowSeconds: DEFAULT_SEND_CODE_WINDOW_SECONDS,
};

function toBoundedInt(value: unknown, fallback: number, ceiling: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return Math.min(Math.floor(parsed), ceiling);
}

/**
 * Normalise a stored / submitted quota.
 *
 * The two numbers are validated as a pair: a quota with a max but no window (or the other way
 * round) would either block everyone forever or allow everything, so `0` on either side turns the
 * whole quota off.
 */
export function normalizeThrottleSettings(raw?: Record<string, unknown> | null): ThrottleSettings {
  const source = raw || {};
  const sendCodeMax = toBoundedInt(source.sendCodeMax, DEFAULT_SEND_CODE_MAX, SEND_CODE_MAX_CEILING);
  const sendCodeWindowSeconds = toBoundedInt(
    source.sendCodeWindowSeconds,
    DEFAULT_SEND_CODE_WINDOW_SECONDS,
    SEND_CODE_WINDOW_CEILING_SECONDS,
  );
  if (sendCodeMax === 0 || sendCodeWindowSeconds === 0) {
    return { sendCodeMax: 0, sendCodeWindowSeconds: 0 };
  }
  return { sendCodeMax, sendCodeWindowSeconds };
}

/** Read the quota of the plugin; a missing row means "never saved yet", so the defaults apply. */
export async function getThrottleSettings(ctx: Context): Promise<ThrottleSettings> {
  const record = await ctx.db.getRepository(SETTINGS_COLLECTION).findOne();
  return normalizeThrottleSettings(record?.get('options') as Record<string, unknown> | undefined);
}

export async function saveThrottleSettings(ctx: Context, values: Record<string, unknown>): Promise<ThrottleSettings> {
  const next = normalizeThrottleSettings(values);
  const repository = ctx.db.getRepository(SETTINGS_COLLECTION);
  const record = await repository.findOne();
  if (record) {
    await repository.update({ filter: { id: record.get('id') as number }, values: { options: next } });
  } else {
    await repository.create({ values: { options: next } });
  }
  return next;
}
