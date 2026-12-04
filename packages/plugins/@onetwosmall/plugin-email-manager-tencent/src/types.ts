/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * Types shared by the Tencent Exmail transport, the sync algorithm and the `AbstractMail` adapter.
 *
 * Nothing here imports `@nocobase/plugin-email-manager`, so the sync core and the MIME mapping can be
 * unit tested without booting the host plugin.
 */

export interface ServerEndpoint {
  host: string;
  port: number;
  secure: boolean;
}

export interface ProviderServers {
  imap: ServerEndpoint;
  smtp: ServerEndpoint;
}

/** Mailbox buckets of `mailMessages.boxType` this provider fills. */
export type MailboxRole = 'in' | 'out' | 'draft' | 'trash' | 'spam';

export type MailboxRoleMap = Partial<Record<MailboxRole, string>>;

export interface MailboxCursor {
  uidValidity: string;
  lastUid: number;
}

/**
 * Shape of `mailAccounts.config` for this provider. `cursor` holds the incremental sync position per mailbox;
 * a UIDVALIDITY change (mailbox recreated on the server) resets it.
 */
export interface TencentAccountConfig {
  servers?: ProviderServers;
  displayName?: string;
  startDate?: string;
  cursor?: Partial<Record<MailboxRole, MailboxCursor>>;
  /** Mailbox paths confirmed by the server, reused by folder operations such as trash/restore. */
  mailboxes?: MailboxRoleMap;
  [key: string]: unknown;
}

export interface MailboxState {
  path: string;
  uidValidity: string;
  uidNext: number;
}

export interface MailboxDescriptor {
  path: string;
  specialUse?: string;
}

export interface FetchedMessage {
  uid: number;
  flags: string[];
  source: Buffer;
}

export interface FetchedFlags {
  uid: number;
  flags: string[];
}

export interface SearchCriteria {
  /** Only messages delivered on or after this date. */
  since?: Date;
  /** Only messages with a UID greater than or equal to this value. */
  fromUid?: number;
}

/**
 * The IMAP surface used by the sync core. `ImapflowMailClient` is the production implementation; tests
 * provide a fake, so no network is touched.
 */
export interface ImapMailClient {
  connect(): Promise<void>;
  logout(): Promise<void>;
  listMailboxes(): Promise<MailboxDescriptor[]>;
  getMailboxState(path: string): Promise<MailboxState>;
  searchUids(path: string, criteria: SearchCriteria): Promise<number[]>;
  fetchMessages(path: string, uids: number[]): Promise<FetchedMessage[]>;
  fetchFlags(path: string, uids: number[]): Promise<FetchedFlags[]>;
  addFlags(path: string, uids: number[], flags: string[]): Promise<void>;
  removeFlags(path: string, uids: number[], flags: string[]): Promise<void>;
  moveMessages(path: string, uids: number[], targetPath: string): Promise<void>;
  deleteMessages(path: string, uids: number[]): Promise<void>;
  downloadMessage(path: string, uid: number): Promise<Buffer>;
}

export interface SyncProgress {
  processedCount: number;
  successCount: number;
  failedCount: number;
  deletedCount: number;
}

export interface SyncOptions {
  startDate?: string;
  forceSync?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: SyncProgress) => void | Promise<void>;
}

/**
 * Sync options plus the bookkeeping the email manager passes down when it runs a full resync.
 * `syncGeneration` is forwarded to the host so its post-sync purge keeps this run's rows. The host also hands down
 * `relationSnapshots`, the list that purge rolls back with; it is deliberately not declared or forwarded.
 */
export interface TencentMailSyncOptions extends SyncOptions {
  syncGeneration?: string;
}

export interface MappedUser {
  name: string;
  address: string;
}

export interface MappedAttachment {
  filename: string;
  mimeType: string;
  attachmentId: string;
  contentId?: string;
}

/**
 * Provider neutral message record. `boxType` is the mailbox role of this provider; the adapter translates it
 * into the host enum.
 */
export interface MappedMailMessage {
  email: string;
  mailId: string;
  rawId: string;
  boxType: MailboxRole;
  isRead: boolean;
  isDraft: boolean;
  from: string;
  identityEmail: string;
  fromUser: MappedUser;
  to: string;
  toUsers: MappedUser[];
  cc: string;
  ccUsers: MappedUser[];
  bcc: string;
  bccUsers: MappedUser[];
  subject: string;
  replyTo?: string;
  date: Date;
  relatedMessageLatestDate: Date;
  bodyText: string;
  bodyHtml: string;
  attachments: MappedAttachment[];
  raw: {
    /** `<mailbox>:<uid>`; the host stores this as `mailMessages.rawId`. */
    id: string;
    mailbox: string;
    uid: number;
    uidValidity: string;
    messageId?: string;
    flags: string[];
  };
  userId: number;
}

export interface ProviderLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}
