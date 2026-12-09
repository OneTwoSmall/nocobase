/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { credentialVariableKey, PROVIDER_TYPE_TENCENT_EXMAIL } from '../../constants';
import type { ProviderLogger } from '../../types';

/**
 * Publishes the stored client specific passwords to the workflow engine as `$system` variables.
 *
 * The mailer node takes its SMTP password from a variable, and the workflow template engine only resolves plain paths:
 * it never passes arguments to a resolved function and never awaits one. One function per account, answering from an
 * in-memory map, is therefore the only shape that fits - a lookup per execution is impossible there.
 *
 * The map is refreshed on bind, on unbind (through the periodic pass) and every minute, so a rotated client password
 * reaches workflows within a minute at worst. Passwords never enter the workflow config or a job result: the config
 * stores the variable path only.
 */

/** The `mailAccounts` fields this module reads. */
export interface CredentialAccountRow {
  id?: string | number;
  email?: string;
  userId?: string | number;
  tokens?: { password?: string } | null;
}

interface MailAccountRepositoryLike {
  find(args?: Record<string, unknown>): Promise<CredentialAccountRow[]>;
}

export interface CredentialDatabaseLike {
  getRepository(name: string): MailAccountRepositoryLike;
}

/** The `this` the workflow engine binds to a `$system` function (`CustomFunction`). */
export interface WorkflowFunctionContext {
  execution?: { id?: string | number; workflowId?: string | number; workflowKey?: string };
  node?: { id?: string | number; key?: string };
}

type WorkflowFunction = (this: WorkflowFunctionContext) => unknown;

/** The only part of `@nocobase/plugin-workflow` this module touches. */
export interface WorkflowPluginLike {
  functions?: { register(name: string, fn: WorkflowFunction): void };
}

export interface TencentCredential {
  accountId: string;
  email: string;
  password: string;
}

export interface TencentCredentialManagerOptions {
  db: CredentialDatabaseLike;
  logger: ProviderLogger;
  getWorkflowPlugin: () => WorkflowPluginLike | undefined;
  /** `0` disables the periodic refresh; used by tests. */
  refreshIntervalMs?: number;
}

const DEFAULT_REFRESH_INTERVAL_MS = 60 * 1000;

export class TencentCredentialManager {
  private readonly db: CredentialDatabaseLike;

  private readonly logger: ProviderLogger;

  private readonly getWorkflowPlugin: () => WorkflowPluginLike | undefined;

  private readonly refreshIntervalMs: number;

  private credentials = new Map<string, TencentCredential>();

  /** Keys already handed to the workflow registry, which rejects a second registration of the same key. */
  private readonly registeredKeys = new Set<string>();

  private timer?: ReturnType<typeof setInterval>;

  constructor({
    db,
    logger,
    getWorkflowPlugin,
    refreshIntervalMs = DEFAULT_REFRESH_INTERVAL_MS,
  }: TencentCredentialManagerOptions) {
    this.db = db;
    this.logger = logger;
    this.getWorkflowPlugin = getWorkflowPlugin;
    this.refreshIntervalMs = refreshIntervalMs;
  }

  /** Loads the accounts once and keeps the map fresh afterwards. */
  async start() {
    await this.refresh();
    this.startRefreshTimer();
  }

  /**
   * Re-reads the bound accounts.
   *
   * An account that disappeared (unbound, deleted, password cleared) is dropped from the map while its variable key
   * stays registered: the workflow engine has no unregister, and the variable then resolves to `undefined`, which the
   * mailer node reports instead of sending with a stale password.
   */
  async refresh() {
    const rows = await this.db.getRepository('mailAccounts').find({
      filter: { type: PROVIDER_TYPE_TENCENT_EXMAIL },
      paginate: false,
    });

    const credentials = new Map<string, TencentCredential>();
    for (const row of rows) {
      const accountId = row?.id === undefined || row?.id === null ? '' : String(row.id);
      const email = `${row?.email ?? ''}`;
      const password = `${row?.tokens?.password ?? ''}`;
      if (!accountId || !email || !password) {
        continue;
      }
      credentials.set(accountId, { accountId, email, password });
    }

    this.credentials = credentials;
    this.registerFunctions();
    this.logger.info('Tencent Exmail workflow credentials loaded', {
      accounts: [...credentials.values()].map((credential) => credential.email),
    });
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private registerFunctions() {
    const functions = this.getWorkflowPlugin()?.functions;
    if (!functions) {
      return;
    }
    for (const credential of this.credentials.values()) {
      const key = credentialVariableKey(credential.accountId);
      if (this.registeredKeys.has(key)) {
        continue;
      }
      // A plain function: the engine binds `{ execution, node }` as `this`, which the audit entry below uses.
      const resolve = (context: WorkflowFunctionContext) => this.resolve(credential.accountId, context);
      try {
        functions.register(key, function registeredCredential(this: WorkflowFunctionContext) {
          return resolve(this);
        });
        this.registeredKeys.add(key);
      } catch (error) {
        // Re-registering throws on hosts whose registry forbids overrides; the first registration stays in charge.
        this.logger.warn('Tencent Exmail workflow variable could not be registered', {
          key,
          message: (error as Error)?.message,
        });
      }
    }
  }

  private resolve(accountId: string, context: WorkflowFunctionContext) {
    const credential = this.credentials.get(accountId);
    if (!credential) {
      this.logger.warn('Tencent Exmail workflow variable used for an account without credentials', { accountId });
      return undefined;
    }
    // Audit trail: who read which credential. The password itself is never logged.
    this.logger.info('Tencent Exmail password resolved for a workflow', {
      email: credential.email,
      accountId,
      workflowId: context?.execution?.workflowId,
      executionId: context?.execution?.id,
      nodeKey: context?.node?.key,
    });
    return credential.password;
  }

  private startRefreshTimer() {
    if (!this.refreshIntervalMs) {
      return;
    }
    this.timer = setInterval(() => {
      this.refresh().catch((error: unknown) => {
        this.logger.warn('Tencent Exmail workflow credentials refresh failed', {
          message: (error as Error)?.message,
        });
      });
    }, this.refreshIntervalMs);
    (this.timer as { unref?: () => void }).unref?.();
  }
}
