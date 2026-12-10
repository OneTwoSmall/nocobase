/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { render, screen } from '@testing-library/react';
import { Form } from 'antd';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../locale', () => ({
  useTencentExmailTranslation: () => ({ t: (key: string) => key }),
}));

import { TencentCredentialFieldset } from '../components/TencentCredentialFieldset';

const WORKFLOW_CLIENT_MODULE = '@nocobase/plugin-workflow/client-v2';

function MockVariableInput({ placeholder, value }: { placeholder?: string; value?: unknown }) {
  return (
    <div
      data-testid="workflow-variable-input"
      data-placeholder={placeholder}
      data-value={value == null ? '' : String(value)}
    />
  );
}

/** Mirrors the real loader shape NocoBase exposes: `window.requirejs` is `{ requirejs, require, define }`. */
function useRequireJs(moduleValue: unknown) {
  (globalThis as { requirejs?: unknown }).requirejs = {
    require: (id: string) => {
      if (id !== WORKFLOW_CLIENT_MODULE) {
        throw new Error(`Module name "${id}" has not been loaded yet`);
      }
      if (moduleValue instanceof Error) {
        throw moduleValue;
      }
      return moduleValue;
    },
  };
}

function dropRequireJs() {
  delete (globalThis as { requirejs?: unknown }).requirejs;
}

afterEach(dropRequireJs);

describe('TencentCredentialFieldset', () => {
  it('edits both conditions with the workflow variable input and reads them from config.filter', () => {
    useRequireJs({ WorkflowVariableInput: MockVariableInput });

    render(
      <Form initialValues={{ config: { filter: { userId: '24', email: 'yueguohui@feilihua.com' } } }}>
        <TencentCredentialFieldset />
      </Form>,
    );

    const [userIdInput, emailInput] = screen.getAllByTestId('workflow-variable-input');

    // The form items are bound to config.filter.userId / config.filter.email, so the values reach the node config.
    expect(userIdInput.dataset.value).toBe('24');
    expect(emailInput.dataset.value).toBe('yueguohui@feilihua.com');
    expect(userIdInput.dataset.placeholder).toBe('24');
    expect(emailInput.dataset.placeholder).toBe('someone@example.com');
  });

  it('leaves an untouched condition empty instead of writing a default value', () => {
    useRequireJs({ WorkflowVariableInput: MockVariableInput });

    render(
      <Form>
        <TencentCredentialFieldset />
      </Form>,
    );

    for (const input of screen.getAllByTestId('workflow-variable-input')) {
      expect(input.dataset.value).toBe('');
    }
  });

  it('also accepts a loader that is the require function itself', () => {
    (globalThis as { requirejs?: unknown }).requirejs = (id: string) =>
      id === WORKFLOW_CLIENT_MODULE ? { WorkflowVariableInput: MockVariableInput } : undefined;

    render(
      <Form>
        <TencentCredentialFieldset />
      </Form>,
    );

    expect(screen.getAllByTestId('workflow-variable-input')).toHaveLength(2);
  });

  it('falls back to a plain input when the workflow client module is not loaded', () => {
    dropRequireJs();

    render(
      <Form initialValues={{ config: { filter: { email: 'yueguohui@feilihua.com' } } }}>
        <TencentCredentialFieldset />
      </Form>,
    );

    expect(screen.queryAllByTestId('workflow-variable-input')).toHaveLength(0);
    expect(screen.getByPlaceholderText('someone@example.com')).toHaveProperty('value', 'yueguohui@feilihua.com');
    expect(screen.getByPlaceholderText('24')).toHaveProperty('value', '');
  });

  it('falls back to a plain input when the module lookup throws', () => {
    useRequireJs(new Error('Module name "@nocobase/plugin-workflow/client-v2" has not been loaded yet'));

    render(
      <Form>
        <TencentCredentialFieldset />
      </Form>,
    );

    expect(screen.queryAllByTestId('workflow-variable-input')).toHaveLength(0);
    expect(screen.getByPlaceholderText('24')).toBeTruthy();
  });

  it('documents the matching rule and the output fields', () => {
    render(
      <Form>
        <TencentCredentialFieldset />
      </Form>,
    );

    const alert = screen.getByText('How the mailbox is resolved').closest('.ant-alert') as HTMLElement | null;
    const text = alert?.textContent ?? '';

    expect(text).toContain('Both conditions are applied together; a condition left empty is ignored.');
    expect(text).toContain('The most recently updated mailbox that matches the conditions is used.');
    expect(text).toContain('Outputs');
    for (const field of ['email', 'userId', 'password', 'smtp.host', 'smtp.port', 'smtp.secure', 'smtp.user']) {
      expect(text).toContain(field);
    }
  });
});
