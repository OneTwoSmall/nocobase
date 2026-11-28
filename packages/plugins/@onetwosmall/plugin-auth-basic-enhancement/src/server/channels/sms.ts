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
import { CHANNEL_SMS, MSG_INTERNAL_UNAVAILABLE, MSG_VERIFICATION_UNAVAILABLE, NAMESPACE } from '../../constants';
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
      const seconds = Math.max(1, Math.ceil((new Date(pending.get('expiresAt')).getTime() - Date.now()) / 1000));
      ctx.throw(429, {
        code: 'RateLimit',
        message: ctx.t("Please don't retry in {{time}} seconds", { time: seconds, ns: NAMESPACE }),
      });
    }

    const code = randomInt(0, 1000000).toString(10).padStart(6, '0');
    try {
      await provider.send(receiver, { code });
    } catch (error) {
      switch (error?.name) {
        case 'InvalidReceiver':
          return ctx.throw(400, {
            code: 'InvalidReceiver',
            message: ctx.t('Not a valid cellphone number, please re-enter', { ns: NAMESPACE }),
          });
        case 'RateLimit':
          return ctx.throw(429, ctx.t('You are trying so frequently, please slow down', { ns: NAMESPACE }));
        default:
          ctx.log.error(error);
          return ctx.throw(
            500,
            ctx.t('Verification send failed, please try later or contact to administrator', { ns: NAMESPACE }),
          );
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
