/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { registerWorkflowCredentialVariables, type WorkflowVariableAppLike } from '../../workflow-variables';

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

const t = (key: string) => key;

describe('registerWorkflowCredentialVariables', () => {
  it('registers one variable per bound mailbox, labelled with its address', async () => {
    const { app, registerSystemVariable } = createApp({ accounts: [{ id: 401, email: 'yueguohui@feilihua.com' }] });

    await registerWorkflowCredentialVariables({ app, t });

    expect(registerSystemVariable).toHaveBeenCalledWith({
      key: 'txmail_401_password',
      value: 'txmail_401_password',
      label: 'Tencent Exmail · yueguohui@feilihua.com · Client specific password',
    });
  });

  it('skips accounts the binding action returns without an id or address', async () => {
    const { app, registerSystemVariable } = createApp({ accounts: [{ id: 1 }, { email: 'a@corp.com' }] });

    await registerWorkflowCredentialVariables({ app, t });

    expect(registerSystemVariable).not.toHaveBeenCalled();
  });

  it('does nothing when the workflow plugin is not enabled', async () => {
    const app = {
      pm: { get: vi.fn(() => undefined) },
      apiClient: { resource: vi.fn() },
    } satisfies WorkflowVariableAppLike;

    await expect(registerWorkflowCredentialVariables({ app, t })).resolves.toBeUndefined();
    expect(app.apiClient.resource).not.toHaveBeenCalled();
  });

  it('ignores a key a second client runtime already registered', async () => {
    const { app, registerSystemVariable } = createApp({ accounts: [{ id: 1, email: 'a@corp.com' }] });
    registerSystemVariable.mockImplementation(() => {
      throw new Error('this registry does not allow to override existing keys: "txmail_1_password"');
    });
    const logger = { warn: vi.fn() };

    await expect(registerWorkflowCredentialVariables({ app, t, logger })).resolves.toBeUndefined();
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

    await registerWorkflowCredentialVariables({ app, t, logger });

    expect(registerSystemVariable).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      'Tencent Exmail accounts could not be listed for the workflow variables',
      expect.objectContaining({ message: 'network down' }),
    );
  });
});
