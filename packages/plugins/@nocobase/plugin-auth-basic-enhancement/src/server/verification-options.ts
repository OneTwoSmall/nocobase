/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CHANNEL_EMAIL, CHANNEL_NONE, CHANNEL_SMS } from '../constants';

export type VerificationOptions = {
  signUp: { enabled: boolean };
  signIn: { enabled: boolean };
  /** `none` | `sms` | `email` — a single channel is active at a time. */
  channel: string;
  /** Verifier name used by the active channel. */
  verifier: string;
};

type RawVerificationOptions = {
  signUp?: { enabled?: boolean };
  signIn?: { enabled?: boolean };
  channel?: string;
  verifier?: string;
};

/**
 * Read `options.public.verification` off an authenticator record.
 *
 * A single channel is active at a time, so the scene switches are only meaningful while a channel
 * is selected — `none` forces both scenes off regardless of the stored switches.
 */
export function getVerificationOptions(options?: Record<string, unknown> | null): VerificationOptions {
  const publicOptions = (options?.public ?? {}) as Record<string, unknown>;
  const raw = (publicOptions.verification ?? {}) as RawVerificationOptions;
  const channel = raw.channel === CHANNEL_SMS || raw.channel === CHANNEL_EMAIL ? raw.channel : CHANNEL_NONE;
  const active = channel !== CHANNEL_NONE;
  return {
    signUp: { enabled: active && raw.signUp?.enabled === true },
    signIn: { enabled: active && raw.signIn?.enabled === true },
    channel,
    verifier: typeof raw.verifier === 'string' ? raw.verifier : '',
  };
}

/** Mask a phone number or email address for display on the unauthenticated sign-in form. */
export function maskTarget(target: string): string {
  const value = String(target || '');
  if (!value) {
    return '';
  }
  if (value.includes('@')) {
    const [name, domain] = value.split('@');
    const head = name.slice(0, 1);
    return `${head}***@${domain}`;
  }
  if (value.length <= 4) {
    return '*'.repeat(value.length);
  }
  return `${'*'.repeat(value.length - 4)}${value.slice(-4)}`;
}
