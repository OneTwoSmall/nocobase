/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { getClientVerificationOptions } from '../../client-v2/verification';
import { getVerificationOptions, maskTarget } from '../verification-options';

const wrap = (verification: Record<string, unknown>) => ({ public: { verification } });

describe('verification options', () => {
  it('reads a single active channel and keeps the scenes in sync', () => {
    const options = getVerificationOptions(
      wrap({ signUp: { enabled: true }, signIn: { enabled: false }, channel: 'sms', verifier: 'signup-sms' }),
    );
    expect(options).toEqual({
      signUp: { enabled: true },
      signIn: { enabled: false },
      channel: 'sms',
      verifier: 'signup-sms',
    });
  });

  it('falls back to `none` and disables both scenes when the channel is unset or unknown', () => {
    expect(getVerificationOptions(wrap({ signUp: { enabled: true }, signIn: { enabled: true } }))).toMatchObject({
      channel: 'none',
      signUp: { enabled: false },
      signIn: { enabled: false },
    });
    expect(getVerificationOptions(wrap({ channel: 'wechat', signUp: { enabled: true } }))).toMatchObject({
      channel: 'none',
      signUp: { enabled: false },
    });
    expect(getVerificationOptions(undefined)).toMatchObject({ channel: 'none', verifier: '' });
  });

  it('greys the scenes out when the channel is `none`, even if the switches are still stored', () => {
    expect(
      getVerificationOptions(wrap({ channel: 'none', signUp: { enabled: true }, signIn: { enabled: true } })),
    ).toMatchObject({
      channel: 'none',
      signUp: { enabled: false },
      signIn: { enabled: false },
    });
  });

  it('keeps the client copy in sync with the server copy', () => {
    const raw = { signUp: { enabled: true }, signIn: { enabled: true }, channel: 'email', verifier: 'mail' };
    const server = getVerificationOptions(wrap(raw));
    // `publicList` flattens `options.public` into `options`, so the client reads `options.verification`.
    const client = getClientVerificationOptions({ verification: raw });
    expect(client).toEqual({
      signUp: server.signUp.enabled,
      signIn: server.signIn.enabled,
      channel: server.channel,
      verifier: server.verifier,
    });
  });

  it('masks phone numbers and email addresses', () => {
    expect(maskTarget('13800138000')).toBe('*******8000');
    expect(maskTarget('abc@example.com')).toBe('a***@example.com');
    expect(maskTarget('')).toBe('');
  });
});
