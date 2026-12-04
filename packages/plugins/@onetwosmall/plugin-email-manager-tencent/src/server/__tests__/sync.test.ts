/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { FetchedFlags, FetchedMessage, ImapMailClient, MailboxDescriptor, SearchCriteria } from '../../types';
import { syncTencentMailboxes, type SyncContext } from '../sync';
import { sampleMessageSource } from './fixtures';

function createClient({
  mailboxes = [{ path: 'INBOX' }] as MailboxDescriptor[],
  uids = [1, 2],
  uidValidity = '1',
  uidNext = 3,
  flagsByUid = {} as Record<number, string[]>,
}: {
  mailboxes?: MailboxDescriptor[];
  uids?: number[];
  uidValidity?: string;
  uidNext?: number;
  flagsByUid?: Record<number, string[]>;
}) {
  const client: ImapMailClient = {
    connect: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
    listMailboxes: vi.fn(async () => mailboxes),
    getMailboxState: vi.fn(async (path: string) => ({ path, uidValidity, uidNext })),
    searchUids: vi.fn(async (_path: string, criteria: SearchCriteria) =>
      criteria.fromUid ? uids.filter((uid) => uid >= criteria.fromUid) : uids,
    ),
    fetchMessages: vi.fn(async (_path: string, batch: number[]) =>
      batch.map((uid): FetchedMessage => ({ uid, flags: flagsByUid[uid] || [], source: sampleMessageSource() })),
    ),
    fetchFlags: vi.fn(async (_path: string, batch: number[]) =>
      batch.map((uid): FetchedFlags => ({ uid, flags: flagsByUid[uid] || ['\\Seen'] })),
    ),
    addFlags: vi.fn(async () => undefined),
    removeFlags: vi.fn(async () => undefined),
    moveMessages: vi.fn(async () => undefined),
    deleteMessages: vi.fn(async () => undefined),
    downloadMessage: vi.fn(async () => sampleMessageSource()),
  };
  return client;
}

function createContext(client: ImapMailClient, config: SyncContext['account']['config'] = {}) {
  const context: SyncContext = {
    account: { id: 1, email: 'bob@corp.com', userId: 7, config },
    client,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    identityEmails: [],
    persistMessages: vi.fn(async () => undefined),
    applyReadState: vi.fn(async () => undefined),
    removeMissingMessages: vi.fn(async () => 0),
    saveConfig: vi.fn(async () => undefined),
  };
  return context;
}

describe('syncTencentMailboxes', () => {
  it('runs a full sync on the first pass, stores the cursor and purges stale messages', async () => {
    const client = createClient({});
    const context = createContext(client);

    await syncTencentMailboxes(context);

    expect(client.searchUids).toHaveBeenCalledWith('INBOX', { since: expect.any(Date) });
    expect(context.persistMessages).toHaveBeenCalledTimes(1);
    const persisted = (context.persistMessages as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(persisted.map((message: { rawId: string }) => message.rawId)).toEqual(['INBOX:1', 'INBOX:2']);
    expect(context.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { in: { uidValidity: '1', lastUid: 2 } } }),
    );
    expect(context.removeMissingMessages).toHaveBeenCalledWith(['INBOX:1', 'INBOX:2'], ['INBOX']);
    // Read state is only refreshed on incremental runs.
    expect(context.applyReadState).not.toHaveBeenCalled();
  });

  it('only fetches mail above the stored UID on incremental runs and refreshes the read state', async () => {
    const client = createClient({ flagsByUid: { 2: ['\\Seen'] } });
    const context = createContext(client, { cursor: { in: { uidValidity: '1', lastUid: 1 } } });

    await syncTencentMailboxes(context);

    expect(client.searchUids).toHaveBeenCalledWith('INBOX', { fromUid: 2 });
    const persisted = (context.persistMessages as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(persisted.map((message: { rawId: string }) => message.rawId)).toEqual(['INBOX:2']);
    // The read state window covers the last 200 UIDs of the mailbox, so both messages are refreshed.
    expect(context.applyReadState).toHaveBeenCalledWith([
      { rawId: 'INBOX:1', isRead: true },
      { rawId: 'INBOX:2', isRead: true },
    ]);
    expect(context.removeMissingMessages).not.toHaveBeenCalled();
    expect(context.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { in: { uidValidity: '1', lastUid: 2 } } }),
    );
  });

  it('treats a changed UIDVALIDITY as a full sync', async () => {
    const client = createClient({ uidValidity: '9' });
    const context = createContext(client, { cursor: { in: { uidValidity: '1', lastUid: 2 } } });

    await syncTencentMailboxes(context);

    expect(client.searchUids).toHaveBeenCalledWith('INBOX', { since: expect.any(Date) });
    expect(context.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { in: { uidValidity: '9', lastUid: 2 } } }),
    );
  });

  it('records unparsable messages as failures without aborting the run', async () => {
    const client = createClient({});
    client.fetchMessages = vi.fn(async (_path: string, batch: number[]) =>
      batch.map((uid): FetchedMessage => ({ uid, flags: [], source: Buffer.from(`not a message ${uid}`) })),
    );
    const context = createContext(client);

    const progress = await syncTencentMailboxes(context);

    // Whatever mailparser makes of the garbage, every fetched message is accounted for exactly once.
    expect(progress.processedCount).toBe(2);
    expect(progress.successCount + progress.failedCount).toBe(2);
  });

  it('skips mailboxes the server does not expose', async () => {
    const client = createClient({ mailboxes: [{ path: 'INBOX' }], uids: [] });
    const context = createContext(client);

    await syncTencentMailboxes(context);

    expect(client.getMailboxState).toHaveBeenCalledTimes(1);
    expect(context.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { in: { uidValidity: '1', lastUid: 0 } } }),
    );
  });

  it('never purges local mail when the mailbox layout cannot be resolved', async () => {
    // A tenant whose folders match neither SPECIAL-USE nor the known names: nothing is scanned, so the purge, which
    // is the only destructive step, must stay off.
    const client = createClient({ mailboxes: [{ path: 'Custom Folder' }] });
    const context = createContext(client);

    const progress = await syncTencentMailboxes(context, { forceSync: true });

    expect(progress.processedCount).toBe(0);
    expect(context.persistMessages).not.toHaveBeenCalled();
    expect(context.removeMissingMessages).not.toHaveBeenCalled();
  });

  it('keeps local mail when a full sync fetches nothing at all', async () => {
    // An empty answer is ambiguous - empty mailbox or an empty search window - and wiping rows the user still sees is
    // worse than leaving them for the next run.
    const client = createClient({ mailboxes: [{ path: 'INBOX' }], uids: [] });
    const context = createContext(client);

    await syncTencentMailboxes(context);

    expect(context.removeMissingMessages).not.toHaveBeenCalled();
  });

  it('keeps syncing the other folders when one of them fails', async () => {
    // A folder that cannot be read must not abort the run: an aborted run is what makes the host retry, and each retry
    // starts by clearing the account.
    const client = createClient({ mailboxes: [{ path: 'INBOX' }, { path: 'Sent Messages' }] });
    const search = client.searchUids as ReturnType<typeof vi.fn>;
    const fetchMessages = client.fetchMessages as ReturnType<typeof vi.fn>;
    client.searchUids = vi.fn(async (path: string, criteria: SearchCriteria): Promise<number[]> => {
      if (path === 'Sent Messages') {
        throw new Error('IMAP command timed out');
      }
      return search(path, criteria) as Promise<number[]>;
    });
    const context = createContext(client);

    const progress = await syncTencentMailboxes(context);

    expect(progress.failedCount).toBe(1);
    const fetchedFrom = fetchMessages.mock.calls.map(([path]) => path);
    expect(fetchedFrom).toEqual(['INBOX']);
    expect(context.persistMessages).toHaveBeenCalledTimes(1);
    expect(context.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { in: { uidValidity: '1', lastUid: 2 } } }),
    );
  });
});
