/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context } from '@nocobase/actions';
import { ERR_SEND_CODE_QUOTA, ERR_SIGN_IN_QUOTA, NAMESPACE } from '../constants';
import type PluginAuthBasicEnhancementServer from './plugin';
import { recordThrottleLock, sendCodeReceiverKey } from './throttle-locks';
import { getThrottleSettings } from './throttle-settings';
import { maskTarget } from './verification-options';

/**
 * Password sign-in failures are counted locally for now.
 *
 * `@nocobase/plugin-password-policy` only inspects authenticators of type `Email/Password`, so this
 * auth type would otherwise allow unlimited password guessing. The quota is intentionally keyed by
 * the submitted account only — no IP dimension: an office NAT (or a reverse proxy that does not
 * forward `X-Forwarded-For`) collapses every visitor onto one address, which turns any per-IP quota
 * into a shared budget that blocks everyone at once.
 */
const SIGN_IN_ACCOUNT_QUOTA = { count: 10, windowMs: 5 * 60 * 1000 };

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

function signInKey(account: string) {
  return `sign-in:account:${account}:${SIGN_IN_ACCOUNT_QUOTA.windowMs}`;
}

/** Refuse a password attempt once the account has failed too often inside the window. */
export async function assertSignInAllowed(ctx: Context, account: string) {
  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }
  const key = signInKey(account);
  const count = await counter.get(key);
  if (count >= SIGN_IN_ACCOUNT_QUOTA.count) {
    ctx.log.warn(
      `[auth-basic-enhancement] sign-in throttled rule=account account=${maskTarget(account)} count=${count} max=${
        SIGN_IN_ACCOUNT_QUOTA.count
      } window=${SIGN_IN_ACCOUNT_QUOTA.windowMs / 1000}s`,
    );
    ctx.throw(429, {
      code: ERR_SIGN_IN_QUOTA,
      message: ctx.t(
        'Too many wrong passwords for this account. Please try again in {{window}} minutes, or contact the administrator.',
        { window: Math.max(1, Math.round(SIGN_IN_ACCOUNT_QUOTA.windowMs / 60000)), ns: NAMESPACE },
      ),
    });
  }
}

/** Count one rejected password attempt. */
export async function recordSignInFailure(ctx: Context, account: string) {
  const counter = await getCounter(ctx);
  if (!counter) {
    return;
  }
  await counter.incr(signInKey(account), SIGN_IN_ACCOUNT_QUOTA.windowMs);
}

/** A correct password clears the account window. */
export async function clearSignInFailures(ctx: Context, account: string) {
  const counter = await getCounter(ctx);
  if (!counter || !account) {
    return;
  }
  await counter.reset(signInKey(account));
}
