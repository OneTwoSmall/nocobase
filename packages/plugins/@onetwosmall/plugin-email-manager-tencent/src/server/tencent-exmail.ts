/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { AbstractMail } from '@nocobase/plugin-email-manager/dist/server/actions/modules/AbstractMail';
import { MailMessageBoxType } from '@nocobase/plugin-email-manager/dist/server/collections/mailMessages';
import type { MailAccount } from '@nocobase/plugin-email-manager/dist/server/collections/mailAccounts';
import type { MailIdentity } from '@nocobase/plugin-email-manager/dist/server/collections/mailIdentities';
import type { MailMessage, MailMessageDto } from '@nocobase/plugin-email-manager/dist/server/collections/mailMessages';
import { DEFAULT_SERVERS, PROVIDER_TYPE_TENCENT_EXMAIL } from '../constants';
import type {
  ImapMailClient,
  MailboxRole,
  MailboxRoleMap,
  MappedMailMessage,
  ProviderLogger,
  ProviderServers,
  TencentMailSyncOptions,
  SyncProgress,
  TencentAccountConfig,
} from '../types';
import { createImapClient, type ImapClientOptions } from './imap-client';
import { detectMailboxRoles } from './mailbox-roles';
import { BoundedCache } from './message-cache';
import {
  buildOutgoingCopy,
  normalizeContentId,
  normalizeEmail,
  parseAttachmentId,
  parseSentCopyMailId,
} from './message-mapping';
import { sendSmtpMail, type SmtpAttachment, type SmtpSendParams, type SmtpSendResult } from './smtp';
import { syncTencentMailboxes } from './sync';
import { simpleParser } from 'mailparser';
import fs from 'fs';

type ParsedMessage = Awaited<ReturnType<typeof simpleParser>>;

/**
 * Parsed messages shared by every adapter instance in this process, keyed by account, mailbox, UIDVALIDITY and UID.
 * Each request creates a fresh adapter, so a per-instance cache would never be hit.
 */
export const messageParseCache = new BoundedCache<ParsedMessage>();
const HOST_BOX_TYPES: Record<MailboxRole, MailMessageBoxType> = {
  in: MailMessageBoxType.IN,
  out: MailMessageBoxType.OUT,
  draft: MailMessageBoxType.DRAFT,
  trash: MailMessageBoxType.TRASH,
  spam: MailMessageBoxType.SPAM,
};

const ROLE_BY_BOX_TYPE: Record<string, MailboxRole> = {
  [MailMessageBoxType.IN]: 'in',
  [MailMessageBoxType.OUT]: 'out',
  [MailMessageBoxType.DRAFT]: 'draft',
  [MailMessageBoxType.TRASH]: 'trash',
  [MailMessageBoxType.SPAM]: 'spam',
};

/** Folder names Exmail uses when the first sync has not cached the real ones yet. */
const CONVENTIONAL_MAILBOXES: MailboxRoleMap = {
  in: 'INBOX',
  out: 'Sent Messages',
  draft: 'Drafts',
  trash: 'Deleted Messages',
  spam: 'Junk',
};

const ATTACHMENT_DOWNLOAD_LIMIT = 25 * 1024 * 1024;

type HostRepository = {
  find(args?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  findOne(args?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  update(args: Record<string, unknown>): Promise<unknown>;
  destroy(args?: Record<string, unknown>): Promise<unknown>;
};

export type HostDatabase = { getRepository(name: string): HostRepository };

/** Parameters `AbstractMail.createOrUpdateMailMessages` accepts, plus the `syncGeneration` newer host versions understand. */
type HostPersistParams = Parameters<typeof AbstractMail.createOrUpdateMailMessages>[0] & {
  signal?: AbortSignal;
  syncGeneration?: string;
};

export interface TencentExmailConstructorOptions {
  db: HostDatabase;
  account: MailAccount;
  logger: ProviderLogger;
  /** Injectable for tests; defaults to the imapflow backed client. */
  createClient?: (options: ImapClientOptions) => ImapMailClient;
  /** Injectable for tests; defaults to the nodemailer transporter. */
  sendMail?: (params: SmtpSendParams) => Promise<SmtpSendResult>;
}

function toStringArray(value: string | string[] | undefined) {
  if (!value) {
    return [];
  }
  return (Array.isArray(value) ? value : `${value}`.split(',')).map(normalizeEmail).filter(Boolean);
}

function isAuthenticationError(error: unknown) {
  return Boolean((error as { authenticationFailed?: boolean })?.authenticationFailed);
}

/**
 * Tencent Exmail (腾讯企业邮箱) provider for `@nocobase/plugin-email-manager`.
 *
 * Exmail has no public per-mailbox API, so the provider works over IMAP (reading, flags, folders) and SMTP
 * (sending) with the account address and its "client specific password". Everything else - sync bookkeeping,
 * threading, labels, the block UI - is the email manager's own pipeline, reused through `AbstractMail`.
 */
export class TencentExmail extends AbstractMail {
  static type = PROVIDER_TYPE_TENCENT_EXMAIL;

  private readonly db: HostDatabase;

  private readonly account: MailAccount;

  private readonly logger: ProviderLogger;

  private readonly createClient: (options: ImapClientOptions) => ImapMailClient;

  private readonly sendMail: (params: SmtpSendParams) => Promise<SmtpSendResult>;

  private identities: MailIdentity[] = [];

  private detectedMailboxes?: MailboxRoleMap;

  constructor({
    db,
    account,
    logger,
    createClient = createImapClient,
    sendMail = sendSmtpMail,
  }: TencentExmailConstructorOptions) {
    super();
    this.db = db;
    this.account = account;
    this.logger = logger;
    this.createClient = createClient;
    this.sendMail = sendMail;
  }

  private get config(): TencentAccountConfig {
    return (this.account.config || {}) as TencentAccountConfig;
  }

  private get servers(): ProviderServers {
    const config = this.config.servers;
    return {
      imap: { ...DEFAULT_SERVERS.imap, ...(config?.imap || {}) },
      smtp: { ...DEFAULT_SERVERS.smtp, ...(config?.smtp || {}) },
    };
  }

  private get password() {
    const password = (this.account.tokens as { password?: string } | null)?.password;
    if (!password) {
      throw new Error(
        `Tencent Exmail credentials are missing for ${this.account.email}, please bind the account again`,
      );
    }
    return password;
  }

  private get identityEmails() {
    return this.identities.map((identity) => normalizeEmail(identity.email)).filter(Boolean);
  }

  async init() {
    this.identities = (await this.db.getRepository('mailIdentities').find({
      filter: { accountId: this.account.id, userId: this.account.userId },
      paginate: false,
    })) as unknown as MailIdentity[];
  }

  private async withClient<T>(callback: (client: ImapMailClient) => Promise<T>): Promise<T> {
    const client = this.createClient({
      endpoint: this.servers.imap,
      user: this.account.email,
      password: this.password,
      logger: this.logger,
    });
    await client.connect();
    try {
      return await callback(client);
    } finally {
      await client.logout();
    }
  }

  /** Mailboxes confirmed by the server, cached in `config.mailboxes` so folder operations work without a LIST. */
  private async resolveMailboxes(client?: ImapMailClient): Promise<MailboxRoleMap> {
    const cached = this.config.mailboxes;
    if (cached?.in && cached?.trash) {
      return cached;
    }
    const resolve = async (mailClient: ImapMailClient) => {
      const roles = detectMailboxRoles(await mailClient.listMailboxes());
      this.detectedMailboxes = roles;
      return roles;
    };
    const roles = client ? await resolve(client) : await this.withClient(resolve);
    await this.saveConfig({ ...this.config, mailboxes: roles });
    return roles;
  }

  private async saveConfig(config: TencentAccountConfig) {
    // Keep the folder paths found during sync so trash/restore does not have to run its own LIST afterwards.
    const nextConfig: TencentAccountConfig = this.detectedMailboxes
      ? { ...config, mailboxes: this.detectedMailboxes }
      : config;
    this.account.config = nextConfig as MailAccount['config'];
    await this.db.getRepository('mailAccounts').update({
      filterByTk: this.account.id,
      values: { config: nextConfig },
    });
  }

  /** Exmail rejects the login (wrong or expired client password): tell the host to stop retrying until re-bound. */
  private async markInvalidCredentials() {
    await this.db.getRepository('mailAccounts').update({
      filterByTk: this.account.id,
      values: { tokens: { ...((this.account.tokens as Record<string, unknown>) || {}), status: 'invalid_grant' } },
    });
  }

  private toHostMessage(message: MappedMailMessage): Partial<MailMessage<unknown>> {
    const { boxType, raw, ...rest } = message;
    return { ...rest, boxType: HOST_BOX_TYPES[boxType], raw };
  }

  private async persistMessages(messages: MappedMailMessage[], options: TencentMailSyncOptions) {
    const kept = await this.withOutgoingCopiesDropped(messages);
    const dropped = messages.filter((message) => !kept.includes(message));
    if (dropped.length > 0 || kept.some((message) => message.boxType === 'out')) {
      await this.linkSentCopies(kept, dropped);
    }
    if (kept.length === 0) {
      return;
    }
    const params: HostPersistParams = {
      db: this.db,
      messages: kept.map((message) => this.toHostMessage(message)),
      userId: Number(this.account.userId),
    };
    if (options.signal) {
      params.signal = options.signal;
    }
    if (options.syncGeneration) {
      params.syncGeneration = options.syncGeneration;
    }
    // The host also passes `relationSnapshots` for its own post-sync rollback; it is deliberately not forwarded, because
    // that rollback deletes every row the run wrote - one unreadable folder would empty the mailbox. The rows stay and
    // the next run repairs the thread relations instead.
    await AbstractMail.createOrUpdateMailMessages(params);
  }

  /**
   * Drops outgoing copies of a message the account already has in its inbox.
   *
   * A mail sent to oneself exists twice on the server - `INBOX` and the sent folder - with the same Message-ID, and the
   * host keeps one row per `mailId + email + userId`. Folders are synced inbox first, so without this the sent copy
   * updates the inbox row in place and the received mail disappears from the inbox. Keeping the inbox row matches what
   * a user expects to find there; every mail sent to somebody else still lands in the sent box as usual.
   */
  private async withOutgoingCopiesDropped(messages: MappedMailMessage[]) {
    const outgoing = messages.filter((message) => message.boxType === 'out' && message.mailId);
    if (outgoing.length === 0) {
      return messages;
    }
    const existing = await this.db.getRepository('mailMessages').find({
      fields: ['mailId'],
      filter: {
        email: this.account.email,
        userId: Number(this.account.userId),
        boxType: MailMessageBoxType.IN,
        mailId: { $in: [...new Set(outgoing.map((message) => message.mailId))] },
      },
      paginate: false,
    });
    const inInbox = new Set(existing.map((row: { mailId?: string }) => String(row.mailId)));
    if (inInbox.size === 0) {
      return messages;
    }
    return messages.filter((message) => !(message.boxType === 'out' && inInbox.has(String(message.mailId))));
  }

  /**
   * Links the row a send wrote to the copy Exmail stores, and removes it when the inbox already covers the mail.
   *
   * Tencent rewrites the Message-ID of everything its SMTP accepts (`<SERVERID+original@host>`), so a copy never carries
   * the id the send wrote. The original survives as the suffix: renaming the row to the copy's id makes the host update
   * that row instead of inserting a second one.
   */
  private async linkSentCopies(kept: MappedMailMessage[], dropped: MappedMailMessage[]) {
    const repository = this.db.getRepository('mailMessages');
    const base = { email: this.account.email, userId: Number(this.account.userId) };
    for (const message of kept) {
      const originalId = message.boxType === 'out' ? parseSentCopyMailId(message.mailId) : undefined;
      if (!originalId) {
        continue;
      }
      await repository.update({
        values: { mailId: message.mailId },
        filter: { ...base, mailId: originalId },
        individualHooks: false,
      });
    }
    for (const message of dropped) {
      const originalId = parseSentCopyMailId(message.mailId);
      if (!originalId) {
        continue;
      }
      await repository.destroy({ filter: { ...base, mailId: originalId } });
    }
  }

  private async applyReadState(updates: { rawId: string; isRead: boolean }[]) {
    const repository = this.db.getRepository('mailMessages');
    for (const isRead of [true, false]) {
      const rawIds = updates.filter((item) => item.isRead === isRead).map((item) => item.rawId);
      if (rawIds.length === 0) {
        continue;
      }
      await repository.update({
        values: { isRead },
        filter: { email: this.account.email, userId: this.account.userId, rawId: { $in: rawIds } },
        individualHooks: false,
      });
    }
  }

  /**
   * Removes local messages of this account that are no longer present on the server.
   *
   * Only mailboxes scanned by this run are considered: a folder that could not be read (unresolved role, failed batch) must
   * never delete its local messages. Rows without a `rawId` exist only locally, so they are always dropped.
   */
  private async removeMissingMessages(rawIds: string[], mailboxes: string[]) {
    const keep = new Set(rawIds);
    const scanned = new Set(mailboxes);
    const mailboxOf = (rawId: unknown) => {
      const value = `${rawId ?? ''}`;
      const separator = value.lastIndexOf(':');
      return separator > 0 ? value.slice(0, separator) : '';
    };
    const repository = this.db.getRepository('mailMessages');
    const baseFilter = { email: this.account.email, userId: this.account.userId };
    let deleted = 0;
    let lastId = 0;

    // Walk the account in id order so a large mailbox never has to be loaded at once.
    for (;;) {
      const rows = await repository.find({
        fields: ['id', 'rawId'],
        filter: { ...baseFilter, id: { $gt: lastId } },
        sort: ['id'],
        limit: 1000,
      });
      if (rows.length === 0) {
        break;
      }
      const staleIds = rows
        .filter((row) => !keep.has(String(row.rawId)))
        .filter((row) => !row.rawId || scanned.has(mailboxOf(row.rawId)))
        .map((row) => row.id);
      if (staleIds.length > 0) {
        await repository.destroy({ filter: { id: { $in: staleIds } } });
        deleted += staleIds.length;
      }
      lastId = Number(rows[rows.length - 1].id);
      if (rows.length < 1000) {
        break;
      }
    }

    return deleted;
  }

  /**
   * Runs one sync.
   *
   * The counters are what newer host builds run on: `MailFactory.syncMail` reads `failedCount` from the result to decide
   * whether a full resync may drop the messages missing from the snapshot, and rolls the snapshot back - deleting every
   * row the run just wrote - when it gets nothing. The typings shipped with the host still declare `void`, so the value
   * is cast; without it a full resync empties the mailbox seconds after filling it.
   */
  async messagesSync(options: TencentMailSyncOptions = {}): Promise<void> {
    return (await this.runSync(options)) as unknown as void;
  }

  private async runSync(options: TencentMailSyncOptions): Promise<SyncProgress> {
    const client = this.createClient({
      endpoint: this.servers.imap,
      user: this.account.email,
      password: this.password,
      logger: this.logger,
    });
    await client.connect();
    try {
      return await syncTencentMailboxes(
        {
          account: {
            id: this.account.id as number,
            email: this.account.email,
            userId: Number(this.account.userId),
            config: this.config,
          },
          client,
          logger: this.logger,
          identityEmails: this.identityEmails,
          persistMessages: (messages) => this.persistMessages(messages, options),
          applyReadState: (updates) => this.applyReadState(updates),
          removeMissingMessages: (rawIds, mailboxes) => this.removeMissingMessages(rawIds, mailboxes),
          saveConfig: (config) => this.saveConfig(config),
          onMailboxRoles: (roles) => {
            this.detectedMailboxes = roles;
          },
        },
        options,
      );
    } catch (error) {
      if (isAuthenticationError(error)) {
        await this.markInvalidCredentials();
      }
      throw error;
    } finally {
      await client.logout();
    }
  }

  async messageSend(message: MailMessageDto) {
    const fromEmail = normalizeEmail(message.identityEmail || message.from) || this.account.email;
    const identity = this.identities.find((item) => normalizeEmail(item.email) === fromEmail);
    const attachments = (message.attachments || []).reduce<SmtpAttachment[]>((result, attachment) => {
      const { path, buffer } = attachment as { path?: string; buffer?: Buffer };
      if (path && fs.existsSync(path)) {
        result.push({ filename: attachment.originalname, contentType: attachment.mimetype, path });
      } else if (buffer) {
        result.push({ filename: attachment.originalname, contentType: attachment.mimetype, content: buffer });
      } else {
        // Uploads live on disk, so a missing file means the draft points at a deleted upload; drop it instead of
        // failing the whole send.
        this.logger.warn('Tencent Exmail attachment skipped, neither a file nor a buffer is available', {
          filename: attachment.originalname,
        });
      }
      return result;
    }, []);

    const sent = await this.sendMail({
      endpoint: this.servers.smtp,
      user: this.account.email,
      password: this.password,
      from: { name: identity?.name || this.config.displayName || '', address: fromEmail },
      to: toStringArray(message.to),
      cc: toStringArray(message.cc),
      subject: message.subject,
      html: message.body,
      attachments,
      inReplyTo: message.replyTo,
      references: message.referenceIds,
      logger: this.logger,
    });

    // Tencent appends the sent copy to IMAP only seconds later (measured 4-41 s), so the row written here is what makes
    // the sent box update as soon as the send returns; the copy links itself to it in `persistMessages`.
    await this.persistOutgoingCopy({
      message,
      mailId: sent.messageId,
      fromEmail,
      fromName: identity?.name || this.config.displayName || '',
    });
  }

  /** Writes the `mailMessages` row of the message that was just sent. */
  private async persistOutgoingCopy({
    message,
    mailId,
    fromEmail,
    fromName,
  }: {
    message: MailMessageDto;
    mailId: string;
    fromEmail: string;
    fromName: string;
  }) {
    const values = buildOutgoingCopy({
      accountEmail: this.account.email,
      userId: Number(this.account.userId),
      identityEmails: this.identities.map((item) => item.email),
      fromEmail,
      fromName,
      mailId,
      subject: message.subject,
      to: message.to,
      cc: message.cc,
      replyTo: message.replyTo,
      bodyHtml: message.body,
    });
    await this.createOrUpdateHostMessage({ ...values, boxType: HOST_BOX_TYPES.out });
  }

  private async createOrUpdateHostMessage(values: Partial<MailMessage<unknown>>) {
    await AbstractMail.createOrUpdateMailMessages({
      db: this.db,
      messages: [values],
      userId: Number(this.account.userId),
    });
  }

  async syncIdentities() {
    // Exmail does not expose send-as aliases over IMAP; the account address is the only sending identity.
    this.identities = await AbstractMail.syncMailIdentities({
      db: this.db,
      account: this.account,
      identities: [],
    });
    return this.identities;
  }

  private locate(message: MailMessage<unknown>) {
    const raw = message.raw as { mailbox?: string; uid?: number } | undefined;
    if (!raw?.mailbox || typeof raw.uid !== 'number') {
      throw new Error(`Tencent Exmail message location is missing for ${message.mailId}`);
    }
    return { mailbox: raw.mailbox, uid: raw.uid };
  }

  async messageSetReaded({ message, isRead }: { message: MailMessage<unknown>; isRead: boolean }) {
    const { mailbox, uid } = this.locate(message);
    await this.withClient(async (client) => {
      if (isRead) {
        await client.addFlags(mailbox, [uid], ['\\Seen']);
      } else {
        await client.removeFlags(mailbox, [uid], ['\\Seen']);
      }
    });
  }

  async messageSetReadedBatch({ messages, isRead }: { messages: MailMessage<unknown>[]; isRead: boolean }) {
    const byMailbox = new Map<string, number[]>();
    for (const message of messages) {
      const { mailbox, uid } = this.locate(message);
      byMailbox.set(mailbox, [...(byMailbox.get(mailbox) || []), uid]);
    }
    if (byMailbox.size === 0) {
      return;
    }
    await this.withClient(async (client) => {
      for (const [mailbox, uids] of byMailbox) {
        if (isRead) {
          await client.addFlags(mailbox, uids, ['\\Seen']);
        } else {
          await client.removeFlags(mailbox, uids, ['\\Seen']);
        }
      }
    });
  }

  async messageTrash({ messages, moveToTrash }: { messages: MailMessage<unknown>[]; moveToTrash: boolean }) {
    if (messages.length === 0) {
      return;
    }
    const roles = await this.resolveMailboxes();
    const trashMailbox = roles.trash || CONVENTIONAL_MAILBOXES.trash;
    const repository = this.db.getRepository('mailMessages');

    if (moveToTrash) {
      for (const message of messages) {
        await repository.update({
          filterByTk: message.id,
          values: { originalBoxType: message.boxType },
          individualHooks: false,
        });
      }
    }

    await this.withClient(async (client) => {
      for (const message of messages) {
        const { mailbox, uid } = this.locate(message);
        if (moveToTrash) {
          await client.moveMessages(mailbox, [uid], trashMailbox);
          continue;
        }
        const role = ROLE_BY_BOX_TYPE[`${message.originalBoxType}`] || 'in';
        await client.moveMessages(mailbox, [uid], roles[role] || CONVENTIONAL_MAILBOXES[role] || 'INBOX');
      }
    });
  }

  async messageDestroy({ messages }: { messages: MailMessage<unknown>[] }) {
    if (messages.length === 0) {
      return;
    }
    const byMailbox = new Map<string, number[]>();
    for (const message of messages) {
      const { mailbox, uid } = this.locate(message);
      byMailbox.set(mailbox, [...(byMailbox.get(mailbox) || []), uid]);
    }
    await this.withClient(async (client) => {
      for (const [mailbox, uids] of byMailbox) {
        await client.deleteMessages(mailbox, uids);
      }
    });
  }

  /**
   * Parses the stored message, caching the result for a few minutes.
   *
   * Every attachment, inline image and preview of one mail would otherwise re-download and re-parse the whole message
   * (6.5s and 20MB for the largest one seen). The cache is keyed by account, mailbox, UIDVALIDITY and UID, so a mailbox
   * recreated on the server - a new UIDVALIDITY - never serves a stale parse.
   */
  private async parseStoredMessage(message: MailMessage<unknown>) {
    const { mailbox, uid } = this.locate(message);
    const uidValidity = (message.raw as { uidValidity?: string } | undefined)?.uidValidity || '';
    const key = `${this.account.id}:${mailbox}:${uidValidity}:${uid}`;
    const cached = messageParseCache.get(key);
    if (cached) {
      return cached;
    }
    const source = await this.withClient((client) => client.downloadMessage(mailbox, uid));
    const parsed = await simpleParser(source);
    messageParseCache.set(key, parsed, source.length);
    return parsed;
  }

  async messageAttachmentGet({ message, attachmentId }: { message: MailMessage<unknown>; attachmentId: string }) {
    const location = parseAttachmentId(attachmentId);
    if (!location) {
      throw new Error(`Invalid Tencent Exmail attachment id: ${attachmentId}`);
    }
    // Attachment download on Exmail means reading the whole message: `BODY[<part>]` looked cheaper, but a 13.5MB part
    // measured 20.6s against 6.5s for the complete 20.5MB message, so fetching the message is both simpler and faster.
    const parsed = await this.parseStoredMessage(message);
    // The index comes from the metadata stored at sync time; a MIME parser can enumerate a message slightly
    // differently, so an out-of-range index still resolves through the filename it was recorded with.
    const stored = this.findStoredAttachment(message, attachmentId);
    const attachment =
      parsed.attachments[location.index] ||
      (stored?.filename ? parsed.attachments.find((item) => item.filename === stored.filename) : undefined);
    if (!attachment) {
      throw new Error(`Tencent Exmail attachment not found: ${attachmentId}`);
    }
    if (attachment.size > ATTACHMENT_DOWNLOAD_LIMIT) {
      throw new Error(`Tencent Exmail attachment is larger than 25MB: ${attachment.filename}`);
    }
    return attachment.content;
  }

  /** The attachment metadata recorded with the message, matched on the id this provider generated at sync time. */
  private findStoredAttachment(message: MailMessage<unknown>, attachmentId: string) {
    const list = (message as { attachments?: Array<{ attachmentId?: string; filename?: string }> }).attachments;
    return Array.isArray(list) ? list.find((item) => item?.attachmentId === attachmentId) : undefined;
  }

  async messageContentPreview({ message, contentId }: { message: MailMessage<unknown>; contentId: string }) {
    const parsed = await this.parseStoredMessage(message);
    const normalized = normalizeContentId(contentId);
    const attachment = parsed.attachments.find((item) => normalizeContentId(item.cid) === normalized);
    if (!attachment) {
      throw new Error(`Tencent Exmail inline content not found: ${contentId}`);
    }
    return { data: attachment.content, mimeType: attachment.contentType };
  }
}

export default TencentExmail;
