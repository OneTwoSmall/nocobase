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
import { maskTarget } from './verification-options';

/** Five codes per ten minutes is plenty for a real visitor, too slow to sweep a number list. */
const SEND_CODE_RECEIVER_QUOTA = { count: 5, windowMs: 10 * 60 * 1000 };

/** Five per minute stops bursts, twenty per ten minutes stops slow sweeps. */
const SEND_CODE_IP_QUOTAS = [
  { count: 5, windowMs: 60 * 1000 },
  { count: 20, windowMs: 10 * 60 * 1000 },
];

/** Ten wrong passwords per account + client IP, so one attacker cannot lock a victim out for everyone. */
const SIGN_IN_ACCOUNT_QUOTA = { count: 10, windowMs: 5 * 60 * 1000 };

/** Thirty failures per client IP covers password spraying across many accounts. */
const SIGN_IN_IP_QUOTA = { count: 30, windowMs: 5 * 60 * 1000 };

/**
 * Caller IP for quota keys.
 *
 * `ctx.request.ip` is the socket address, which collapses to the proxy address behind a reverse proxy; the
 * `extractClientIp` middleware resolves the caller from `X-Forwarded-For` (the proxy must overwrite it).
 */
function clientIp(ctx: Context) {
  return (ctx.state?.clientIp as string) || ctx.request?.ip || 'unknown';
}

async function getCounter(ctx: Context) {
  const plugin = ctx.app.getPlugin('auth-basic-enhancement') as PluginAuthBasicEnhancementServer | undefined;
  if (!plugin) {
    return null;
  }
  return plugin.getThrottleCounter();
}

async function assertBelowQuota(
  ctx: Context,
  entries: { key: string; quota: { count: number; windowMs: number } }[],
  message: string,
) {
  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }
  for (const { key, quota } of entries) {
    if ((await counter.get(key)) >= quota.count) {
      ctx.log.warn(`[auth-basic-enhancement] ${message} (ip ${clientIp(ctx)})`);
      ctx.throw(429, ctx.t('Too many requests, please try again later', { ns: NAMESPACE }));
    }
  }
  for (const { key, quota } of entries) {
    await counter.incr(key, quota.windowMs);
  }
}

/**
 * Throttle the public send-code action.
 *
 * A sign-up request for a registered phone / email is answered before an SMS is paid for, which would otherwise
 * turn this unauthenticated endpoint into a cheap enumeration oracle. Rejected requests consume the quota too, so
 * probing numbers costs the same as requesting a code.
 */
export async function assertSendCodeAllowed(ctx: Context, scene: string, receiver: string) {
  const ip = clientIp(ctx);
  const entries = [
    ...SEND_CODE_IP_QUOTAS.map((quota) => ({ key: `send-code:ip:${ip}:${quota.windowMs}`, quota })),
    { key: `send-code:receiver:${scene}:${receiver}`, quota: SEND_CODE_RECEIVER_QUOTA },
  ];
  await assertBelowQuota(ctx, entries, `send-code throttled (${scene}, ${maskTarget(receiver)}, ip ${ip})`);
}

function signInKeys(ctx: Context, account: string) {
  const ip = clientIp(ctx);
  const keys = [{ key: `sign-in:ip:${ip}:${SIGN_IN_IP_QUOTA.windowMs}`, quota: SIGN_IN_IP_QUOTA }];
  if (account) {
    keys.push({
      key: `sign-in:account:${account}:${ip}:${SIGN_IN_ACCOUNT_QUOTA.windowMs}`,
      quota: SIGN_IN_ACCOUNT_QUOTA,
    });
  }
  return keys;
}

/**
 * Refuse a password attempt once the account (or the client IP) has failed too often.
 *
 * Without this, a public deployment allows unlimited password guessing; the account quota is scoped to the
 * caller IP so an attacker cannot lock a known account out for everybody.
 */
export async function assertSignInAllowed(ctx: Context, account: string) {
  const keys = signInKeys(ctx, account);
  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }
  for (const { key, quota } of keys) {
    if ((await counter.get(key)) >= quota.count) {
      ctx.log.warn(`[auth-basic-enhancement] sign-in throttled (ip ${clientIp(ctx)})`);
      ctx.throw(429, ctx.t('Too many failed attempts, please try again later', { ns: NAMESPACE }));
    }
  }
}

/** Count one rejected password attempt. */
export async function recordSignInFailure(ctx: Context, account: string) {
  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }
  for (const { key, quota } of signInKeys(ctx, account)) {
    await counter.incr(key, quota.windowMs);
  }
}

/** A correct password clears the account window; the per-IP window keeps decaying on its own. */
export async function clearSignInFailures(ctx: Context, account: string) {
  const counter = await getCounter(ctx);
  if (!counter || !account) {
    return;
  }
  await counter.reset(`sign-in:account:${account}:${clientIp(ctx)}:${SIGN_IN_ACCOUNT_QUOTA.windowMs}`);
}
