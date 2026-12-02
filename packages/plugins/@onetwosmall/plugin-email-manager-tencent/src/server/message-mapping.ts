/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { simpleParser } from 'mailparser';
import type { AddressObject, EmailAddress } from 'mailparser';
import type { MailboxRole, MappedAttachment, MappedMailMessage, MappedUser } from '../types';

const TEXT_MAILBOX_ROLES: MailboxRole[] = ['out', 'draft'];

export function normalizeContentId(contentId?: string) {
  return `${contentId || ''}`.trim().replace(/^cid:/i, '').replace(/[<>]/g, '').toLowerCase();
}

export function normalizeEmail(email?: string) {
  return `${email || ''}`.trim().toLowerCase();
}

/** First `<id@host>` of a message id header; `undefined` when the header is absent or malformed. */
export function toFirstMessageId(value?: string) {
  const matched = `${value || ''}`.match(/<[^>]+>/);
  return matched ? matched[0] : undefined;
}

/** `mailMessages.rawId` of this provider: unique per mailbox, stable as long as UIDVALIDITY holds. */
export function toRawId(mailbox: string, uid: number) {
  return `${mailbox}:${uid}`;
}
function toAddressObjects(value?: AddressObject | AddressObject[]): EmailAddress[] {
  if (!value) {
    return [];
  }
  const objects = Array.isArray(value) ? value : [value];
  return objects.flatMap((item) => item.value || []);
}

function toUserList(addresses: EmailAddress[]): MappedUser[] {
  return addresses
    .map((item) => {
      const address = normalizeEmail(item.address);
      const name = `${item.name || ''}`.trim();
      return { name: name && name !== address ? name : '', address };
    })
    .filter((item) => item.address);
}

function toAddressString(users: MappedUser[]) {
  return users.map((user) => user.address).join(',');
}

/**
 * The sending identity a message belongs to. Outgoing and draft messages carry it in `From`; incoming messages are
 * matched against the account and its aliases through the recipient headers.
 */
export function resolveIdentityEmail({
  accountEmail,
  identityEmails,
  role,
  from,
  toUsers,
  ccUsers,
  bccUsers,
}: {
  accountEmail: string;
  identityEmails: string[];
  role: MailboxRole;
  from?: string;
  toUsers: MappedUser[];
  ccUsers: MappedUser[];
  bccUsers: MappedUser[];
}) {
  const identities = new Set([normalizeEmail(accountEmail), ...identityEmails.map(normalizeEmail)].filter(Boolean));
  const normalizedFrom = normalizeEmail(from);

  if (TEXT_MAILBOX_ROLES.includes(role)) {
    return identities.has(normalizedFrom) ? normalizedFrom : normalizeEmail(accountEmail);
  }

  const recipients = [...toUsers, ...ccUsers, ...bccUsers].map((user) => user.address);
  return recipients.find((address) => identities.has(address)) || normalizeEmail(accountEmail);
}

function toAttachments(
  mailbox: string,
  uid: number,
  attachments: Array<{ filename?: string; contentType?: string; cid?: string }>,
) {
  return attachments.map((attachment, index): MappedAttachment => {
    const contentId = normalizeContentId(attachment.cid);
    return {
      filename: attachment.filename || `attachment-${index + 1}`,
      mimeType: attachment.contentType || 'application/octet-stream',
      // `<uid>:<index>` is enough to locate the part again: the message source is re-fetched by uid.
      attachmentId: `${mailbox}:${uid}:${index}`,
      ...(contentId ? { contentId } : {}),
    };
  });
}

export interface MapMessageParams {
  accountEmail: string;
  userId: number;
  identityEmails: string[];
  role: MailboxRole;
  mailbox: string;
  uid: number;
  uidValidity: string;
  flags: string[];
  source: Buffer;
}

/**
 * Turns one raw IMAP message into the record `mailMessages` expects. `mailId` prefers the RFC 5322 `Message-ID`
 * because thread linking and replies are matched on it; the IMAP location stays in `raw` and `rawId`.
 */
export async function mapMailboxMessage({
  accountEmail,
  userId,
  identityEmails,
  role,
  mailbox,
  uid,
  uidValidity,
  flags,
  source,
}: MapMessageParams): Promise<MappedMailMessage> {
  const parsed = await simpleParser(source);
  const from = toAddressObjects(parsed.from);
  const toUsers = toUserList(toAddressObjects(parsed.to));
  const ccUsers = toUserList(toAddressObjects(parsed.cc));
  const bccUsers = toUserList(toAddressObjects(parsed.bcc));
  const fromUser = from[0] ? toUserList([from[0]])[0] : undefined;
  const date = parsed.date instanceof Date && !Number.isNaN(parsed.date.getTime()) ? parsed.date : new Date();
  const messageId = parsed.messageId || undefined;
  // `In-Reply-To` can list several ids; the host threads on a single `mailId`, and so does the reply header we send.
  const replyTo = toFirstMessageId(parsed.inReplyTo);
  const seen = flags.includes('\\Seen');
  const fromAddress = fromUser?.address || '';

  return {
    email: normalizeEmail(accountEmail),
    mailId: messageId || toRawId(mailbox, uid),
    rawId: toRawId(mailbox, uid),
    boxType: role,
    isRead: role === 'out' || role === 'draft' ? true : seen,
    isDraft: role === 'draft',
    from: fromAddress,
    identityEmail: resolveIdentityEmail({
      accountEmail,
      identityEmails,
      role,
      from: fromAddress,
      toUsers,
      ccUsers,
      bccUsers,
    }),
    fromUser: fromUser || { name: '', address: fromAddress },
    to: toAddressString(toUsers),
    toUsers,
    cc: toAddressString(ccUsers),
    ccUsers,
    bcc: toAddressString(bccUsers),
    bccUsers,
    subject: parsed.subject || '',
    ...(replyTo ? { replyTo } : {}),
    date,
    relatedMessageLatestDate: date,
    bodyText: parsed.text || '',
    bodyHtml: typeof parsed.html === 'string' ? parsed.html : '',
    attachments: toAttachments(
      mailbox,
      uid,
      parsed.attachments.map((attachment) => ({
        filename: attachment.filename,
        contentType: attachment.contentType,
        cid: attachment.cid,
      })),
    ),
    // The host persists `mailMessages.rawId` from `raw.id` (`createOrUpdateMailMessage`), and the sync cursor,
    // read-state updates and the stale-message purge all key off `rawId`.
    raw: {
      id: toRawId(mailbox, uid),
      mailbox,
      uid,
      uidValidity,
      ...(messageId ? { messageId } : {}),
      flags,
    },
    userId,
  };
}

/** Splits `<mailbox>:<uid>:<index>` attachment ids used by `toAttachments`. */
export function parseAttachmentId(attachmentId: string) {
  const parts = `${attachmentId || ''}`.split(':');
  const index = Number(parts[parts.length - 1]);
  const uid = Number(parts[parts.length - 2]);
  const mailbox = parts.slice(0, -2).join(':');
  if (!mailbox || !Number.isInteger(uid) || !Number.isInteger(index)) {
    return null;
  }
  return { mailbox, uid, index };
}
