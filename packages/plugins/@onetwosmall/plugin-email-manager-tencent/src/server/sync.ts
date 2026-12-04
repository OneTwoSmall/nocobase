/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { FETCH_BATCH_SIZE, FLAG_REFRESH_WINDOW } from '../constants';
import type {
  ImapMailClient,
  MailboxCursor,
  MailboxRole,
  MailboxRoleMap,
  MailboxState,
  MappedMailMessage,
  ProviderLogger,
  SyncOptions,
  SyncProgress,
  TencentAccountConfig,
} from '../types';
import { detectMailboxRoles } from './mailbox-roles';
import { mapMailboxMessage, toRawId } from './message-mapping';

const SYNC_ROLES: MailboxRole[] = ['in', 'out', 'draft', 'trash', 'spam'];

/** Roles whose read state is refreshed incrementally; the other buckets are always considered read. */
const READ_STATE_ROLES: MailboxRole[] = ['in', 'spam'];

const DEFAULT_SYNC_DAYS = 30;

export function getDefaultStartDate(now = new Date()) {
  const from = new Date(now.getTime() - DEFAULT_SYNC_DAYS * 24 * 60 * 60 * 1000);
  return from.toISOString().slice(0, 10);
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function toDate(value: string) {
  const date = new Date(`${value}`.trim().length <= 10 ? `${value.trim()}T00:00:00.000Z` : value);
  return Number.isNaN(date.getTime()) ? new Date(getDefaultStartDate()) : date;
}

export interface SyncAccount {
  id?: number;
  email: string;
  userId: number;
  config?: TencentAccountConfig;
}

/**
 * Side effects of a sync run, implemented by the `AbstractMail` adapter. Keeping them out of this module means the
 * sync algorithm can be exercised without the host plugin, a database or a network connection.
 */
export interface SyncContext {
  account: SyncAccount;
  client: ImapMailClient;
  logger: ProviderLogger;
  identityEmails: string[];
  /** Writes or updates the given messages in `mailMessages`. */
  persistMessages(messages: MappedMailMessage[]): Promise<void>;
  /** Aligns the local read state with the flags found on the server. */
  applyReadState(updates: { rawId: string; isRead: boolean }[]): Promise<void>;
  /** Removes messages of this account that no longer exist on the server, limited to the mailboxes scanned by this run. */
  removeMissingMessages(rawIds: string[], mailboxes: string[]): Promise<number>;
  /** Persists the incremental sync position back to `mailAccounts.config`. */
  saveConfig(config: TencentAccountConfig): Promise<void>;
  /** Reports the mailbox paths found on the server so folder operations can reuse them. */
  onMailboxRoles?(roles: MailboxRoleMap): void;
}

async function refreshReadState({
  context,
  role,
  mailbox,
  state,
  signal,
}: {
  context: SyncContext;
  role: MailboxRole;
  mailbox: string;
  state: MailboxState;
  signal?: AbortSignal;
}) {
  if (!READ_STATE_ROLES.includes(role)) {
    return;
  }
  const fromUid = Math.max(1, state.uidNext - FLAG_REFRESH_WINDOW);
  signal?.throwIfAborted();
  const uids = (await context.client.searchUids(mailbox, { fromUid })).slice(-FLAG_REFRESH_WINDOW);
  if (uids.length === 0) {
    return;
  }
  const flags = await context.client.fetchFlags(mailbox, uids);
  await context.applyReadState(
    flags.map((item) => ({ rawId: toRawId(mailbox, item.uid), isRead: item.flags.includes('\\Seen') })),
  );
}

/**
 * Synchronises every mailbox bucket of a Tencent Exmail account into `mailMessages`.
 *
 * The first run (or a forced one) walks the mailboxes since `startDate`, records a UID cursor and then removes local
 * messages that vanished from the server. Later runs only fetch UIDs above the cursor, which keeps a five minute
 * schedule cheap, and refresh the flags of recent messages so "read on the phone" shows up in NocoBase.
 */
export async function syncTencentMailboxes(context: SyncContext, options: SyncOptions = {}): Promise<SyncProgress> {
  const { client, account, logger } = context;
  const config: TencentAccountConfig = { ...(account.config || {}) };
  const progress: SyncProgress = { processedCount: 0, successCount: 0, failedCount: 0, deletedCount: 0 };
  const fullSync = Boolean(options.forceSync) || !config.cursor || Object.keys(config.cursor).length === 0;
  const startDate = options.startDate || config.startDate || getDefaultStartDate();
  const roles = detectMailboxRoles(await client.listMailboxes());
  context.onMailboxRoles?.(roles);
  // Logged on every run: an unresolved `out` folder is the only reason the sent box can stay empty while the inbox fills.
  logger.info('Tencent Exmail mailboxes resolved', { email: account.email, mailboxes: roles });
  if (!roles.out) {
    logger.warn('Tencent Exmail has no sent folder, outgoing messages will not be synced', { email: account.email });
  }
  const seenRawIds = new Set<string>();
  const nextCursor: Partial<Record<MailboxRole, MailboxCursor>> = {};
  let scannedMailboxes = 0;
  const scannedMailboxPaths: string[] = [];

  logger.info('Tencent Exmail sync start', { email: account.email, startDate, fullSync });

  for (const role of SYNC_ROLES) {
    const mailbox = roles[role];
    if (!mailbox) {
      continue;
    }
    scannedMailboxes += 1;
    scannedMailboxPaths.push(mailbox);
    try {
      options.signal?.throwIfAborted();
      const state = await client.getMailboxState(mailbox);
      const previous = config.cursor?.[role];
      const deltaSync = !fullSync && previous?.uidValidity === state.uidValidity;
      const deltaFromUid = (previous?.lastUid || 0) + 1;
      const uids = deltaSync
        ? await client.searchUids(mailbox, { fromUid: deltaFromUid })
        : await client.searchUids(mailbox, { since: toDate(startDate) });
      // `UID <n>:*` is defined against the largest UID, so a shrunken mailbox can answer with a UID below the cursor.
      const sortedUids = [...new Set(uids)]
        .filter((uid) => !deltaSync || uid >= deltaFromUid)
        .sort((left, right) => left - right);

      progress.processedCount += sortedUids.length;
      logger.info('Tencent Exmail mailbox sync', { mailbox, role, count: sortedUids.length, deltaSync });

      for (const batch of chunk(sortedUids, FETCH_BATCH_SIZE)) {
        options.signal?.throwIfAborted();
        const fetched = await client.fetchMessages(mailbox, batch);
        const mapped: MappedMailMessage[] = [];

        for (const message of fetched) {
          if (fullSync) {
            seenRawIds.add(toRawId(mailbox, message.uid));
          }
          try {
            mapped.push(
              await mapMailboxMessage({
                accountEmail: account.email,
                userId: account.userId,
                identityEmails: context.identityEmails,
                role,
                mailbox,
                uid: message.uid,
                uidValidity: state.uidValidity,
                flags: message.flags,
                source: message.source,
              }),
            );
          } catch (error) {
            progress.failedCount += 1;
            logger.warn('Tencent Exmail message parse failed', {
              email: account.email,
              mailbox,
              uid: message.uid,
              message: (error as Error)?.message,
            });
          }
        }

        if (mapped.length > 0) {
          await context.persistMessages(mapped);
          progress.successCount += mapped.length;
        }
        await options.onProgress?.(progress);
      }

      nextCursor[role] = {
        uidValidity: state.uidValidity,
        lastUid:
          sortedUids.length > 0
            ? Math.max(previous && deltaSync ? previous.lastUid || 0 : 0, ...sortedUids)
            : previous && deltaSync
              ? previous.lastUid || 0
              : 0,
      };

      if (deltaSync) {
        await refreshReadState({ context, role, mailbox, state, signal: options.signal });
      }
    } catch (error) {
      // One unreadable folder must not end the run: the other folders still sync, and an aborted run is what makes the
      // host retry and wipe again.
      if (options.signal?.aborted) {
        throw error;
      }
      progress.failedCount += 1;
      logger.warn('Tencent Exmail mailbox sync failed', {
        email: account.email,
        mailbox,
        role,
        message: (error as Error)?.message,
      });
    }
  }

  config.cursor = { ...config.cursor, ...nextCursor };
  if (fullSync) {
    // The purge is the only destructive step: it removes local messages that the server no longer has. Skip it when no
    // folder could be resolved (wrong tenant layout, broken folder names) - that would otherwise delete everything -
    // and when nothing was fetched although messages exist. It is also limited to the mailboxes scanned by this run, so a
    // folder that could not be read never deletes its local messages.
    const mailboxLayoutResolved = scannedMailboxes > 0 && Boolean(roles.in);
    if (!mailboxLayoutResolved) {
      logger.warn('Tencent Exmail full sync could not resolve the mailbox layout, skipping local purge', {
        email: account.email,
      });
    } else if (seenRawIds.size > 0) {
      progress.deletedCount += await context.removeMissingMessages([...seenRawIds], scannedMailboxPaths);
    } else {
      // An empty full sync is ambiguous: the mailboxes may be empty, or the search may have returned nothing for a reason
      // we cannot see (date window, server hiccup). Deleting in that case wipes a mailbox the user can still see, so the
      // rows are kept and the next run decides again.
      logger.warn('Tencent Exmail full sync fetched nothing, keeping local messages', { email: account.email });
    }
  }
  // Kept in `config.lastSync` so a deployment that syncs nothing can be diagnosed from the API, without the server log:
  // `failedCount` equal to `processedCount` means the messages were fetched but could not be mapped or stored.
  config.lastSync = { at: new Date().toISOString(), ok: true, ...progress };
  await context.saveConfig(config);
  await options.onProgress?.(progress);
  logger.info('Tencent Exmail sync end', { email: account.email, ...progress });

  return progress;
}
