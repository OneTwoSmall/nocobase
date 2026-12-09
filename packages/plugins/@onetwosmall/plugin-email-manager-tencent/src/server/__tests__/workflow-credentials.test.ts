/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { credentialVariableKey } from '../../constants';
import type { CredentialAccountRow, WorkflowFunctionContext, WorkflowPluginLike } from '../workflow/credentials';
import { TencentCredentialManager } from '../workflow/credentials';

type WorkflowFunction = () => unknown;

/** The host registry rejects a second registration of the same key, exactly like `@nocobase/utils` `Registry`. */
function createWorkflowPlugin() {
  const registered = new Map<string, WorkflowFunction>();
  const plugin: WorkflowPluginLike = {
    functions: {
      register(name, fn) {
        if (registered.has(name)) {
          throw new Error(`this registry does not allow to override existing keys: "${name}"`);
        }
        registered.set(name, fn as WorkflowFunction);
      },
    },
  };
  return { plugin, registered };
}

function createLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

/** A database stub whose rows can change between refreshes. */
function createDb(getRows: () => CredentialAccountRow[]) {
  return {
    getRepository: vi.fn(() => ({
      find: vi.fn(async () => getRows()),
    })),
  };
}

function createManager(rows: CredentialAccountRow[], workflow: WorkflowPluginLike | undefined) {
  const logger = createLogger();
  const manager = new TencentCredentialManager({
    db: createDb(() => rows),
    logger,
    getWorkflowPlugin: () => workflow,
    refreshIntervalMs: 0,
  });
  return { manager, logger };
}

function requireFunction(registered: Map<string, WorkflowFunction>, key: string) {
  const resolve = registered.get(key);
  if (!resolve) {
    throw new Error(`the variable ${key} was not registered`);
  }
  return resolve;
}

const accounts: CredentialAccountRow[] = [
  { id: 11, email: 'a@corp.com', userId: 1, tokens: { password: 'secret-a' } },
  { id: 22, email: 'b@corp.com', userId: 2, tokens: { password: 'secret-b' } },
  { id: 33, email: 'c@corp.com', userId: 3, tokens: null },
];

describe('TencentCredentialManager', () => {
  it('registers one variable per account that has a password', async () => {
    const { plugin, registered } = createWorkflowPlugin();
    const { manager } = createManager(accounts, plugin);

    await manager.start();

    expect([...registered.keys()]).toEqual([credentialVariableKey(11), credentialVariableKey(22)]);
    expect(registered.has(credentialVariableKey(33))).toBe(false);
  });

  it('resolves the stored password and writes an audit entry without the secret', async () => {
    const { plugin, registered } = createWorkflowPlugin();
    const { manager, logger } = createManager(accounts, plugin);
    await manager.start();

    const context: WorkflowFunctionContext = { execution: { id: 501, workflowId: 77 }, node: { key: 'mailer' } };
    const password = requireFunction(registered, credentialVariableKey(11)).call(context);

    expect(password).toBe('secret-a');
    expect(logger.info).toHaveBeenCalledWith(
      'Tencent Exmail password resolved for a workflow',
      expect.objectContaining({ email: 'a@corp.com', executionId: 501, workflowId: 77, nodeKey: 'mailer' }),
    );
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('secret-a');
  });

  it('resolves to undefined once the account is gone, keeping its key registered', async () => {
    const { plugin, registered } = createWorkflowPlugin();
    let rows = [...accounts];
    const logger = createLogger();
    const manager = new TencentCredentialManager({
      db: createDb(() => rows),
      logger,
      getWorkflowPlugin: () => plugin,
      refreshIntervalMs: 0,
    });
    await manager.start();

    // The mailbox was unbound: the next pass no longer sees it.
    rows = [accounts[1]];
    await manager.refresh();

    expect(registered.has(credentialVariableKey(11))).toBe(true);
    expect(requireFunction(registered, credentialVariableKey(11)).call({})).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      'Tencent Exmail workflow variable used for an account without credentials',
      expect.objectContaining({ accountId: '11' }),
    );
  });

  it('keeps working when the workflow plugin is disabled', async () => {
    const { manager } = createManager(accounts, undefined);

    await expect(manager.start()).resolves.toBeUndefined();
  });

  it('does not re-register keys on a refresh, and picks up a newly bound account', async () => {
    const { plugin, registered } = createWorkflowPlugin();
    const rows = [...accounts];
    const manager = new TencentCredentialManager({
      db: createDb(() => rows),
      logger: createLogger(),
      getWorkflowPlugin: () => plugin,
      refreshIntervalMs: 0,
    });

    await manager.start();
    rows.push({ id: 44, email: 'd@corp.com', userId: 4, tokens: { password: 'secret-d' } });
    await manager.refresh();

    expect([...registered.keys()]).toEqual([
      credentialVariableKey(11),
      credentialVariableKey(22),
      credentialVariableKey(44),
    ]);
  });
});
