/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import {
  buildOutgoingCopy,
  mapMailboxMessage,
  parseAttachmentId,
  parseSentCopyMailId,
  resolveIdentityEmail,
} from '../message-mapping';
import { sampleMessageSource } from './fixtures';

const baseParams = {
  accountEmail: 'bob@corp.com',
  userId: 7,
  identityEmails: [],
  role: 'in' as const,
  mailbox: 'INBOX',
  uid: 12,
  uidValidity: '1000',
};

describe('mapMailboxMessage', () => {
  it('maps headers, bodies and attachments of an incoming message', async () => {
    const message = await mapMailboxMessage({ ...baseParams, flags: ['\\Flagged'], source: sampleMessageSource() });

    expect(message.email).toBe('bob@corp.com');
    expect(message.mailId).toBe('<abc123@example.com>');
    expect(message.rawId).toBe('INBOX:12');
    expect(message.boxType).toBe('in');
    expect(message.isRead).toBe(false);
    expect(message.isDraft).toBe(false);
    expect(message.subject).toBe('你好');
    expect(message.from).toBe('alice@example.com');
    expect(message.fromUser).toEqual({ name: 'Alice', address: 'alice@example.com' });
    expect(message.to).toBe('bob@corp.com');
    expect(message.cc).toBe('carol@example.com');
    expect(message.replyTo).toBe('<parent@example.com>');
    expect(message.bodyText).toContain('Hello text');
    expect(message.bodyHtml).toContain('<b>html</b>');
    expect(message.date.toISOString()).toBe('2025-06-03T00:30:00.000Z');
    expect(message.attachments).toEqual([
      { filename: 'logo.png', mimeType: 'image/png', attachmentId: 'INBOX:12:0', contentId: 'logo@example.com' },
    ]);
    // The host writes `mailMessages.rawId` from `raw.id`, so the id has to travel with the message.
    expect(message.raw).toMatchObject({
      id: 'INBOX:12',
      mailbox: 'INBOX',
      uid: 12,
      uidValidity: '1000',
      messageId: '<abc123@example.com>',
    });
    expect(message.userId).toBe(7);
    // The account address is a recipient, so the message belongs to the account identity.
    expect(message.identityEmail).toBe('bob@corp.com');
  });

  it('marks seen messages of the inbox as read and outgoing messages as the account identity', async () => {
    const incoming = await mapMailboxMessage({ ...baseParams, flags: ['\\Seen'], source: sampleMessageSource() });
    expect(incoming.isRead).toBe(true);

    const outgoing = await mapMailboxMessage({
      ...baseParams,
      mailbox: 'Sent Messages',
      role: 'out',
      flags: [],
      source: sampleMessageSource(),
    });
    expect(outgoing.boxType).toBe('out');
    expect(outgoing.isRead).toBe(true);
    expect(outgoing.isDraft).toBe(false);
    expect(outgoing.identityEmail).toBe('bob@corp.com');
  });

  it('uses the mailbox location as mail id when the message has no Message-ID', async () => {
    const source = Buffer.from('From: alice@example.com\r\nTo: bob@corp.com\r\nSubject: no id\r\n\r\nbody\r\n');
    const message = await mapMailboxMessage({ ...baseParams, uid: 42, flags: [], source });
    expect(message.mailId).toBe('INBOX:42');
    expect(message.replyTo).toBeUndefined();
  });

  it('keeps only the first id of a multi-value In-Reply-To header', async () => {
    const source = Buffer.from(
      [
        'From: alice@example.com',
        'To: bob@corp.com',
        'Subject: reply',
        'Message-ID: <reply@example.com>',
        'In-Reply-To: <first@example.com> <second@example.com>',
        '',
        'body',
        '',
      ].join('\r\n'),
    );

    const message = await mapMailboxMessage({ ...baseParams, flags: [], source });

    expect(message.replyTo).toBe('<first@example.com>');
  });
});

describe('resolveIdentityEmail', () => {
  const users = [{ name: '', address: 'bob@corp.com' }];

  it('prefers the From address of outgoing messages when it is one of the identities', () => {
    expect(
      resolveIdentityEmail({
        accountEmail: 'bob@corp.com',
        identityEmails: ['sales@corp.com'],
        role: 'out',
        from: 'sales@corp.com',
        toUsers: users,
        ccUsers: [],
        bccUsers: [],
      }),
    ).toBe('sales@corp.com');
  });

  it('falls back to the account address for incoming messages without a matching recipient', () => {
    expect(
      resolveIdentityEmail({
        accountEmail: 'bob@corp.com',
        identityEmails: [],
        role: 'in',
        from: 'alice@example.com',
        toUsers: [{ name: '', address: 'other@example.com' }],
        ccUsers: [],
        bccUsers: [],
      }),
    ).toBe('bob@corp.com');
  });
});

describe('parseAttachmentId', () => {
  it('round-trips mailbox, uid and index', () => {
    expect(parseAttachmentId('INBOX:12:3')).toEqual({ mailbox: 'INBOX', uid: 12, index: 3 });
    expect(parseAttachmentId('已发送:7:0')).toEqual({ mailbox: '已发送', uid: 7, index: 0 });
    expect(parseAttachmentId('broken')).toBeNull();
  });
});

describe('parseSentCopyMailId', () => {
  it('reads the Message-ID we generated out of the id Exmail stamped on the copy', () => {
    expect(parseSentCopyMailId('<A254F126CDEA62B1+907f09b2-cdc6-0514-6023-0fc9b49cea52@feilihua.com>')).toBe(
      '<907f09b2-cdc6-0514-6023-0fc9b49cea52@feilihua.com>',
    );
    // Incoming mail keeps its own id, and an ordinary id has nothing to unfold.
    expect(parseSentCopyMailId('<tencent_0E44F1323B1D020D1F2134FF@qq.com>')).toBeUndefined();
    expect(parseSentCopyMailId('<plain@corp.com>')).toBeUndefined();
    expect(parseSentCopyMailId(undefined)).toBeUndefined();
  });
});

describe('buildOutgoingCopy', () => {
  const params = {
    accountEmail: 'Bob@Corp.com',
    userId: 7,
    identityEmails: ['bob@corp.com'],
    fromEmail: 'bob@corp.com',
    fromName: 'Bob',
    mailId: '<generated@corp.com>',
    subject: 'hello',
    to: ['alice@example.com', 'carol@example.com'],
    cc: 'dave@example.com',
    replyTo: '<parent@example.com>',
    bodyHtml: '<p>hi</p>',
  };

  it('builds the sent row the host can store before the copy exists', () => {
    const values = buildOutgoingCopy(params);

    expect(values).toMatchObject({
      email: 'bob@corp.com',
      mailId: '<generated@corp.com>',
      boxType: 'out',
      isRead: true,
      isDraft: false,
      from: 'bob@corp.com',
      identityEmail: 'bob@corp.com',
      to: 'alice@example.com,carol@example.com',
      cc: 'dave@example.com',
      subject: 'hello',
      replyTo: '<parent@example.com>',
      bodyHtml: '<p>hi</p>',
    });
    expect(values.rawId).toBe('');
    expect(values.toUsers).toHaveLength(2);
  });

  it('leaves replyTo out when the message is not a reply', () => {
    const values = buildOutgoingCopy({ ...params, replyTo: undefined });

    expect(values.replyTo).toBeUndefined();
  });
});
