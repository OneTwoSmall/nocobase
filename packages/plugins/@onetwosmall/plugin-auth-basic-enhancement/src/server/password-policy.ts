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
} from '../constants';
import { getThrottleSettings } from './throttle-settings';
import { ensurePasswordPolicyTables } from './password-policy-tables';

/** Plugin that owns the password policy and the `lockedUsers` table (professional edition). */
const PASSWORD_POLICY_PLUGIN = 'password-policy';

/**
 * Defaults of the local mode.
 *
 * They are the shipped configuration (10 wrong passwords inside 5 minutes lock the account for 5
 * minutes) and only the seed of the settings row — every login reads the editable values, see
 * `readLocalPolicy`. A lockout is kept in the defaults because this plugin owns the lock rows in this
 * mode: without one, the window is the only release, which leaves a brute-forced account unusable for
 * the whole window.
 */
export const FALLBACK_POLICY = {
  maxSignInAttempts: DEFAULT_PASSWORD_MAX_ATTEMPTS,
  intervalSeconds: DEFAULT_PASSWORD_WINDOW_SECONDS,
  lockoutSeconds: DEFAULT_PASSWORD_LOCKOUT_SECONDS,
};

export type PasswordPolicyMode = 'system' | 'local';

export type PasswordPolicy = {
  /** `system`: thresholds and lock rows belong to `plugin-password-policy`; `local`: we own them. */
  mode: PasswordPolicyMode;
  /** `0` means "no limit", same meaning as in the professional plugin. */
  maxSignInAttempts: number;
  intervalSeconds: number;
  /** `0` mirrors the plugin semantics: count and reject, but never write a lock row. */
  lockoutSeconds: number;
};

function toPositiveInt(value: unknown, fallback: number, { allowZero = false } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  if (parsed === 0) {
    return allowZero ? 0 : fallback;
  }
  return Math.floor(parsed);
}

/**
 * Map the password-policy `options` onto our shape.
 *
 * Kept pure so the mapping can be unit-tested without the professional plugin installed.
 */
export function normalizePasswordPolicy(options?: Record<string, unknown> | null): PasswordPolicy {
  const source = options || {};
  return {
    mode: 'system',
    // `0` is the plugin's "No limit"; a missing value falls back to our own default instead of silently disabling.
    maxSignInAttempts: toPositiveInt(source.maxSignInAttempts, FALLBACK_POLICY.maxSignInAttempts, { allowZero: true }),
    intervalSeconds: toPositiveInt(source.maxSignInAttemptsInterval, FALLBACK_POLICY.intervalSeconds),
    lockoutSeconds: toPositiveInt(source.lockoutDuration, 0, { allowZero: true }),
  };
}

type PasswordPolicyPlugin = {
  getPasswordPolicy?: () => Promise<Record<string, unknown> | null>;
};

function getPasswordPolicyPlugin(ctx: Context): PasswordPolicyPlugin | undefined {
  const plugin = ctx.app.pm?.get?.(PASSWORD_POLICY_PLUGIN) || ctx.app.getPlugin?.(PASSWORD_POLICY_PLUGIN);
  return plugin as PasswordPolicyPlugin | undefined;
}

/** Whether the professional plugin is loaded right now. */
export function hasSystemPasswordPolicy(ctx: Context) {
  const plugin = getPasswordPolicyPlugin(ctx);
  return typeof plugin?.getPasswordPolicy === 'function';
}

/**
 * Read the effective policy.
 *
 * Resolved on every call (the plugin caches its own options), so enabling / disabling
 * `plugin-password-policy` while the app is running switches the mode on the next sign-in — no
 * restart, no migration, no stored flag to go stale.
 */
export async function readPasswordPolicy(ctx: Context): Promise<PasswordPolicy> {
  const plugin = getPasswordPolicyPlugin(ctx);
  if (typeof plugin?.getPasswordPolicy !== 'function') {
    return readLocalPolicy(ctx);
  }
  // Enabling the plugin without `nocobase upgrade` leaves its tables missing, and the read below would
  // then fail into local mode for good. Building them here keeps system mode reachable.
  await ensurePasswordPolicyTables(ctx.app);
  try {
    const options = await plugin.getPasswordPolicy();
    if (!options) {
      return readLocalPolicy(ctx);
    }
    return normalizePasswordPolicy(options);
  } catch (error) {
    ctx.log.warn(`[auth-basic-enhancement] cannot read the password policy, falling back to local: ${error}`);
    return readLocalPolicy(ctx);
  }
}

/**
 * Thresholds of the local mode: the three numbers live in this plugin's settings row, so the
 * administrator can tune them without touching code.
 */
async function readLocalPolicy(ctx: Context): Promise<PasswordPolicy> {
  const settings = await getThrottleSettings(ctx);
  return {
    mode: 'local',
    maxSignInAttempts: settings.passwordMaxAttempts,
    intervalSeconds: settings.passwordWindowSeconds,
    lockoutSeconds: settings.passwordLockoutSeconds,
  };
}

function lockedUsersRepository(ctx: Context) {
  if (!hasSystemPasswordPolicy(ctx)) {
    return null;
  }
  // The table only exists while the professional plugin is installed.
  if (!ctx.db.getCollection('lockedUsers')) {
    return null;
  }
  return ctx.db.getRepository('lockedUsers');
}

/** The active lock of a user, normalised so both modes report the same shape. */
export type UserLock = {
  /** `null` means the lock is permanent (the professional plugin allows that when set by hand). */
  unlockAt: Date | null;
};

/**
 * The active lock row of a user, or null.
 *
 * An expired row is removed (same lazy cleanup the professional plugin performs) so the account
 * never stays blocked by a stale record.
 */
export async function findUserLock(ctx: Context, userId: number): Promise<UserLock | null> {
  const repository = lockedUsersRepository(ctx);
  if (!repository) {
    return null;
  }
  const record = await repository.findOne({ filter: { userId } });
  if (!record) {
    return null;
  }
  const raw = record.get('unlockTs') as Date | string | number | null;
  const unlockTs = raw == null ? null : new Date(raw);
  if (unlockTs && unlockTs.getTime() <= Date.now()) {
    await record.destroy();
    return null;
  }
  return { unlockAt: unlockTs };
}

/** Write (or refresh) the lock row of a user in the system table. */
export async function lockUserInSystem(ctx: Context, userId: number, seconds: number, reason: string) {
  const repository = lockedUsersRepository(ctx);
  if (!repository || seconds <= 0) {
    return false;
  }
  await repository.updateOrCreate({
    filterKeys: ['userId'],
    values: {
      userId,
      lockedTs: new Date(),
      unlockTs: new Date(Date.now() + seconds * 1000),
      lockReason: reason,
    },
  });
  return true;
}
