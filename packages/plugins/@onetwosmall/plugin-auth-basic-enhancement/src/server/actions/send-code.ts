/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context, Next } from '@nocobase/actions';
import {
  CHANNEL_NONE,
  MSG_INTERNAL_UNAVAILABLE,
  MSG_VERIFICATION_UNAVAILABLE,
  NAMESPACE,
  SIGN_IN_ACTION,
  SIGN_UP_ACTION,
  targetFieldLabel,
} from '../../constants';
import { assertSignupFieldsAvailable } from '../availability';
import { assertSendCodeAllowed } from '../throttle';
import { getVerificationOptions } from '../verification-options';
import type PluginAuthBasicEnhancementServer from '../plugin';

type SendCodeValues = {
  /** Authenticator name (the `name` column on `authenticators`). */
  authenticator?: string;
  /** Which scene the code is requested for. */
  action?: 'signUp' | 'signIn';
  /** Sign-up only: the phone number / email address typed by the visitor. */
  receiver?: string;
  /** Sign-in only: the ticket returned by the first `auth:signIn` call. */
  ticket?: string;
};

/**
 * Public endpoint used by the sign-up / sign-in forms to obtain a verification code.
 *
 * Sign-up: the receiver comes from the form (the user does not exist yet).
 * Sign-in: the receiver is resolved server-side from the ticket, so an anonymous caller can never
 * pick an arbitrary phone number / email address to send codes to.
 */
async function sendCode(ctx: Context, next: Next) {
  const values = (ctx.action.params?.values || {}) as SendCodeValues;
  const scene = values.action === 'signIn' ? 'signIn' : 'signUp';
  const plugin = ctx.app.getPlugin(NAMESPACE) as PluginAuthBasicEnhancementServer | undefined;
  if (!plugin) {
    ctx.log.error('[auth-basic-enhancement] auth plugin instance is not available');
    ctx.throw(500, ctx.t(MSG_INTERNAL_UNAVAILABLE, { ns: NAMESPACE }));
  }

  const authenticator = await ctx.db.getRepository('authenticators').findOne({
    filter: {
      name: values.authenticator,
      enabled: true,
    },
  });
  if (!authenticator) {
    ctx.throw(
      400,
      ctx.t('This sign-in method is unavailable. Please refresh the page and try again.', { ns: NAMESPACE }),
    );
  }

  const config = getVerificationOptions(authenticator.options as Record<string, unknown>);
  if (config.channel === CHANNEL_NONE || !config[scene].enabled) {
    ctx.throw(
      403,
      ctx.t('Verification is not enabled for this action. Please contact the administrator.', { ns: NAMESPACE }),
    );
  }
  const channel = plugin.channelManager.get(config.channel);
  if (!channel) {
    ctx.log.error(`[auth-basic-enhancement] verification channel "${config.channel}" has no adapter`);
    ctx.throw(400, ctx.t(MSG_VERIFICATION_UNAVAILABLE, { ns: NAMESPACE }));
  }
  const verifier = await ctx.db.getRepository('verifiers').findOne({
    filter: {
      name: config.verifier,
    },
  });
  if (!verifier) {
    ctx.log.warn(`[auth-basic-enhancement] verifier "${config.verifier}" does not exist`);
    ctx.throw(400, ctx.t(MSG_VERIFICATION_UNAVAILABLE, { ns: NAMESPACE }));
  }
  if (channel.verificationType && verifier.get('verificationType') !== channel.verificationType) {
    ctx.log.error(
      `[auth-basic-enhancement] verifier "${config.verifier}" type does not match channel "${config.channel}"`,
    );
    ctx.throw(400, ctx.t(MSG_VERIFICATION_UNAVAILABLE, { ns: NAMESPACE }));
  }

  let receiver: string;
  if (scene === 'signIn') {
    const userId = await plugin.getSignInTicketUserId(String(values.ticket || ''));
    if (!userId) {
      ctx.log.warn('[auth-basic-enhancement] send-code called with an unknown or expired sign-in ticket');
      ctx.throw(401, ctx.t('This verification step has timed out. Please sign in again.', { ns: NAMESPACE }));
    }
    const user = await ctx.db.getRepository('users').findOne({ filter: { id: userId } });
    const target = user?.get(channel.field);
    if (!target) {
      ctx.throw(
        403,
        ctx.t('Your account has no {{field}} bound yet. Please contact the administrator.', {
          ns: NAMESPACE,
          field: targetFieldLabel((key) => ctx.t(key, { ns: NAMESPACE }), channel.field),
        }),
      );
    }
    receiver = String(target);
  } else {
    receiver = String(values.receiver || '').trim();
    if (!receiver) {
      ctx.throw(
        400,
        ctx.t('Please enter your {{field}} first.', {
          ns: NAMESPACE,
          field: targetFieldLabel((key) => ctx.t(key, { ns: NAMESPACE }), channel.field),
        }),
      );
    }
    const valid = channel.validate ? channel.validate(receiver) : true;
    if (valid !== true) {
      ctx.throw(
        400,
        ctx.t(typeof valid === 'string' ? valid : 'Please check the value you entered and try again.', {
          ns: NAMESPACE,
        }),
      );
    }
  }

  // Throttle first: a rejected target must consume quota too, otherwise probing numbers stays free.
  await assertSendCodeAllowed(ctx, scene, receiver);
  if (scene === 'signUp') {
    // Report a taken target before an SMS is paid for: a sign-up code is only delivered to a value that can
    // still be registered. The username is unknown here, so it is checked again when the form is submitted.
    await assertSignupFieldsAvailable(ctx, { [channel.field]: receiver });
  }

  ctx.body = await channel.send(ctx, {
    action: scene === 'signIn' ? SIGN_IN_ACTION : SIGN_UP_ACTION,
    verifier: String(verifier.get('name')),
    receiver,
  });
  await next();
}

export default {
  name: 'basicEnhancement',
  actions: {
    sendCode,
  },
};
