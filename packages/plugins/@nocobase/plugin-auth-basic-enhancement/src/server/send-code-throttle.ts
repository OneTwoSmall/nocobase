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
import type PluginAuthBasicEnhancementServer from './plugin';

/** Five codes per ten minutes is plenty for a real visitor, too slow to sweep a number list. */
const RECEIVER_QUOTA = { count: 5, windowMs: 10 * 60 * 1000 };

/** Five per minute stops bursts, twenty per ten minutes stops slow sweeps. */
const IP_QUOTAS = [
  { count: 5, windowMs: 60 * 1000 },
  { count: 20, windowMs: 10 * 60 * 1000 },
];

/**
 * Throttle the public send-code action.
 *
 * A sign-up request for a registered phone / email is answered before an SMS is paid for, which would otherwise
 * turn this unauthenticated endpoint into a cheap enumeration oracle. Rejected requests consume the quota too, so
 * probing numbers costs the same as requesting a code.
 */
export async function assertSendCodeAllowed(ctx: Context, scene: string, receiver: string) {
  const plugin = ctx.app.getPlugin('auth-basic-enhancement') as PluginAuthBasicEnhancementServer | undefined;
  if (!plugin) {
    return;
  }
  const counter = await plugin.getSendCodeCounter();
  const ip = ctx.request?.ip || 'unknown';
  const quotas = [
    ...IP_QUOTAS.map((quota) => ({ key: `ip:${ip}:${quota.windowMs}`, quota })),
    { key: `receiver:${scene}:${receiver}`, quota: RECEIVER_QUOTA },
  ];

  for (const { key, quota } of quotas) {
    if ((await counter.get(key)) >= quota.count) {
      ctx.throw(429, ctx.t('Too many requests, please try again later', { ns: NAMESPACE }));
    }
  }
  for (const { key, quota } of quotas) {
    await counter.incr(key, quota.windowMs);
  }
}
