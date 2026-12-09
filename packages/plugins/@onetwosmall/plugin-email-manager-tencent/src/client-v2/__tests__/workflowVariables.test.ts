/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { WorkflowVariableAppLike } from '../../workflow-variables';
import { extractAccounts, registerWorkflowCredentialVariables } from '../../workflow-variables';

const t = (key: string) => key;

function createApp({
  accounts,
  onList,
}: {
  accounts: Array<{ id?: string | number; email?: string }>;
  onList?: () => Promise<unknown>;
}) {
  const registerSystemVariable = vi.fn();
  const app = {
    pm: { get: vi.fn(() => ({ registerSystemVariable })) },
    apiClient: {
      resource: vi.fn(() => ({
        list: vi.fn(onList ?? (async () => ({ data: accounts }))),
      })),
    },
  } satisfies WorkflowVariableAppLike;
  return { app, registerSystemVariable };
}

describe('extractAccounts', () => {
  it('unwraps the nested data the client receives', () => {
    const rows = [{ id: 1, email: 'a@corp.com' }];

    // The real shape on NocoBase 2.2: resource client + data wrapping + the action body.
    expect(extractAccounts({ data: { data: { data: rows } } })).toEqual(rows);
    expect(extractAccounts({ data: { data: rows } })).toEqual(rows);
    expect(extractAccounts({ data: rows })).toEqual(rows);
    expect(extractAccounts(rows)).toEqual(rows);
  });

  it('returns no accounts for an unexpected shape', () => {
    expect(extractAccounts({ data: { message: 'ok' } })).toEqual([]);
    expect(extractAccounts(undefined)).toEqual([]);
    expect(extractAccounts('nope')).toEqual([]);
  });
});

describe('registerWorkflowCredentialVariables', () => {
  it('registers one variable per bound mailbox, labelled with its address', async () => {
    const { app, registerSystemVariable } = createApp({ accounts: [{ id: 401, email: 'you@example.com' }] });

    const result = await registerWorkflowCredentialVariables({ app, t });

    expect(result).toEqual({ status: 'registered', keys: ['txmail_401_password'] });
    expect(registerSystemVariable).toHaveBeenCalledWith({
      key: 'txmail_401_password',
      value: 'txmail_401_password',
      label: 'Tencent Exmail · you@example.com · Client specific password',
    });
  });

  it('skips accounts the binding action returns without an id or address', async () => {
    const { app, registerSystemVariable } = createApp({ accounts: [{ id: 1 }, { email: 'a@corp.com' }] });

    const result = await registerWorkflowCredentialVariables({ app, t });

    expect(result.status).toBe('no-accounts');
    expect(registerSystemVariable).not.toHaveBeenCalled();
  });

  it('reports a missing workflow plugin instead of throwing', async () => {
    const app = {
      pm: { get: vi.fn(() => undefined) },
      apiClient: { resource: vi.fn() },
    } satisfies WorkflowVariableAppLike;

    const result = await registerWorkflowCredentialVariables({ app, t, attempts: 1 });

    expect(result.status).toBe('no-plugin');
    expect(app.apiClient.resource).not.toHaveBeenCalled();
  });

  it('waits for a workflow plugin that loads after this one', async () => {
    const registerSystemVariable = vi.fn();
    const app = {
      pm: {
        get: vi.fn().mockReturnValueOnce(undefined).mockReturnValue({ registerSystemVariable }),
      },
      apiClient: {
        resource: vi.fn(() => ({ list: async () => ({ data: [{ id: 7, email: 'a@corp.com' }] }) })),
      },
    } satisfies WorkflowVariableAppLike;

    const result = await registerWorkflowCredentialVariables({ app, t, attempts: 2, retryDelayMs: 0 });

    expect(result).toEqual({ status: 'registered', keys: ['txmail_7_password'] });
    expect(registerSystemVariable).toHaveBeenCalledTimes(1);
  });

  it('counts a key a second client runtime already registered as registered', async () => {
    const { app, registerSystemVariable } = createApp({ accounts: [{ id: 1, email: 'a@corp.com' }] });
    registerSystemVariable.mockImplementation(() => {
      throw new Error('this registry does not allow to override existing keys: "txmail_1_password"');
    });
    const logger = { warn: vi.fn() };

    const result = await registerWorkflowCredentialVariables({ app, t, logger });

    expect(result).toEqual({ status: 'registered', keys: ['txmail_1_password'] });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reports a listing failure and keeps the client usable', async () => {
    const { app, registerSystemVariable } = createApp({
      accounts: [],
      onList: async () => {
        throw new Error('network down');
      },
    });
    const logger = { warn: vi.fn() };

    const result = await registerWorkflowCredentialVariables({ app, t, logger, attempts: 1 });

    expect(result.status).toBe('failed');
    expect(registerSystemVariable).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      'Tencent Exmail accounts could not be listed for the workflow variables',
      expect.objectContaining({ message: 'network down' }),
    );
  });
});
