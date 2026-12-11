/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { AuthConfig } from '@nocobase/auth';
import { Model } from '@nocobase/database';
import { BasicAuth } from '@nocobase/plugin-auth';
import PluginVerificationServer from '@nocobase/plugin-verification';
import {
  CHANNEL_NONE,
  MSG_INTERNAL_UNAVAILABLE,
  MSG_VERIFICATION_UNAVAILABLE,
  NAMESPACE,
  SIGN_IN_ACTION,
  SIGN_UP_ACTION,
  targetFieldLabel,
} from '../constants';
import { assertSignupFieldsAvailable } from './availability';
import type { VerificationChannel } from './channel-manager';
import type PluginAuthBasicEnhancementServer from './plugin';
import { getVerificationOptions, maskTarget, VerificationOptions } from './verification-options';
import { assertSignInAllowed, clearSignInFailures, recordSignInFailure, throwSignInLocked } from './throttle';
import type { SignInSubject } from './throttle';

export type SignInVerificationRequired = {
  verificationRequired: true;
  ticket: string;
  channel: {
    key: string;
    title: string;
    maskedTarget: string;
  };
};

type ValidationError = Error & {
  status?: number;
};

/** A code that has been validated but not spent yet; the caller decides when to consume it. */
type VerifiedCode = {
  consume: () => Promise<void>;
};

/**
 * Basic username/password authentication plus a verification code for sign-up and sign-in.
 *
 * Sign-up: reject a taken username / email / phone, verify the code delivered to the configured channel
 * target, then hand over to `BasicAuth.signUp()` (field/password validation + user creation). The code is
 * spent only once the account exists, so a rejected sign-up does not force the visitor to request a new one.
 * Because the receiver may not be part of the stock `signupForm` (this plugin cannot extend the Basic settings
 * form), it is written back onto the created user when Basic did not pick it up.
 * Sign-in: validate the password → hand back a short-lived ticket without issuing a token → the
 * second submit (with `code` + `ticket`) verifies the code before the token is signed.
 */
export class BasicEnhancementAuth extends BasicAuth {
  constructor(config: AuthConfig) {
    super(config);
  }

  protected get plugin(): PluginAuthBasicEnhancementServer {
    return this.ctx.app.getPlugin(NAMESPACE) as PluginAuthBasicEnhancementServer;
  }

  /** Verification settings of the current authenticator (`options.public.verification`). */
  protected get verification(): VerificationOptions {
    return getVerificationOptions(this.authenticator.options);
  }

  /**
   * Resolve the single active channel adapter. Throws a configuration error rather than silently
   * skipping verification, so a misconfigured authenticator can never downgrade the flow.
   */
  protected getActiveChannel(): { channel: VerificationChannel; verifier: string } {
    const ctx = this.ctx;
    const { channel: channelKey, verifier } = this.verification;
    if (channelKey === CHANNEL_NONE) {
      ctx.log.error('[auth-basic-enhancement] no verification channel is configured on the authenticator');
      ctx.throw(500, ctx.t(MSG_INTERNAL_UNAVAILABLE, { ns: NAMESPACE }));
    }
    const channel = this.plugin?.channelManager.get(channelKey);
    if (!channel) {
      ctx.log.error(`[auth-basic-enhancement] verification channel "${channelKey}" has no adapter`);
      ctx.throw(500, ctx.t(MSG_INTERNAL_UNAVAILABLE, { ns: NAMESPACE }));
    }
    if (!verifier) {
      ctx.log.error('[auth-basic-enhancement] no verifier is configured on the authenticator');
      ctx.throw(500, ctx.t(MSG_INTERNAL_UNAVAILABLE, { ns: NAMESPACE }));
    }
    return { channel, verifier };
  }

  /**
   * Verify one code against the action + receiver the caller resolved.
   *
   * The verification is driven directly instead of through `verificationManager.verify()`: that path looks the
   * action up in a global registry keyed by `auth:signIn` / `auth:signUp`, and `@nocobase/plugin-auth-sms`
   * already registers `auth:signIn` there with its own binding, so two auth plugins cannot both own the key.
   */
  protected async verifyCode(
    action: string,
    verifier: string,
    receiver: string,
    field: string,
    userId?: number,
  ): Promise<VerifiedCode> {
    const ctx = this.ctx;
    if (!receiver) {
      ctx.throw(
        403,
        ctx.t('Your account has no {{field}} bound yet. Please contact the administrator.', {
          ns: NAMESPACE,
          field: targetFieldLabel((key) => ctx.t(key, { ns: NAMESPACE }), field),
        }),
      );
    }

    const verificationPlugin = ctx.app.getPlugin('verification') as PluginVerificationServer | undefined;
    if (!verificationPlugin) {
      ctx.log.error('[auth-basic-enhancement] @nocobase/plugin-verification is not enabled');
      ctx.throw(500, ctx.t(MSG_INTERNAL_UNAVAILABLE, { ns: NAMESPACE }));
    }
    const { verificationManager } = verificationPlugin;
    const verifierRecord = await verificationManager.getVerifier(verifier);
    if (!verifierRecord) {
      ctx.log.warn(`[auth-basic-enhancement] verifier "${verifier}" does not exist`);
      ctx.throw(400, ctx.t(MSG_VERIFICATION_UNAVAILABLE, { ns: NAMESPACE }));
    }

    const Verification = verificationManager.getVerification(String(verifierRecord.get('verificationType')));
    const verification = new Verification({ ctx, verifier: verifierRecord, options: verifierRecord.options });
    const boundInfo = { uuid: receiver };
    await verification.validateBoundInfo(boundInfo);

    const values = (ctx.action.params.values || {}) as Record<string, unknown>;
    const [resource, actionName] = action.split(':');
    // Sign-up verifies before the user exists; the OTP implementation only needs the bound receiver.
    const verifyUserId = userId ?? 0;
    let verifyResult: unknown;
    try {
      verifyResult = await verification.verify({
        resource,
        action: actionName,
        userId: verifyUserId,
        boundInfo,
        verifyParams: { code: values.code },
      });
    } catch (error) {
      // A wrong / expired code is a security-relevant event: keep a trace without logging the code itself.
      ctx.log.warn(`[auth-basic-enhancement] verification failed for ${action} (${maskTarget(receiver)})`);
      throw error;
    }
    // Consumption is deferred: a failed sign-up (duplicate username, mismatched password …) must not burn the
    // code, so the visitor can fix the form and resubmit within its lifetime.
    return {
      consume: async () => {
        await verification.onActionComplete({ userId: verifyUserId, verifyResult });
      },
    };
  }

  /**
   * Reject a taken username / email / phone before the code is verified, so the visitor keeps a valid code and
   * gets a precise message instead of a database error after the code has been spent. The target itself is also
   * checked when the code is requested; a username only exists at submit time, hence the second check here.
   */
  protected async assertSignupAvailable(values: Record<string, unknown>) {
    await assertSignupFieldsAvailable(this.ctx, values);
  }

  async signUp() {
    const ctx = this.ctx;
    const values = (ctx.action.params.values || {}) as Record<string, unknown>;
    const config = this.verification;
    const active = config.signUp.enabled ? this.getActiveChannel() : null;
    let verified: VerifiedCode | null = null;
    if (active) {
      const target = values[active.channel.field];
      // Verify the code before the availability checks: probing usernames / targets must cost a valid code.
      // Nothing is consumed yet, so a taken username can still be fixed and resubmitted with the same code.
      verified = await this.verifyCode(
        SIGN_UP_ACTION,
        active.verifier,
        target == null ? '' : String(target),
        active.channel.field,
      );
      await this.assertSignupAvailable(values);
    }

    const user = await super.signUp();
    // The code is only spent once the account exists: every check above can still fail without a resend.
    if (verified) {
      await verified.consume();
    }

    if (active && user) {
      const field = active.channel.field;
      const target = values[field];
      // `signupForm` may not include the receiver field, in which case Basic created the user without it.
      if (target != null && target !== '' && !user.get(field)) {
        user.set(field, String(target));
        await user.save();
      }
    }
    return user;
  }

  /**
   * Best-effort lookup of the account before the password is verified.
   *
   * Mirrors `BasicAuth.validate()`: `account` is matched against username or email, while the legacy
   * `email` parameter pins the email column. Failing to resolve is not an error — the attempt is then
   * counted by the submitted string, and `validate()` still decides whether the sign-in succeeds.
   */
  protected async findUserByAccount(account: string, email: string) {
    const ctx = this.ctx;
    if (!account && !email) {
      return null;
    }
    try {
      return await this.userRepository.findOne({
        filter: email ? { email } : { $or: [{ username: account }, { email: account }] },
      });
    } catch (error) {
      ctx.log.warn(`[auth-basic-enhancement] cannot resolve the account before sign-in: ${error}`);
      return null;
    }
  }

  async signIn() {
    const ctx = this.ctx;
    const values = (ctx.action.params.values || {}) as Record<string, unknown>;
    const account = String(values.account ?? values.email ?? '').trim();
    // Resolved before the password check so the quota is counted per user (not per spelling of the
    // account) and a locked account is refused before a code is ever sent to it.
    const knownUser = await this.findUserByAccount(account, values.email ? String(values.email) : '');
    const subject: SignInSubject = { account, userId: knownUser ? Number(knownUser.get('id')) : null };

    // Password guessing is throttled before the (expensive) password check itself.
    await assertSignInAllowed(ctx, subject);
    let user: Model;
    try {
      user = await this.validate();
    } catch (err) {
      const failure = await recordSignInFailure(ctx, subject);
      if (failure.locked) {
        // The attempt that crossed the quota is answered as "locked", so the visitor stops retrying.
        throwSignInLocked(ctx, failure.unlockAt ?? null);
      }
      const error = err as ValidationError;
      ctx.throw(error.status || 401, error.message, { ...error });
    }
    if (!user) {
      // Same wording as a wrong password: telling the visitor that the account does not exist
      // would turn the sign-in form into an account enumeration oracle.
      ctx.throw(401, {
        message: ctx.t('Incorrect account or password.', { ns: NAMESPACE }),
        code: 'NOT_EXIST_USER',
      });
    }
    await clearSignInFailures(ctx, subject);

    const userId = Number(user.get('id'));
    const config = this.verification;
    if (config.signIn.enabled) {
      const { channel, verifier } = this.getActiveChannel();
      const target = user.get(channel.field);
      if (!target) {
        ctx.throw(
          403,
          ctx.t('Your account has no {{field}} bound yet. Please contact the administrator.', {
            ns: NAMESPACE,
            field: targetFieldLabel((key) => ctx.t(key, { ns: NAMESPACE }), channel.field),
          }),
        );
      }
      const receiver = String(target);

      if (!values.code) {
        const ticket = await this.plugin.issueSignInTicket(userId);
        // The HTTP layer serialises whatever this returns; the base signature only describes the
        // token branch, so the verification handshake is returned through it explicitly.
        return {
          verificationRequired: true,
          ticket,
          channel: {
            key: channel.key,
            title: channel.title,
            maskedTarget: maskTarget(receiver),
          },
        } as unknown as { user: Model; token: string };
      }

      const ticket = String(values.ticket || '');
      const ticketUserId = await this.plugin.getSignInTicketUserId(ticket);
      if (!ticketUserId || ticketUserId !== userId) {
        ctx.throw(401, ctx.t('This verification step has timed out. Please sign in again.', { ns: NAMESPACE }));
      }
      const verifiedCode = await this.verifyCode(SIGN_IN_ACTION, verifier, receiver, channel.field, userId);
      await verifiedCode.consume();
      await this.plugin.consumeSignInTicket(ticket);
    }

    const token = await this.signNewToken(userId);
    const maxAge = await this.getSessionCookieMaxAge();
    this.setAuthCookies(token, maxAge);
    await this.setSessionCookies(user, maxAge);
    return {
      user,
      token,
    };
  }
}
