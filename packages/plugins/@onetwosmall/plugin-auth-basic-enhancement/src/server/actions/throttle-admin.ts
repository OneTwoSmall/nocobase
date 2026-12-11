/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context, Next } from '@nocobase/actions';
import { CODE_STATUS_UNUSED } from '@nocobase/plugin-verification';
import { LOCKS_COLLECTION, NAMESPACE } from '../../constants';
import type PluginAuthBasicEnhancementServer from '../plugin';
import { readPasswordPolicy } from '../password-policy';
import { expireThrottleLocks, releaseThrottleLocks, sendCodeReceiverKey } from '../throttle-locks';
import { getThrottleSettings, saveThrottleSettings } from '../throttle-settings';

type Values = Record<string, unknown> & {
  ids?: number[];
  target?: string;
  scene?: string;
  status?: string;
  reason?: string;
  invalidateCodes?: boolean;
  page?: number;
  pageSize?: number;
};

function getValues(ctx: Context): Values {
  const params = (ctx.action.params || {}) as unknown as Record<string, unknown>;
  // `values` carries the POST body; a GET-style call passes its arguments as plain params.
  return { ...params, ...((params.values as Record<string, unknown>) || {}) } as Values;
}

/** Paginated view of the throttled targets, newest first. */
async function listLocks(ctx: Context, next: Next) {
  const { target, scene, status = 'locked', page = 1, pageSize = 20 } = getValues(ctx);
  // Expire first: the counter is gone once the window elapses, so the list must not keep
  // claiming "locked" for a target that can already request codes again.
  await expireThrottleLocks(ctx);
  const filter: Record<string, unknown> = {};
  if (status) {
    filter.status = status;
    if (status === 'locked') {
      filter.expiresAt = { $dateAfter: new Date() };
    }
  }
  if (scene) {
    filter.scene = scene;
  }
  if (target) {
    filter.target = { $includes: target };
  }

  const repository = ctx.db.getRepository(LOCKS_COLLECTION);
  const currentPage = Number(page) || 1;
  const size = Math.min(Number(pageSize) || 20, 200);
  // `findAndCount` resolves to a tuple, and paging is limit / offset at the repository level.
  const [rows, count] = await repository.findAndCount({
    filter,
    sort: ['-lockedAt'],
    limit: size,
    offset: (currentPage - 1) * size,
  });

  // `root`-only endpoint: the full target is returned so an administrator can identify the number.
  ctx.body = {
    data: rows.map((row) => ({
      id: row.get('id'),
      target: row.get('target'),
      scene: row.get('scene'),
      count: row.get('count'),
      maxCount: row.get('maxCount'),
      windowSeconds: row.get('windowSeconds'),
      lockedAt: row.get('lockedAt'),
      expiresAt: row.get('expiresAt'),
      status: row.get('status'),
      releasedAt: row.get('releasedAt'),
      releasedBy: row.get('releasedBy'),
    })),
    meta: { count, page: Number(page) || 1, pageSize: Number(pageSize) || 20 },
  };
  await next();
}

/** Release one target, a list of rows, or every locked row of a scene. */
async function releaseLocks(ctx: Context, next: Next) {
  const { ids, target, scene, reason, invalidateCodes } = getValues(ctx);
  ctx.body = await releaseThrottleLocks(ctx, {
    ids: Array.isArray(ids) && ids.length ? ids.map((id) => Number(id)) : undefined,
    target: target ? String(target) : undefined,
    scene: scene ? String(scene) : undefined,
    reason: reason ? String(reason) : undefined,
    invalidateCodes: invalidateCodes !== false,
  });
  await next();
}

async function getSettings(ctx: Context, next: Next) {
  // The mode decides where an administrator releases a password lock, so it is part of the settings view.
  ctx.body = { ...(await getThrottleSettings(ctx)), passwordPolicy: await readPasswordPolicy(ctx) };
  await next();
}

async function updateSettings(ctx: Context, next: Next) {
  const values = getValues(ctx);
  const saved = await saveThrottleSettings(ctx, values);
  ctx.log.info(
    `[auth-basic-enhancement] throttle settings updated max=${saved.sendCodeMax} window=${saved.sendCodeWindowSeconds}s`,
  );
  ctx.body = saved;
  await next();
}

/**
 * Explain why one target currently cannot receive a code.
 *
 * Every blocker lives in a different store (settings row, cache counter, `otpRecords`, lock table), so
 * "sending fails" alone cannot be triaged from the outside — this returns all of them at once.
 */
async function diagnose(ctx: Context, next: Next) {
  const { target, scene = 'signIn' } = getValues(ctx);
  const receiver = target == null ? '' : String(target);
  await expireThrottleLocks(ctx);
  const settings = await getThrottleSettings(ctx);

  const plugin = ctx.app.getPlugin(NAMESPACE) as PluginAuthBasicEnhancementServer | undefined;
  const counter = await plugin?.getThrottleCounter();
  const windowMs = settings.sendCodeWindowSeconds * 1000;
  const count =
    counter && receiver && settings.sendCodeMax > 0
      ? await counter.get(sendCodeReceiverKey(String(scene), receiver, windowMs))
      : null;

  const pending = receiver
    ? await ctx.db.getRepository('otpRecords').findOne({
        filter: { receiver, status: CODE_STATUS_UNUSED, expiresAt: { $dateAfter: new Date() } },
      })
    : null;
  const locked = receiver
    ? await ctx.db.getRepository(LOCKS_COLLECTION).findOne({
        filter: { target: receiver, status: 'locked' },
      })
    : null;

  ctx.body = {
    settings,
    passwordPolicy: await readPasswordPolicy(ctx),
    counter: { key: receiver ? sendCodeReceiverKey(String(scene), receiver, windowMs) : null, count },
    pendingCode: pending
      ? {
          action: pending.get('action'),
          expiresAt: pending.get('expiresAt'),
          verifierName: pending.get('verifierName'),
        }
      : null,
    lock: locked ? { id: locked.get('id'), status: locked.get('status'), expiresAt: locked.get('expiresAt') } : null,
  };
  await next();
}

export default {
  name: 'basicEnhancementThrottle',
  actions: {
    listLocks,
    releaseLocks,
    getSettings,
    updateSettings,
    diagnose,
  },
};
