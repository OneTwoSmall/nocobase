/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type {
  FetchedFlags,
  FetchedMessage,
  ImapMailClient,
  MailboxDescriptor,
  SearchCriteria,
  SyncProgress,
} from '../../types';
import type { HostDatabase } from '../tencent-exmail';
import { TencentExmail } from '../tencent-exmail';
import { sampleMessageSource } from './fixtures';

/**
 * The host deletes the messages a full resync writes when `messagesSync` returns nothing: it treats the snapshot as failed
 * and restores the relation snapshots, which drops every row created by the run. The counters are therefore part of the
 * contract, not optional reporting.
 */
function createClient(uids: number[]): ImapMailClient {
  const mailboxes: MailboxDescriptor[] = [{ path: 'INBOX' }];
  return {
    connect: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
    listMailboxes: vi.fn(async () => mailboxes),
    getMailboxState: vi.fn(async (path: string) => ({ path, uidValidity: '1', uidNext: uids.length + 1 })),
    searchUids: vi.fn(async (_path: string, criteria: SearchCriteria) =>
      criteria.fromUid ? uids.filter((uid) => uid >= criteria.fromUid) : uids,
    ),
    fetchMessages: vi.fn(async (_path: string, batch: number[]) =>
      batch.map((uid): FetchedMessage => ({ uid, flags: [], source: sampleMessageSource() })),
    ),
    fetchFlags: vi.fn(async (_path: string, batch: number[]) =>
      batch.map((uid): FetchedFlags => ({ uid, flags: ['\\Seen'] })),
    ),
    addFlags: vi.fn(async () => undefined),
    removeFlags: vi.fn(async () => undefined),
    moveMessages: vi.fn(async () => undefined),
    deleteMessages: vi.fn(async () => undefined),
    downloadMessage: vi.fn(async () => sampleMessageSource()),
  };
}

function createMail(uids: number[]) {
  // Only `saveConfig` reaches the database in this run: the sync stores its cursor on the account.
  const db = { getRepository: () => ({ update: vi.fn(async () => undefined) }) } as unknown as HostDatabase;

  return new TencentExmail({
    db,
    account: {
      id: 1,
      email: 'bob@corp.com',
      userId: 7,
      type: 'tencent-exmail',
      tokens: { password: 'secret' },
      config: {},
    } as never,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    createClient: () => createClient(uids),
  });
}

describe('TencentExmail.messagesSync', () => {
  it('resolves with the sync counters the host needs to keep a full resync', async () => {
    // The host typings declare `void`; newer host builds read the counters off the returned value at runtime.
    const result = (await createMail([]).messagesSync({ forceSync: true })) as unknown as SyncProgress;

    expect(result).toEqual({ processedCount: 0, successCount: 0, failedCount: 0, deletedCount: 0 });
  });
});
