/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CODE_STATUS_UNUSED, SMSOTPVerification } from '@nocobase/plugin-verification';
import { randomInt, randomUUID } from 'crypto';
import {
  CHANNEL_SMS,
  ERR_PROVIDER_RATE_LIMIT,
  ERR_PROVIDER_UNAVAILABLE,
  ERR_SEND_CODE_COOLDOWN,
  MSG_INTERNAL_UNAVAILABLE,
  MSG_VERIFICATION_UNAVAILABLE,
  NAMESPACE,
} from '../../constants';
import { maskTarget } from '../verification-options';
import type { VerificationChannel } from '../channel-manager';

/** Verification type provided by `plugin-verification` for SMS one-time codes. */
const SMS_OTP_VERIFICATION_TYPE = 'sms-otp';

/**
 * Built-in SMS channel.
 *
 * Delivery reuses `plugin-verification`'s SMS OTP pipeline: the verifier record resolves a provider
 * (Aliyun / Tencent / any provider registered by another plugin) and this channel mirrors the
 * `smsOTP:create` steps — 60 second per-receiver rate limit, code generation, `otpRecords` insert —
 * so `verificationManager.verify()` can consume the record unchanged.
 */
export const smsChannel: VerificationChannel = {
  key: CHANNEL_SMS,
  title: 'SMS',
  field: 'phone',
  verificationType: SMS_OTP_VERIFICATION_TYPE,
  async send(ctx, { action, verifier, receiver }) {
    const verifierRecord = await ctx.db.getRepository('verifiers').findOne({
      filter: { name: verifier },
    });
    if (!verifierRecord) {
      ctx.log.warn(`[auth-basic-enhancement] verifier "${verifier}" does not exist`);
      ctx.throw(400, ctx.t(MSG_VERIFICATION_UNAVAILABLE, { ns: NAMESPACE }));
    }

    const verification = new SMSOTPVerification({
      ctx,
      verifier: verifierRecord,
      options: verifierRecord.options,
    });
    const provider = await verification.getProvider();
    if (!provider) {
      ctx.log.error(`[auth-basic-enhancement] no SMS provider for verifier (${verifier})`);
      ctx.throw(500, ctx.t(MSG_INTERNAL_UNAVAILABLE, { ns: NAMESPACE }));
    }

    const pending = await ctx.db.getRepository('otpRecords').findOne({
      filter: {
        action,
        receiver,
        status: CODE_STATUS_UNUSED,
        expiresAt: { $dateAfter: new Date() },
      },
    });
    if (pending) {
      const expiresAt = new Date(pending.get('expiresAt'));
      const seconds = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));
      // The cooldown is per receiver: log it, otherwise a blocked visitor looks like a broken channel.
      ctx.log.warn(
        `[auth-basic-enhancement] send-code cooldown rule=pending-code action=${action} receiver=${maskTarget(
          receiver,
        )} expiresAt=${expiresAt.toISOString()} remaining=${seconds}s`,
      );
      ctx.throw(429, {
        code: ERR_SEND_CODE_COOLDOWN,
        message: ctx.t('A code has already been sent. Please request a new one in {{time}} seconds.', {
          time: seconds,
          ns: NAMESPACE,
        }),
      });
    }

    const code = randomInt(0, 1000000).toString(10).padStart(6, '0');
    try {
      await provider.send(receiver, { code });
    } catch (error) {
      const message = (error as Error)?.message || String(error);
      switch ((error as Error)?.name) {
        case 'InvalidReceiver':
          return ctx.throw(400, {
            code: 'InvalidReceiver',
            message: ctx.t('That phone number does not look right. Please check it and try again.', {
              ns: NAMESPACE,
            }),
          });
        case 'RateLimit':
          // A provider-side frequency limit and a broken channel look identical to the visitor, so the
          // raw provider message must reach the log — dropping it is what turns this into a mystery.
          ctx.log.error(`[auth-basic-enhancement] SMS provider rate limited: ${message}`);
          return ctx.throw(429, {
            code: ERR_PROVIDER_RATE_LIMIT,
            message: ctx.t('The SMS channel is busy right now. Please try again in a minute.', { ns: NAMESPACE }),
          });
        default:
          ctx.log.error(`[auth-basic-enhancement] SMS provider failed: ${message}`);
          return ctx.throw(500, {
            code: ERR_PROVIDER_UNAVAILABLE,
            message: ctx.t(
              'The verification code could not be sent. Please try again later, or contact the administrator.',
              { ns: NAMESPACE },
            ),
          });
      }
    }

    const record = await ctx.db.getRepository('otpRecords').create({
      values: {
        id: randomUUID(),
        action,
        receiver,
        code,
        expiresAt: Date.now() + (verification.expiresIn ?? 120) * 1000,
        status: CODE_STATUS_UNUSED,
        verifierName: verifier,
      },
    });

    return { expiresAt: record.expiresAt };
  },
  validate(target) {
    return /^\+?\d{6,20}$/.test(String(target || '')) || 'Please enter a valid phone number';
  },
};
