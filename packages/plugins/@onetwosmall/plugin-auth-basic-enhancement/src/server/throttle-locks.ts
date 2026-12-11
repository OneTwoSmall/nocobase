/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context } from '@nocobase/actions';
import { CODE_STATUS_UNUSED, CODE_STATUS_USED } from '@nocobase/plugin-verification';
import { LOCKS_COLLECTION, NAMESPACE, PASSWORD_LOCK_SCENE } from '../constants';
import type PluginAuthBasicEnhancementServer from './plugin';
import { maskTarget } from './verification-options';

/**
 * Counter key of one receiver.
 *
 * The window is part of the key on purpose: lowering / raising the quota creates a fresh key
 * instead of inheriting a half-spent window counted under the old one.
 */
export function sendCodeReceiverKey(scene: string, receiver: string, windowMs: number) {
  return `send-code:receiver:${scene}:${receiver}:${windowMs}`;
}

export type ThrottleLockInput = {
  target: string;
  scene: string;
  count: number;
  maxCount: number;
  windowSeconds: number;
};

/**
 * Flip locked rows whose window already elapsed to `expired`.
 *
 * The counter key expires on its own, so sending is allowed again without any sweep
 * — but without this the admin list kept showing the target as "locked" forever,
 * which reads as if the visitor were still blocked.
 */
export async function expireThrottleLocks(ctx: Context) {
  const repository = ctx.db.getRepository(LOCKS_COLLECTION);
  return repository.update({
    filter: { status: 'locked', expiresAt: { $dateBefore: new Date() } },
    values: { status: 'expired' },
  });
}

/**
 * Upsert the "locked" row of a throttled target.
 *
 * Called only when a request is already rejected, so the extra write never slows down the happy path.
 */
export async function recordThrottleLock(ctx: Context, input: ThrottleLockInput) {
  const repository = ctx.db.getRepository(LOCKS_COLLECTION);
  // A new trip must never refresh a row whose window already elapsed.
  await expireThrottleLocks(ctx);
  const expiresAt = new Date(Date.now() + input.windowSeconds * 1000);
  const lockedAt = new Date();
  const existing = await repository.findOne({
    filter: { target: input.target, scene: input.scene, status: 'locked' },
  });
  if (existing) {
    await repository.update({
      filter: { id: existing.get('id') as number },
      values: {
        count: input.count,
        maxCount: input.maxCount,
        windowSeconds: input.windowSeconds,
        lockedAt,
        expiresAt,
      },
    });
    return;
  }
  await repository.create({
    values: {
      ...input,
      lockedAt,
      expiresAt,
      status: 'locked',
    },
  });
}

export type PasswordLockInput = {
  /** Display value of the lock: the account string the visitor typed. */
  target: string;
  /** Owner of the lock; a password lock is always written for an existing account. */
  userId: number;
  count: number;
  maxCount: number;
  windowSeconds: number;
  unlockAt: Date;
  /** Exact counter key, so a release resets the failures this row was created for. */
  counterKey: string;
};

/**
 * The active local password lock of a subject, or null.
 *
 * Matching by `userId` keeps one row per account even when the visitor alternates between username and
 * phone; an account that does not exist yet can only be matched by the submitted string.
 */
export async function findPasswordLock(ctx: Context, userId: number | null, account: string) {
  const repository = ctx.db.getRepository(LOCKS_COLLECTION);
  const filter: Record<string, unknown> = { scene: PASSWORD_LOCK_SCENE, status: 'locked' };
  if (userId) {
    filter.userId = userId;
  } else if (account) {
    filter.target = account;
  } else {
    return null;
  }
  const record = await repository.findOne({ filter, sort: ['-lockedAt'] });
  if (!record) {
    return null;
  }
  const expiresAt = record.get('expiresAt') as Date | string | null;
  if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
    // Same lazy cleanup as the send-code list: an elapsed window must not keep the account blocked.
    await repository.update({
      filter: { id: record.get('id') as number },
      values: { status: 'expired' },
    });
    return null;
  }
  return {
    unlockAt: expiresAt ? new Date(expiresAt) : null,
    counterKey: (record.get('counterKey') as string) || '',
  };
}

/** Upsert the local password lock row; only called once the attempt quota is already exhausted. */
export async function recordPasswordLock(ctx: Context, input: PasswordLockInput) {
  const repository = ctx.db.getRepository(LOCKS_COLLECTION);
  const filter: Record<string, unknown> = { scene: PASSWORD_LOCK_SCENE, status: 'locked', userId: input.userId };
  const values = {
    target: input.target,
    userId: input.userId,
    scene: PASSWORD_LOCK_SCENE,
    count: input.count,
    maxCount: input.maxCount,
    windowSeconds: input.windowSeconds,
    lockedAt: new Date(),
    expiresAt: input.unlockAt,
    counterKey: input.counterKey,
    status: 'locked',
  };
  const existing = await repository.findOne({ filter });
  if (existing) {
    await repository.update({ filter: { id: existing.get('id') as number }, values });
    return;
  }
  await repository.create({ values });
}

export type ReleaseOptions = {
  ids?: number[];
  target?: string;
  scene?: string;
  reason?: string;
  /** Also spend the unused codes of the target, otherwise the cooldown keeps blocking the visitor. */
  invalidateCodes?: boolean;
};

/**
 * Lift the throttle of one or more targets: reset the counter key, mark the row released and
 * (by default) spend every unused code, so the next send is accepted immediately.
 */
export async function releaseThrottleLocks(ctx: Context, options: ReleaseOptions) {
  const repository = ctx.db.getRepository(LOCKS_COLLECTION);
  const filter: Record<string, unknown> = { status: 'locked' };
  if (options.ids?.length) {
    filter.id = { $in: options.ids };
  } else if (options.target) {
    filter.target = options.target;
    if (options.scene) {
      filter.scene = options.scene;
    }
  } else {
    return { released: 0 };
  }

  const records = await repository.find({ filter });
  if (!records.length) {
    return { released: 0 };
  }

  const plugin = ctx.app.getPlugin(NAMESPACE) as PluginAuthBasicEnhancementServer | undefined;
  const counter = await plugin?.getThrottleCounter();
  const currentUser = ctx.state?.currentUser as { id?: number; email?: string } | undefined;
  const releasedBy = currentUser?.email || (currentUser?.id == null ? '' : String(currentUser.id));
  const codeTargets = new Set<string>();

  for (const record of records) {
    const target = String(record.get('target'));
    const scene = String(record.get('scene'));
    const windowSeconds = Number(record.get('windowSeconds')) || 0;
    if (scene !== PASSWORD_LOCK_SCENE) {
      codeTargets.add(target);
    }
    // Password rows carry the exact counter key; code rows derive it from scene + target + window.
    const counterKey =
      (record.get('counterKey') as string) ||
      (windowSeconds > 0 ? sendCodeReceiverKey(scene, target, windowSeconds * 1000) : '');
    if (counter && counterKey) {
      await counter.reset(counterKey);
    }
    await repository.update({
      filter: { id: record.get('id') as number },
      values: {
        status: 'released',
        releasedAt: new Date(),
        releasedBy,
        releaseReason: options.reason || '',
      },
    });
    ctx.log.info(
      `[auth-basic-enhancement] throttle released target=${maskTarget(target)} scene=${scene} by=${
        releasedBy || 'unknown'
      }`,
    );
  }

  // A password lock has no OTP to invalidate: spending codes of an account name would touch nothing.
  if (options.invalidateCodes !== false) {
    for (const target of codeTargets) {
      await ctx.db.getRepository('otpRecords').update({
        filter: { receiver: target, status: CODE_STATUS_UNUSED },
        values: { status: CODE_STATUS_USED },
      });
    }
  }

  return { released: records.length };
}
