/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';

import { buildCredentialVariables, registerWorkflowCredentialNode } from '../workflow-credential';

const TRANSLATIONS: Record<string, string> = {
  'Tencent Exmail credential': '腾讯邮箱凭据',
  Password: '密码',
  'Mailbox address': '邮箱地址',
  'User ID': '用户 ID',
};

const t = (key: string) => TRANSLATIONS[key] ?? key;

const OUTPUT_VALUES = ['password', 'email', 'userId', 'smtp.host', 'smtp.port', 'smtp.secure', 'smtp.user'];

const OUTPUT_LABELS = ['密码', '邮箱地址', '用户 ID', 'SMTP host', 'SMTP port', 'SMTP secure', 'SMTP user'];

describe('buildCredentialVariables', () => {
  it('labels the leaves with the bare field name and keeps the node title on the parent', () => {
    const option = buildCredentialVariables({ key: 'm26psl7l9jj', title: '腾讯邮箱凭据', t });

    expect(option.value).toBe('m26psl7l9jj');
    // The picker shows this title in the column on the left, so the leaves must not repeat it.
    expect(option.label).toBe('腾讯邮箱凭据');
    expect(option.children.map((child) => child.label)).toEqual(OUTPUT_LABELS);
    for (const child of option.children) {
      expect(child.label).not.toContain('腾讯邮箱凭据');
    }
  });

  it('keeps the field names a mailer node picks from', () => {
    expect(buildCredentialVariables({ key: 'k', t }).children.map((child) => child.value)).toEqual(OUTPUT_VALUES);
  });
});

describe('registerWorkflowCredentialNode', () => {
  class BaseInstruction {}

  async function register() {
    const registered: { type?: string; instruction?: new () => object } = {};
    const workflow = {
      instructions: { get: () => new BaseInstruction() },
      registerInstruction(type: string, instruction: new () => object) {
        registered.type = type;
        registered.instruction = instruction;
      },
    };
    const app = { pm: { get: () => workflow } };
    const result = await registerWorkflowCredentialNode({ app, t });

    return { registered, status: result.status };
  }

  it('registers the node with the short title and bare variable labels', async () => {
    const { registered, status } = await register();

    expect(status).toBe('registered');
    expect(registered.type).toBe('tencentExmailCredential');
    expect(registered.instruction).toBeTypeOf('function');

    const instance = new (registered.instruction as new () => object)() as unknown as {
      title: string;
      useVariables(args: { key: string; title?: string }): { children: Array<{ value: string; label: string }> };
    };
    expect(instance.title).toBe('腾讯邮箱凭据');

    const variables = instance.useVariables({ key: 'm26psl7l9jj', title: '腾讯邮箱凭据' });
    expect(variables.children.map((child) => child.label)).toEqual(OUTPUT_LABELS);
  });
});
