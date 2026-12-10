/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { createTencentExmailCredentialInstruction } from '../workflow/credential-instruction';

const rows = [
  {
    id: 401,
    email: 'someone@corp.com',
    userId: 24,
    tokens: { password: 'secret-value' },
    config: { servers: { smtp: { host: 'smtp.corp.com', port: 587, secure: false } } },
  },
];

function createDeps(accounts = rows) {
  const find = vi.fn(async () => accounts);
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    db: { getRepository: vi.fn(() => ({ find })) },
    logger,
    find,
  };
}

function createProcessor(parsedFilter: unknown = {}) {
  return {
    execution: { id: 9001, workflowId: 77 },
    getParsedValue: vi.fn(() => parsedFilter),
  };
}

describe('TencentExmailCredentialInstruction', () => {
  it('queries the mailbox by the resolved conditions and returns its credentials', async () => {
    const deps = createDeps();
    const Instruction = createTencentExmailCredentialInstruction(deps);
    const instruction = new Instruction();

    const result = await instruction.run(
      { id: 5, config: { filter: { userId: '{{$context.userId}}', email: '' } } },
      null,
      createProcessor({ userId: 24 }),
    );

    expect(deps.find).toHaveBeenCalledWith({
      filter: { type: 'tencent-exmail', userId: 24 },
      sort: ['-updatedAt'],
      limit: 1,
    });
    expect(result).toEqual({
      status: 1,
      result: {
        email: 'someone@corp.com',
        userId: 24,
        password: 'secret-value',
        smtp: { host: 'smtp.corp.com', port: 587, secure: false, user: 'someone@corp.com' },
      },
    });
  });

  it('exposes the password as a node output variable', async () => {
    const deps = createDeps();
    const Instruction = createTencentExmailCredentialInstruction(deps);
    const instruction = new Instruction();

    const result = await instruction.run({ id: 5, config: {} }, null, createProcessor({}));

    expect(result).toMatchObject({ result: { password: 'secret-value' } });
    expect(deps.logger.info).toHaveBeenCalledWith(
      'Tencent Exmail credential resolved for a workflow',
      expect.objectContaining({ email: 'someone@corp.com', executionId: 9001, workflowId: 77 }),
    );
  });

  it('fails with a readable message when no mailbox matches', async () => {
    const deps = createDeps([]);
    const Instruction = createTencentExmailCredentialInstruction(deps);
    const instruction = new Instruction();

    const result = await instruction.run({ id: 5, config: {} }, null, createProcessor({ userId: 999 }));

    expect(result).toMatchObject({
      status: -1,
      result: { filter: { type: 'tencent-exmail', userId: 999 } },
    });
  });

  it('ignores blank conditions so an unfiltered node takes the newest mailbox', async () => {
    const deps = createDeps();
    const Instruction = createTencentExmailCredentialInstruction(deps);
    const instruction = new Instruction();

    await instruction.run({ id: 5, config: {} }, null, createProcessor({ userId: '  ', email: '' }));

    expect(deps.find).toHaveBeenCalledWith({ filter: { type: 'tencent-exmail' }, sort: ['-updatedAt'], limit: 1 });
  });
});
