/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { credentialVariableKey } from './constants';

/** Account row as `tencentExmail:list` returns it: `toPublicAccount` strips the stored credentials. */
interface AccountRow {
  id?: string | number;
  email?: string;
}

/** The workflow client plugin, reduced to the registry this module writes into. */
interface WorkflowClientPluginLike {
  registerSystemVariable?(option: { key: string; value?: string; label: string }): void;
}

export interface WorkflowVariableAppLike {
  pm: { get(name: string): unknown };
  apiClient: { resource(name: string): { list(): Promise<unknown> } };
}

/**
 * - `registered`: at least one variable reached the picker.
 * - `no-plugin`: the workflow client plugin is not available (not enabled, or still loading).
 * - `no-accounts`: the workflow plugin is there, but the user has no bound mailbox.
 * - `failed`: listing the mailboxes failed.
 */
export type WorkflowVariableStatus = 'registered' | 'no-plugin' | 'no-accounts' | 'failed';

export interface WorkflowVariableResult {
  status: WorkflowVariableStatus;
  /** Variable keys that reached the picker. */
  keys: string[];
  error?: string;
}

export interface WorkflowVariableOptions {
  app: WorkflowVariableAppLike;
  /** Translates through the bundle this plugin registered for the current language. */
  t: (key: string) => string;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
  /** Client plugins load in an unspecified order, so a missing workflow plugin is polled for. */
  attempts?: number;
  retryDelayMs?: number;
}

const DEFAULT_ATTEMPTS = 10;
const DEFAULT_RETRY_DELAY_MS = 500;

/**
 * Pulls the account rows out of the response.
 *
 * The resource client, the API's data wrapping and the action's own `{ data }` body nest the array up to three levels
 * deep (`{ data: { data: { data: [...] } } }`), and the depth differs between the two client runtimes. Unwrapping
 * `data` until an array appears keeps both working; anything else yields no accounts instead of a broken picker.
 */
export function extractAccounts(response: unknown): AccountRow[] {
  let value: unknown = response;
  for (let depth = 0; depth < 4; depth += 1) {
    if (Array.isArray(value)) {
      return value as AccountRow[];
    }
    if (!value || typeof value !== 'object' || !('data' in value)) {
      break;
    }
    value = (value as { data?: unknown }).data;
  }
  return Array.isArray(value) ? (value as AccountRow[]) : [];
}

function delay(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function attemptRegistration({ app, t, logger }: WorkflowVariableOptions): Promise<WorkflowVariableResult> {
  const workflow = app.pm.get('workflow') as WorkflowClientPluginLike | undefined;
  if (!workflow?.registerSystemVariable) {
    return { status: 'no-plugin', keys: [] };
  }

  let accounts: AccountRow[] = [];
  try {
    accounts = extractAccounts(await app.apiClient.resource('tencentExmail').list());
  } catch (error) {
    logger?.warn('Tencent Exmail accounts could not be listed for the workflow variables', {
      message: (error as Error)?.message,
    });
    return { status: 'failed', keys: [], error: (error as Error)?.message };
  }

  const keys: string[] = [];
  for (const account of accounts) {
    if (account?.id === undefined || account?.id === null || !account.email) {
      continue;
    }
    const key = credentialVariableKey(account.id);
    try {
      workflow.registerSystemVariable({
        key,
        value: key,
        label: `${t('Tencent Exmail')} · ${account.email} · ${t('Client specific password')}`,
      });
      keys.push(key);
    } catch (error) {
      // Both client runtimes load this module: the second one meets a registry that forbids overriding a key.
      if (`${(error as Error)?.message}`.includes('override')) {
        keys.push(key);
        continue;
      }
      logger?.warn('Tencent Exmail workflow variable could not be registered', {
        key,
        message: (error as Error)?.message,
      });
    }
  }

  return { status: keys.length > 0 ? 'registered' : 'no-accounts', keys };
}

/**
 * Adds one workflow `$system` variable per bound mailbox, so the mailer node's password field can reference the stored
 * client specific password instead of holding a copy of it.
 *
 * The variable is listed under "System variables" as `Tencent Exmail · <email> · Client specific password`. Selecting it
 * stores `{{$system.<key>}}` in the node config; only the server holds the value (see
 * `server/workflow/credentials.ts`).
 *
 * Options are plain strings because the two client runtimes render them differently: v1 builds a cascader and needs
 * `value` as the path segment, v2 derives the path from `key`.
 *
 * A missing workflow plugin is retried: plugin load order is not guaranteed, and a workflow plugin that appears later
 * would otherwise never see the variables.
 */
export async function registerWorkflowCredentialVariables(
  options: WorkflowVariableOptions,
): Promise<WorkflowVariableResult> {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  let result = await attemptRegistration(options);
  for (let attempt = 1; attempt < attempts; attempt += 1) {
    if (result.status === 'registered' || result.status === 'no-accounts') {
      return result;
    }
    await delay(options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS);
    result = await attemptRegistration(options);
  }
  return result;
}
