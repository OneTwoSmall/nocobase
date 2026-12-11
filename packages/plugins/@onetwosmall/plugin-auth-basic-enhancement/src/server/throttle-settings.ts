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
  DEFAULT_PASSWORD_LOCKOUT_SECONDS,
  DEFAULT_PASSWORD_MAX_ATTEMPTS,
  DEFAULT_PASSWORD_WINDOW_SECONDS,
  DEFAULT_SEND_CODE_MAX,
  DEFAULT_SEND_CODE_WINDOW_SECONDS,
  PASSWORD_LOCKOUT_CEILING_SECONDS,
  PASSWORD_MAX_ATTEMPTS_CEILING,
  PASSWORD_WINDOW_CEILING_SECONDS,
  PASSWORD_WINDOW_MIN_SECONDS,
  SEND_CODE_MAX_CEILING,
  SEND_CODE_WINDOW_CEILING_SECONDS,
  SETTINGS_COLLECTION,
} from '../constants';

export type ThrottleSettings = {
  /** Codes one receiver may request inside the window. `0` disables the quota. */
  sendCodeMax: number;
  sendCodeWindowSeconds: number;
  /** Wrong passwords allowed inside the window while the password policy plugin is absent. `0` disables the limit. */
  passwordMaxAttempts: number;
  passwordWindowSeconds: number;
  /** `0` only rejects further attempts: no lock row is written and nothing has to be released. */
  passwordLockoutSeconds: number;
};

export const DEFAULT_THROTTLE_SETTINGS: ThrottleSettings = {
  sendCodeMax: DEFAULT_SEND_CODE_MAX,
  sendCodeWindowSeconds: DEFAULT_SEND_CODE_WINDOW_SECONDS,
  passwordMaxAttempts: DEFAULT_PASSWORD_MAX_ATTEMPTS,
  passwordWindowSeconds: DEFAULT_PASSWORD_WINDOW_SECONDS,
  passwordLockoutSeconds: DEFAULT_PASSWORD_LOCKOUT_SECONDS,
};

function toBoundedInt(value: unknown, fallback: number, ceiling: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return Math.min(Math.floor(parsed), ceiling);
}

/** While the limit is on, a window too short to accumulate attempts is lifted to the floor. */
function clampPasswordWindow(windowSeconds: number, maxAttempts: number) {
  if (maxAttempts === 0) {
    return windowSeconds;
  }
  return Math.max(windowSeconds, PASSWORD_WINDOW_MIN_SECONDS);
}

/**
 * Normalise a stored / submitted quota.
 *
 * The two send-code numbers are validated as a pair: a quota with a max but no window (or the other way
 * round) would either block everyone forever or allow everything, so `0` on either side turns the whole
 * quota off. The three password numbers are independent: `0` attempts turns the limit off, while `0`
 * lockout keeps counting and rejecting without locking the account.
 */
export function normalizeThrottleSettings(raw?: Record<string, unknown> | null): ThrottleSettings {
  const source = raw || {};
  const sendCodeMax = toBoundedInt(source.sendCodeMax, DEFAULT_SEND_CODE_MAX, SEND_CODE_MAX_CEILING);
  const sendCodeWindowSeconds = toBoundedInt(
    source.sendCodeWindowSeconds,
    DEFAULT_SEND_CODE_WINDOW_SECONDS,
    SEND_CODE_WINDOW_CEILING_SECONDS,
  );
  const passwordMaxAttempts = toBoundedInt(
    source.passwordMaxAttempts,
    DEFAULT_PASSWORD_MAX_ATTEMPTS,
    PASSWORD_MAX_ATTEMPTS_CEILING,
  );
  const passwordWindowSeconds = clampPasswordWindow(
    toBoundedInt(source.passwordWindowSeconds, DEFAULT_PASSWORD_WINDOW_SECONDS, PASSWORD_WINDOW_CEILING_SECONDS),
    passwordMaxAttempts,
  );
  const passwordLockoutSeconds = toBoundedInt(
    source.passwordLockoutSeconds,
    DEFAULT_PASSWORD_LOCKOUT_SECONDS,
    PASSWORD_LOCKOUT_CEILING_SECONDS,
  );

  const sendCode =
    sendCodeMax === 0 || sendCodeWindowSeconds === 0
      ? { sendCodeMax: 0, sendCodeWindowSeconds: 0 }
      : { sendCodeMax, sendCodeWindowSeconds };

  return { ...sendCode, passwordMaxAttempts, passwordWindowSeconds, passwordLockoutSeconds };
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
