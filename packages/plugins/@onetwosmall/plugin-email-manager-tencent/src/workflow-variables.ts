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

export interface WorkflowVariableOptions {
  app: WorkflowVariableAppLike;
  /** Translates through the bundle this plugin registered for the current language. */
  t: (key: string) => string;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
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
 * `value` as the path segment, v2 derives the path from `key`. Registering into a runtime that lacks the workflow
 * plugin (or already has the key) is skipped silently - the feature is optional.
 */
export async function registerWorkflowCredentialVariables({ app, t, logger }: WorkflowVariableOptions) {
  const workflow = app.pm.get('workflow') as WorkflowClientPluginLike | undefined;
  if (!workflow?.registerSystemVariable) {
    return;
  }

  let accounts: AccountRow[] = [];
  try {
    const response = (await app.apiClient.resource('tencentExmail').list()) as { data?: AccountRow[] };
    accounts = Array.isArray(response?.data) ? response.data : [];
  } catch (error) {
    logger?.warn('Tencent Exmail accounts could not be listed for the workflow variables', {
      message: (error as Error)?.message,
    });
    return;
  }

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
    } catch (error) {
      // Both client runtimes load this module: the second one meets a registry that forbids overriding a key.
      if (!`${(error as Error)?.message}`.includes('override')) {
        logger?.warn('Tencent Exmail workflow variable could not be registered', {
          key,
          message: (error as Error)?.message,
        });
      }
    }
  }
}
