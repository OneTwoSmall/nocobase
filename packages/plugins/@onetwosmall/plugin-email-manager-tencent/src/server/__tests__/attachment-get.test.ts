/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { ImapMailClient } from '../../types';
import type { TencentExmail } from '../tencent-exmail';
import { sampleMessageSource } from './fixtures';

type AttachmentTarget = Parameters<TencentExmail['messageAttachmentGet']>[0]['message'];

// The parse cache is process wide, so every test has to start from a cold one.
beforeEach(async () => {
  const { messageParseCache } = await import('../tencent-exmail');
  messageParseCache.clear();
});

/**
 * A message pointing at INBOX #12, whose source carries a single attachment (`logo.png`).
 * `attachments[i].attachmentId` is what the host sends back when a user clicks the file.
 */
const message = {
  id: 1,
  email: 'bob@corp.com',
  userId: 7,
  attachments: [
    { filename: 'logo.png', mimeType: 'image/png', attachmentId: 'INBOX:12:0' },
    { filename: 'logo.png', mimeType: 'image/png', attachmentId: 'INBOX:12:5' },
    { filename: 'missing.pdf', mimeType: 'application/pdf', attachmentId: 'INBOX:12:9' },
  ],
  raw: { mailbox: 'INBOX', uid: 12 },
} as unknown as AttachmentTarget;

async function loadAdapter() {
  const client: ImapMailClient = {
    connect: vi.fn(async () => undefined),
    logout: vi.fn(async () => undefined),
    listMailboxes: vi.fn(async () => []),
    getMailboxState: vi.fn(async () => ({ path: 'INBOX', uidValidity: '1', uidNext: 1 })),
    searchUids: vi.fn(async () => []),
    fetchMessages: vi.fn(async () => []),
    fetchFlags: vi.fn(async () => []),
    addFlags: vi.fn(async () => undefined),
    removeFlags: vi.fn(async () => undefined),
    moveMessages: vi.fn(async () => undefined),
    deleteMessages: vi.fn(async () => undefined),
    downloadMessage: vi.fn(async () => sampleMessageSource()),
  };
  const { TencentExmail: Adapter } = await import('../tencent-exmail');
  const adapter = new Adapter({
    db: { getRepository: () => ({ find: async () => [] }) } as never,
    account: { id: 1, userId: 7, email: 'bob@corp.com', tokens: { password: 'secret' }, config: {} } as never,
    logger: { info() {}, warn() {}, error() {}, debug() {} } as never,
    createClient: () => client,
    sendMail: async () => ({ messageId: '<mock@corp.com>' }),
  });
  return { adapter, client };
}

describe('messageAttachmentGet', () => {
  it('returns the attachment the id points at', async () => {
    const { adapter } = await loadAdapter();

    const content = await adapter.messageAttachmentGet({ message, attachmentId: 'INBOX:12:0' });

    expect(content.subarray(1, 4).toString()).toBe('PNG');
  });

  it('downloads the message once for several attachments of the same mail', async () => {
    const { adapter, client } = await loadAdapter();

    await adapter.messageAttachmentGet({ message, attachmentId: 'INBOX:12:0' });
    await adapter.messageAttachmentGet({ message, attachmentId: 'INBOX:12:5' });

    expect(client.downloadMessage).toHaveBeenCalledTimes(1);
  });

  it('downloads again when the mailbox uidvalidity changed', async () => {
    const { adapter, client } = await loadAdapter();
    const other = { ...message, raw: { mailbox: 'INBOX', uid: 12, uidValidity: '9' } } as unknown as AttachmentTarget;

    await adapter.messageAttachmentGet({ message, attachmentId: 'INBOX:12:0' });
    await adapter.messageAttachmentGet({ message: other, attachmentId: 'INBOX:12:0' });

    expect(client.downloadMessage).toHaveBeenCalledTimes(2);
  });

  it('resolves an out-of-range index through the recorded filename', async () => {
    const { adapter } = await loadAdapter();

    const content = await adapter.messageAttachmentGet({ message, attachmentId: 'INBOX:12:5' });

    expect(content.subarray(1, 4).toString()).toBe('PNG');
  });

  it('fails loudly when neither the index nor the filename matches', async () => {
    const { adapter } = await loadAdapter();

    await expect(adapter.messageAttachmentGet({ message, attachmentId: 'INBOX:12:9' })).rejects.toThrow(
      /attachment not found/,
    );
  });
});
