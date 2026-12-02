/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { PROVIDER_TYPE_TENCENT_EXMAIL } from '../../constants';
import type { ProviderServers } from '../../types';
import { BindAccountError, bindTencentAccount, toPublicAccount, type AccountRepository } from '../actions/accounts';

const servers: ProviderServers = {
  imap: { host: 'imap.exmail.qq.com', port: 993, secure: true },
  smtp: { host: 'smtp.exmail.qq.com', port: 465, secure: true },
};

function createRepository(existing: Record<string, unknown> | null = null) {
  const repository: AccountRepository = {
    find: vi.fn(async () => []),
    findOne: vi.fn(async () => existing),
    create: vi.fn(async ({ values }: { values: Record<string, unknown> }) => ({ id: 10, ...values })),
    update: vi.fn(async ({ values }: { values: Record<string, unknown> }) => ({ id: 10, ...values })),
  };
  return repository;
}

describe('bindTencentAccount', () => {
  it('verifies the credentials and creates the account', async () => {
    const repository = createRepository();
    const verify = vi.fn(async () => undefined);

    const account = await bindTencentAccount({
      repository,
      userId: 3,
      email: 'bob@corp.com',
      password: 'secret',
      servers,
      displayName: 'Bob',
      verify,
    });

    expect(verify).toHaveBeenCalledWith({ servers, email: 'bob@corp.com', password: 'secret' });
    expect(account).toMatchObject({
      id: 10,
      type: PROVIDER_TYPE_TENCENT_EXMAIL,
      email: 'bob@corp.com',
      userId: 3,
      tokens: { password: 'secret' },
      config: { servers, displayName: 'Bob' },
    });
    expect(repository.create).toHaveBeenCalledTimes(1);
  });

  it('re-binds an existing account of this provider instead of creating a duplicate', async () => {
    const repository = createRepository({ id: 5, type: PROVIDER_TYPE_TENCENT_EXMAIL, email: 'bob@corp.com' });

    const account = await bindTencentAccount({
      repository,
      userId: 3,
      email: 'bob@corp.com',
      password: 'new-secret',
      servers,
      verify: vi.fn(async () => undefined),
    });

    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith({
      filterByTk: 5,
      values: expect.objectContaining({ tokens: { password: 'new-secret' } }),
    });
    expect(account).toMatchObject({ id: 10, tokens: { password: 'new-secret' } });
  });

  it('keeps the sync cursor of the existing account when re-binding', async () => {
    const cursor = { in: { uidValidity: '11', lastUid: 42 } };
    const repository = createRepository({
      id: 7,
      type: PROVIDER_TYPE_TENCENT_EXMAIL,
      email: 'bob@corp.com',
      config: { cursor },
    });

    await bindTencentAccount({
      repository,
      userId: 3,
      email: 'bob@corp.com',
      password: 'rotated-secret',
      servers,
      verify: vi.fn(async () => undefined),
    });

    // Dropping the cursor would turn the next run into a full sync, which purges everything older than startDate.
    expect(repository.update).toHaveBeenCalledWith({
      filterByTk: 7,
      values: expect.objectContaining({ config: expect.objectContaining({ cursor, servers }) }),
    });
  });

  it('refuses to take over a mailbox bound with another provider', async () => {
    const repository = createRepository({ id: 6, type: 'google', email: 'bob@corp.com' });
    const verify = vi.fn(async () => undefined);

    await expect(
      bindTencentAccount({ repository, userId: 3, email: 'bob@corp.com', password: 'secret', servers, verify }),
    ).rejects.toBeInstanceOf(BindAccountError);
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not persist anything when the credentials are rejected', async () => {
    const repository = createRepository();
    const error = Object.assign(new Error('LOGIN failed'), { authenticationFailed: true });

    await expect(
      bindTencentAccount({
        repository,
        userId: 3,
        email: 'bob@corp.com',
        password: 'wrong',
        servers,
        verify: vi.fn(async () => {
          throw error;
        }),
      }),
    ).rejects.toThrow('LOGIN failed');
    expect(repository.create).not.toHaveBeenCalled();
  });
});

describe('toPublicAccount', () => {
  it('never exposes the stored credential', () => {
    expect(toPublicAccount({ id: 1, email: 'bob@corp.com', tokens: { password: 'secret' } })).toEqual({
      id: 1,
      email: 'bob@corp.com',
    });
    expect(toPublicAccount({ dataValues: { id: 2, email: 'bob@corp.com', tokens: { password: 'secret' } } })).toEqual({
      id: 2,
      email: 'bob@corp.com',
    });
  });
});
