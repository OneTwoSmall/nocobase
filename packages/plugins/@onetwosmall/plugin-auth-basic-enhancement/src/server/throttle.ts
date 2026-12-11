/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context } from '@nocobase/actions';
import { ERR_SEND_CODE_QUOTA, ERR_SIGN_IN_LOCKED, ERR_SIGN_IN_QUOTA, NAMESPACE } from '../constants';
import type PluginAuthBasicEnhancementServer from './plugin';
import { findUserLock, lockUserInSystem, readPasswordPolicy } from './password-policy';
import type { PasswordPolicy } from './password-policy';
import { findPasswordLock, recordPasswordLock, recordThrottleLock, sendCodeReceiverKey } from './throttle-locks';
import { getThrottleSettings } from './throttle-settings';
import { maskTarget } from './verification-options';

/** Stored on the lock row; the same wording the professional plugin uses, so both read alike. */
const SIGN_IN_LOCK_REASON = 'Too many sign-in attempts';

async function getCounter(ctx: Context) {
  const plugin = ctx.app.getPlugin(NAMESPACE) as PluginAuthBasicEnhancementServer | undefined;
  if (!plugin) {
    return null;
  }
  return plugin.getThrottleCounter();
}

/**
 * Enforce the configurable send-code quota of one receiver.
 *
 * Only the receiver + scene pair is counted. The rule, the masked target and the current count are
 * logged on rejection, because a bare 429 makes an office-wide block indistinguishable from a single
 * number retrying too often.
 */
export async function assertSendCodeAllowed(ctx: Context, scene: string, receiver: string) {
  const settings = await getThrottleSettings(ctx);
  if (settings.sendCodeMax <= 0) {
    return;
  }
  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }

  const windowMs = settings.sendCodeWindowSeconds * 1000;
  const key = sendCodeReceiverKey(scene, receiver, windowMs);
  const count = await counter.get(key);
  if (count >= settings.sendCodeMax) {
    ctx.log.warn(
      `[auth-basic-enhancement] send-code throttled rule=receiver scene=${scene} target=${maskTarget(
        receiver,
      )} count=${count} max=${settings.sendCodeMax} window=${settings.sendCodeWindowSeconds}s`,
    );
    await recordThrottleLock(ctx, {
      target: receiver,
      scene,
      count,
      maxCount: settings.sendCodeMax,
      windowSeconds: settings.sendCodeWindowSeconds,
    });
    ctx.throw(429, {
      code: ERR_SEND_CODE_QUOTA,
      message: ctx.t(
        'You have reached the limit of {{max}} verification codes within {{window}} minutes. Please try again later, or contact the administrator.',
        {
          max: settings.sendCodeMax,
          window: Math.max(1, Math.round(settings.sendCodeWindowSeconds / 60)),
          ns: NAMESPACE,
        },
      ),
    });
  }

  await counter.incr(key, windowMs);
}

/**
 * One sign-in attempt: the account string typed by the visitor plus the user it resolves to, if any.
 *
 * The password-policy plugin keys its own counter by user id, and this plugin follows it: the same
 * account must spend one budget no matter whether the visitor typed a username, an email or a phone
 * number. An unknown account can only be identified by the string itself, which is still counted so
 * that probing random accounts is throttled too.
 */
export type SignInSubject = {
  account: string;
  userId?: number | null;
};

/** Counter key of one subject; the window is part of the key so a changed interval starts a new budget. */
export function signInCounterKey(subject: SignInSubject, windowMs: number) {
  return subject.userId
    ? `sign-in:user:${subject.userId}:${windowMs}`
    : `sign-in:account:${subject.account}:${windowMs}`;
}

/** The active lock of a subject in whichever mode owns the lock rows right now. */
async function findSignInLock(ctx: Context, subject: SignInSubject, policy: PasswordPolicy) {
  if (policy.mode === 'local') {
    return findPasswordLock(ctx, subject.userId ?? null, subject.account);
  }
  if (!subject.userId) {
    return null;
  }
  return findUserLock(ctx, subject.userId);
}

/**
 * Answer a locked sign-in.
 *
 * 423 is the status the professional plugin uses for the same situation, so the client only needs one
 * branch. `unlockAt: null` is a lock without an end (set by hand in the system list).
 */
export function throwSignInLocked(ctx: Context, unlockAt: Date | null): never {
  const minutes = unlockAt ? Math.max(1, Math.ceil((unlockAt.getTime() - Date.now()) / 60000)) : 0;
  ctx.log.warn(
    `[auth-basic-enhancement] sign-in blocked by lock unlockAt=${unlockAt ? unlockAt.toISOString() : 'never'}`,
  );
  if (!unlockAt) {
    ctx.throw(423, ctx.t('This account is locked. Please contact the administrator to unlock it.', { ns: NAMESPACE }), {
      code: ERR_SIGN_IN_LOCKED,
    });
  }
  ctx.throw(
    423,
    ctx.t(
      'Too many wrong passwords, so this account is locked for now. It will unlock automatically in about {{minutes}} minutes. Please try again later, or contact the administrator.',
      { minutes, ns: NAMESPACE },
    ),
    { code: ERR_SIGN_IN_LOCKED },
  );
}

/**
 * Reject a sign-in before the password is even verified when the account is locked, or when the quota
 * without a lockout has already been spent.
 */
export async function assertSignInAllowed(ctx: Context, subject: SignInSubject) {
  const policy = await readPasswordPolicy(ctx);
  if (policy.maxSignInAttempts <= 0) {
    return;
  }

  const lock = await findSignInLock(ctx, subject, policy);
  if (lock) {
    throwSignInLocked(ctx, lock.unlockAt);
  }

  // While the policy locks accounts, the lock row is the only gate: an administrator who removes the row
  // must be able to let the user in at once, so a leftover counter is not allowed to keep blocking.
  if (policy.lockoutSeconds > 0 && subject.userId) {
    return;
  }

  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }
  const windowMs = policy.intervalSeconds * 1000;
  const count = await counter.get(signInCounterKey(subject, windowMs));
  if (count >= policy.maxSignInAttempts) {
    ctx.log.warn(
      `[auth-basic-enhancement] sign-in throttled rule=account account=${maskTarget(
        subject.account,
      )} count=${count} max=${policy.maxSignInAttempts} window=${policy.intervalSeconds}s mode=${policy.mode}`,
    );
    ctx.throw(429, {
      code: ERR_SIGN_IN_QUOTA,
      message: ctx.t(
        'Too many wrong passwords for this account. Please try again in {{window}} minutes, or contact the administrator.',
        { window: Math.max(1, Math.round(policy.intervalSeconds / 60)), ns: NAMESPACE },
      ),
    });
  }
}

export type SignInFailure = {
  /** The attempt that just failed crossed the quota and the account has been locked. */
  locked: boolean;
  unlockAt?: Date;
};

/**
 * Count one rejected password and lock the account once the quota is crossed.
 *
 * The lock is written in the same step as the rejection, so the visitor is told right away instead of
 * being allowed one more attempt against an account that is already over the limit.
 */
export async function recordSignInFailure(ctx: Context, subject: SignInSubject): Promise<SignInFailure> {
  const policy = await readPasswordPolicy(ctx);
  if (policy.maxSignInAttempts <= 0) {
    return { locked: false };
  }
  const counter = await getCounter(ctx);
  if (!counter) {
    return { locked: false };
  }

  const windowMs = policy.intervalSeconds * 1000;
  const key = signInCounterKey(subject, windowMs);
  const count = await counter.incr(key, windowMs);
  if (count < policy.maxSignInAttempts || policy.lockoutSeconds <= 0) {
    return { locked: false };
  }

  const unlockAt = new Date(Date.now() + policy.lockoutSeconds * 1000);
  if (!subject.userId) {
    // Nothing to lock: an account that does not exist can only be throttled by the counter, which also
    // keeps the admin list free of rows no administrator can identify.
    return { locked: false };
  }
  if (policy.mode === 'local') {
    await recordPasswordLock(ctx, {
      target: subject.account,
      userId: subject.userId,
      count,
      maxCount: policy.maxSignInAttempts,
      windowSeconds: policy.intervalSeconds,
      unlockAt,
      counterKey: key,
    });
  } else {
    await lockUserInSystem(ctx, subject.userId, policy.lockoutSeconds, SIGN_IN_LOCK_REASON);
  }

  ctx.log.warn(
    `[auth-basic-enhancement] sign-in locked mode=${policy.mode} account=${maskTarget(subject.account)} userId=${
      subject.userId ?? '-'
    } count=${count} max=${policy.maxSignInAttempts} unlockAt=${unlockAt.toISOString()}`,
  );
  return { locked: true, unlockAt };
}

/** A correct password clears the account window, in both modes. */
export async function clearSignInFailures(ctx: Context, subject: SignInSubject) {
  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }
  const policy = await readPasswordPolicy(ctx);
  await counter.reset(signInCounterKey(subject, policy.intervalSeconds * 1000));
}
