/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context } from '@nocobase/actions';
import { Registry } from '@nocobase/utils';

export type SendCodeOptions = {
  /** Verification action the code is bound to: `auth:signUp` / `auth:signIn`. */
  action: string;
  /** Verifier name — a row in the `verifiers` collection. */
  verifier: string;
  /** Receiver (phone number or email address) the code is delivered to. */
  receiver: string;
};

export type SendCodeResult = {
  expiresAt?: Date | string;
};

/**
 * A verification channel is the glue between an authenticator setting (`sms` / `email`), the field
 * it reads the receiver from (`phone` / `email`) and the plugin that actually delivers the code.
 *
 * Only `sms` ships with the plugin. Other plugins (e.g. an email verification code plugin) can plug
 * in their own delivery implementation without this plugin knowing anything about their verifier
 * type or notification stack.
 */
export type VerificationChannel = {
  key: string;
  title: string;
  /** Field on `users` (and on the sign-up form) holding the receiver. */
  field: string;
  /**
   * Optional guard: when set, the verifier selected in the authenticator settings must be of this
   * verification type, otherwise the configuration is rejected.
   */
  verificationType?: string;
  send(ctx: Context, options: SendCodeOptions): Promise<SendCodeResult>;
  /** Optional receiver format check. Return `true` or an error message. */
  validate?(receiver: string): boolean | string;
};

export class VerificationChannelManager {
  readonly channels = new Registry<VerificationChannel>();

  register(channel: VerificationChannel) {
    this.channels.register(channel.key, channel);
  }

  get(key: string): VerificationChannel | undefined {
    return this.channels.get(key);
  }

  has(key: string): boolean {
    return Boolean(this.channels.get(key));
  }

  getKeys(): string[] {
    return Array.from(this.channels.getEntities()).map(([key]) => key);
  }
}
