/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type ClientVerificationOptions = {
  /** Whether the code is required on sign-up. Always false when no channel is selected. */
  signUp: boolean;
  /** Whether the code is required on sign-in. Always false when no channel is selected. */
  signIn: boolean;
  channel: 'none' | 'sms' | 'email';
  verifier: string;
};

type RawVerificationOptions = {
  signUp?: { enabled?: boolean };
  signIn?: { enabled?: boolean };
  channel?: string;
  verifier?: string;
};

/**
 * `/authenticators:publicList` already flattens `options.public` into `options`, so the client reads
 * `authenticator.options.verification`.
 */
export function getClientVerificationOptions(options?: Record<string, unknown> | null): ClientVerificationOptions {
  const raw = (options?.verification ?? {}) as RawVerificationOptions;
  const channel = raw.channel === 'sms' || raw.channel === 'email' ? raw.channel : 'none';
  const active = channel !== 'none';
  return {
    signUp: active && raw.signUp?.enabled === true,
    signIn: active && raw.signIn?.enabled === true,
    channel,
    verifier: typeof raw.verifier === 'string' ? raw.verifier : '',
  };
}

/** Field on `users` (and on the sign-up form) that holds the receiver of the active channel. */
export function getTargetField(channel: string): string {
  return channel === 'sms' ? 'phone' : 'email';
}

/** Translation key of the code field label for the active channel. */
export function getCodeLabelKey(channel: string): string {
  return channel === 'sms' ? 'SMS verification code' : 'Email verification code';
}
