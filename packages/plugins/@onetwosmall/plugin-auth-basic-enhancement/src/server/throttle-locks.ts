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
import { LOCKS_COLLECTION, NAMESPACE } from '../constants';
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
  const targets = new Set<string>();

  for (const record of records) {
    const target = String(record.get('target'));
    const scene = String(record.get('scene'));
    const windowSeconds = Number(record.get('windowSeconds')) || 0;
    targets.add(target);
    if (counter && windowSeconds > 0) {
      await counter.reset(sendCodeReceiverKey(scene, target, windowSeconds * 1000));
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

  if (options.invalidateCodes !== false) {
    for (const target of targets) {
      await ctx.db.getRepository('otpRecords').update({
        filter: { receiver: target, status: CODE_STATUS_UNUSED },
        values: { status: CODE_STATUS_USED },
      });
    }
  }

  return { released: records.length };
}
