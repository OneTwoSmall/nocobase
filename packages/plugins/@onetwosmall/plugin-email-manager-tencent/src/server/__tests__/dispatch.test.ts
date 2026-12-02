/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { installTencentExmailProvider, type MailFactoryLike, type ResolvedMailAccount } from '../dispatch';
import { PROVIDER_TYPE_TENCENT_EXMAIL } from '../../constants';

function createMailFactory(accounts: Record<string, ResolvedMailAccount>) {
  const create = vi.fn(async () => ({ provider: 'host' }));
  const factory = {
    findAccount: vi.fn(async ({ email }: { email?: string }) => (email ? accounts[email] || null : null)),
    create,
  };
  return factory as unknown as MailFactoryLike & { create: typeof create };
}

describe('installTencentExmailProvider', () => {
  it('creates the Tencent Exmail provider for accounts of that provider type', async () => {
    const factory = createMailFactory({ 'user@example.com': { type: PROVIDER_TYPE_TENCENT_EXMAIL, id: 1 } });
    const created = vi.fn(async ({ account }: { account: ResolvedMailAccount }) => ({ provider: 'tencent', account }));

    expect(
      installTencentExmailProvider({
        mailFactory: factory,
        providerType: PROVIDER_TYPE_TENCENT_EXMAIL,
        createMail: created,
      }),
    ).toBe(true);

    const mail = (await factory.create({ email: 'user@example.com' })) as {
      provider: string;
      account: ResolvedMailAccount;
    };
    expect(mail.provider).toBe('tencent');
    expect(mail.account.id).toBe(1);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('delegates to the host factory for other providers', async () => {
    const factory = createMailFactory({ 'user@example.com': { type: 'google', id: 2 } });
    const created = vi.fn();

    installTencentExmailProvider({
      mailFactory: factory,
      providerType: PROVIDER_TYPE_TENCENT_EXMAIL,
      createMail: created,
    });

    await expect(factory.create({ email: 'user@example.com' })).resolves.toEqual({ provider: 'host' });
    expect(created).not.toHaveBeenCalled();
  });

  it('delegates to the host factory when the account does not exist', async () => {
    const factory = createMailFactory({});
    installTencentExmailProvider({
      mailFactory: factory,
      providerType: PROVIDER_TYPE_TENCENT_EXMAIL,
      createMail: vi.fn(),
    });

    await expect(factory.create({ email: 'missing@example.com' })).resolves.toEqual({ provider: 'host' });
  });

  it('stays idempotent across plugin reloads', () => {
    const factory = createMailFactory({});
    expect(
      installTencentExmailProvider({
        mailFactory: factory,
        providerType: PROVIDER_TYPE_TENCENT_EXMAIL,
        createMail: vi.fn(),
      }),
    ).toBe(true);
    expect(
      installTencentExmailProvider({
        mailFactory: factory,
        providerType: PROVIDER_TYPE_TENCENT_EXMAIL,
        createMail: vi.fn(),
      }),
    ).toBe(false);
  });
});
