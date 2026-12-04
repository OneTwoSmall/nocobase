/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DEFAULT_SERVERS, NAMESPACE, PROVIDER_TYPE_TENCENT_EXMAIL } from '../../constants';
import type { ProviderLogger, ProviderServers } from '../../types';
import { createImapClient } from '../imap-client';
import { detectMailboxRoles } from '../mailbox-roles';
import { mapMailboxMessage, normalizeEmail } from '../message-mapping';

const REG_EMAIL = /^\S+@\S+\.\S+$/;

export interface AccountRepository {
  find(args?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  findOne(args?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  create(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  update(args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface ActionContext {
  action: { params: { values?: Record<string, unknown> } };
  db: { getRepository(name: string): AccountRepository };
  app: { pm: { get(name: string): unknown }; logger?: ProviderLogger };
  state: { currentUser?: { id: number | string } };
  body?: unknown;
  throw(status: number, message: string): never;
  t(key: string, options?: Record<string, unknown>): string;
}

export type ActionNext = () => Promise<void>;

/** Bind failure the caller turns into an HTTP error; `status` follows the usual 4xx semantics. */
export class BindAccountError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'BindAccountError';
    this.status = status;
  }
}

export interface TenantAccountParams {
  repository: AccountRepository;
  userId: number | string;
  email: string;
  password: string;
  servers: ProviderServers;
  displayName?: string;
  /** Login check, injectable so tests never open a socket. */
  verify: (params: { servers: ProviderServers; email: string; password: string }) => Promise<void>;
}

/**
 * Creates or re-binds the current user's Tencent Exmail account.
 *
 * The credentials are verified first: storing a password Exmail rejects would only surface later as a silently
 * failing sync job. Re-binding an existing account of this provider only replaces the stored secret.
 */
export async function bindTencentAccount({
  repository,
  userId,
  email,
  password,
  servers,
  displayName,
  verify,
}: TenantAccountParams): Promise<Record<string, unknown>> {
  const existing = await repository.findOne({ filter: { userId, email } });
  if (existing && existing.type !== PROVIDER_TYPE_TENCENT_EXMAIL) {
    throw new BindAccountError(409, 'This mailbox is already bound with another provider, unbind it first');
  }

  await verify({ servers, email, password });

  // Re-binding is the recovery path for an expired client password, so the sync position of the existing account has
  // to survive: dropping `cursor`/`mailboxes` would turn the next run into a full sync and purge older mail.
  const previousConfig = (existing?.config as Record<string, unknown> | undefined) || {};
  const values = {
    type: PROVIDER_TYPE_TENCENT_EXMAIL,
    email,
    userId,
    tokens: { password },
    config: { ...previousConfig, servers, ...(displayName ? { displayName } : {}) },
  };

  if (existing) {
    return repository.update({ filterByTk: existing.id, values });
  }
  return repository.create({ values });
}

/** Strips secrets before the account goes back over the wire. */
export function toPublicAccount(record: Record<string, unknown>) {
  const account = { ...record } as Record<string, unknown> & { dataValues?: Record<string, unknown> };
  const values = { ...(account.dataValues || account) };
  delete values.tokens;
  return values;
}

export async function verifyTencentExmailLogin({
  servers,
  email,
  password,
  logger,
}: {
  servers: ProviderServers;
  email: string;
  password: string;
  logger?: ProviderLogger;
}) {
  const client = createImapClient({ endpoint: servers.imap, user: email, password, logger });
  await client.connect();
  try {
    const mailboxes = await client.listMailboxes();
    if (mailboxes.length === 0) {
      throw new Error('The mailbox does not expose any folder, please enable IMAP in the Tencent Exmail console');
    }
  } finally {
    await client.logout();
  }
}

type EmailManagerPlugin = {
  mailSyncJobService?: {
    createInitialSyncJob?(params: { account: unknown; userId: number | string }): Promise<{ id?: unknown }>;
  };
  getLogger?(): ProviderLogger;
};

export function createTencentExmailActions({ getServers }: { getServers: () => ProviderServers }) {
  const resolveLogger = (ctx: ActionContext): ProviderLogger | undefined =>
    (ctx.app.pm.get('email-manager') as EmailManagerPlugin | undefined)?.getLogger?.() || ctx.app.logger;

  const requireUser = (ctx: ActionContext) => {
    const userId = ctx.state.currentUser?.id;
    if (userId === undefined || userId === null) {
      ctx.throw(401, ctx.t('Please sign in first', { ns: NAMESPACE }));
    }
    return userId;
  };

  /**
   * Login failures reach the user as one of two actionable messages; the raw IMAP error is far too technical (and
   * untranslated) to show, so it only goes to the log.
   */
  const loginErrorMessage = (ctx: ActionContext, error: unknown) =>
    (error as { authenticationFailed?: boolean })?.authenticationFailed
      ? ctx.t('Tencent Exmail rejected the login, check the client specific password', { ns: NAMESPACE })
      : ctx.t('Unable to connect to Tencent Exmail, please check the server settings', { ns: NAMESPACE });

  /** Binds a Tencent Exmail mailbox to the signed-in user. */
  const create = async (ctx: ActionContext, next: ActionNext) => {
    const userId = requireUser(ctx);
    const values = (ctx.action.params.values || {}) as { email?: string; password?: string; displayName?: string };
    const email = normalizeEmail(values.email);
    const password = `${values.password || ''}`.trim();

    if (!REG_EMAIL.test(email)) {
      ctx.throw(400, ctx.t('Please enter a valid email address', { ns: NAMESPACE }));
    }
    if (!password) {
      ctx.throw(400, ctx.t('Please enter the client specific password', { ns: NAMESPACE }));
    }

    const logger = resolveLogger(ctx);
    const servers = getServers();
    let account: Record<string, unknown>;
    try {
      account = await bindTencentAccount({
        repository: ctx.db.getRepository('mailAccounts'),
        userId,
        email,
        password,
        servers,
        displayName: values.displayName,
        verify: ({ email: accountEmail, password: secret }) =>
          verifyTencentExmailLogin({ servers, email: accountEmail, password: secret, logger }),
      });
    } catch (error) {
      if (error instanceof BindAccountError) {
        ctx.throw(error.status, ctx.t(error.message, { ns: NAMESPACE }));
      }
      logger?.warn('Tencent Exmail login failed', { email, message: (error as Error)?.message });
      ctx.throw(400, loginErrorMessage(ctx, error));
    }

    const emailManager = ctx.app.pm.get('email-manager') as EmailManagerPlugin | undefined;
    try {
      await emailManager?.mailSyncJobService?.createInitialSyncJob?.({ account, userId });
    } catch (error) {
      // The account stays bound: the scheduled sync and the "sync now" action retry it later.
      logger?.warn('Tencent Exmail initial sync job could not be created', { message: (error as Error)?.message });
    }

    ctx.body = { data: toPublicAccount(account) };
    await next();
  };

  /** Checks credentials without persisting anything. */
  const testConnection = async (ctx: ActionContext, next: ActionNext) => {
    requireUser(ctx);
    const values = (ctx.action.params.values || {}) as { email?: string; password?: string };
    const email = normalizeEmail(values.email);
    const password = `${values.password || ''}`.trim();
    if (!REG_EMAIL.test(email) || !password) {
      ctx.throw(400, ctx.t('Please enter a valid email address', { ns: NAMESPACE }));
    }
    const logger = resolveLogger(ctx);
    try {
      await verifyTencentExmailLogin({ servers: getServers(), email, password, logger });
    } catch (error) {
      logger?.warn('Tencent Exmail connection test failed', { email, message: (error as Error)?.message });
      ctx.throw(400, loginErrorMessage(ctx, error));
    }
    ctx.body = { data: { ok: true } };
    await next();
  };

  /** Tencent Exmail accounts of the signed-in user. */
  const list = async (ctx: ActionContext, next: ActionNext) => {
    const userId = requireUser(ctx);
    const accounts = await ctx.db.getRepository('mailAccounts').find({
      filter: { userId, type: PROVIDER_TYPE_TENCENT_EXMAIL },
      sort: ['-createdAt'],
      paginate: false,
    });
    ctx.body = { data: accounts.map((account) => toPublicAccount(account)) };
    await next();
  };

  /**
   * Runs one bounded IMAP probe and reports every step, so a deployment that cannot sync can be diagnosed without the
   * server log: which folders the server lists, how they map to roles, and where a step fails or stalls.
   */
  const diagnose = async (ctx: ActionContext, next: ActionNext) => {
    const userId = requireUser(ctx);
    const values = (ctx.action.params.values || {}) as { email?: string };
    const email = normalizeEmail(values.email);
    const account = await ctx.db.getRepository('mailAccounts').findOne({
      filter: { userId, email, type: PROVIDER_TYPE_TENCENT_EXMAIL },
    });
    if (!account) {
      ctx.throw(404, ctx.t('No Tencent Exmail account is bound to this address', { ns: NAMESPACE }));
    }
    const config = (account.config || {}) as { servers?: ProviderServers; cursor?: unknown; mailboxes?: unknown };
    const password = ((account.tokens as { password?: string } | null) || {}).password;
    if (!password) {
      ctx.throw(400, ctx.t('Tencent Exmail account has no stored password', { ns: NAMESPACE }));
    }
    const logger = resolveLogger(ctx);
    const servers = {
      imap: { ...DEFAULT_SERVERS.imap, ...(config.servers?.imap || {}) },
      smtp: { ...DEFAULT_SERVERS.smtp, ...(config.servers?.smtp || {}) },
    };
    const client = createImapClient({ endpoint: servers.imap, user: email, password, logger });
    const started = Date.now();
    const report: Record<string, unknown> = {
      email,
      cursor: config.cursor ?? null,
      cachedMailboxes: config.mailboxes ?? null,
      lastSync: (account.config as { lastSync?: unknown } | null)?.lastSync ?? null,
      folders: [],
    };

    try {
      const connectStart = Date.now();
      await client.connect();
      report.connectMs = Date.now() - connectStart;

      const listStart = Date.now();
      const mailboxes = await client.listMailboxes();
      report.listMs = Date.now() - listStart;
      report.mailboxes = mailboxes.map((mailbox) => mailbox.path);
      const roles = detectMailboxRoles(mailboxes);
      report.roles = roles;

      const folders: Record<string, unknown>[] = [];
      for (const [role, path] of Object.entries(roles)) {
        const entry: Record<string, unknown> = { role, path };
        const folderStart = Date.now();
        try {
          const state = await client.getMailboxState(path);
          entry.uidValidity = state.uidValidity;
          entry.uidNext = state.uidNext;
          const uids = await client.searchUids(path, { fromUid: Math.max(1, (state.uidNext || 1) - 3) });
          entry.recentUids = uids;
          if (uids.length > 0) {
            const fetchStart = Date.now();
            const fetched = await client.fetchMessages(path, [uids[uids.length - 1]]);
            entry.fetchMs = Date.now() - fetchStart;
            entry.fetchedBytes = fetched[0]?.source?.length ?? 0;
          }
        } catch (error) {
          entry.error = (error as Error)?.message;
        }
        entry.ms = Date.now() - folderStart;
        folders.push(entry);
      }
      report.folders = folders;

      // Parse probe: the sync fetches and maps every message, so a silent mapping failure leaves the tables empty while
      // the cursor still moves forward. Mapping the newest inbox message here surfaces that error instead of hiding it.
      if (roles.in) {
        try {
          const state = await client.getMailboxState(roles.in);
          const uids = await client.searchUids(roles.in, { fromUid: Math.max(1, (state.uidNext || 1) - 2) });
          const newest = uids[uids.length - 1];
          if (newest) {
            const fetched = await client.fetchMessages(roles.in, [newest]);
            const probe: Record<string, unknown> = { uid: newest, bytes: fetched[0]?.source?.length ?? 0 };
            try {
              const mapped = await mapMailboxMessage({
                accountEmail: email,
                userId: Number(account.userId),
                identityEmails: [],
                role: 'in',
                mailbox: roles.in,
                uid: newest,
                uidValidity: state.uidValidity,
                flags: fetched[0]?.flags ?? [],
                source: fetched[0]?.source as Buffer,
              });
              probe.mapped = {
                mailId: mapped.mailId,
                rawId: mapped.rawId,
                subject: mapped.subject,
                userId: mapped.userId,
                attachments: mapped.attachments.length,
                rawIdOnRaw: mapped.raw?.id ?? null,
              };
            } catch (error) {
              probe.error = (error as Error)?.message;
              probe.stack = (error as Error)?.stack?.split('\n').slice(0, 3).join(' | ');
            }
            report.parseProbe = probe;
          }
        } catch (error) {
          report.parseProbe = { error: (error as Error)?.message };
        }
      }
    } catch (error) {
      report.error = (error as Error)?.message;
    } finally {
      await client.logout();
      report.totalMs = Date.now() - started;
    }

    ctx.body = report;
    await next();
  };

  return { create, testConnection, list, diagnose };
}
