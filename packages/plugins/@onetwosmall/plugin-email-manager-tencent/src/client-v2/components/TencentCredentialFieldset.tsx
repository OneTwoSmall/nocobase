/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, Form, Input, Typography } from 'antd';
import React from 'react';
import { useTencentExmailTranslation } from '../locale';

/** The workflow client module this form borrows the variable input from. */
const WORKFLOW_CLIENT_MODULE = '@nocobase/plugin-workflow/client-v2';

type SyncRequire = (id: string) => unknown;

interface VariableInputProps {
  placeholder?: string;
  value?: unknown;
  onChange?: (value: unknown) => void;
}

type VariableInputComponent = React.ComponentType<VariableInputProps>;

function isComponent(value: unknown): value is VariableInputComponent {
  return typeof value === 'function' || (typeof value === 'object' && value !== null);
}

/**
 * The synchronous RequireJS entry point.
 *
 * NocoBase exposes the loader as `window.requirejs`, which may be the require function itself or an object carrying it
 * (`{ requirejs, require, define }`), so both shapes are accepted.
 */
function getSyncRequire(): SyncRequire | undefined {
  const candidate = (globalThis as { requirejs?: unknown }).requirejs;
  if (typeof candidate === 'function') {
    return candidate as SyncRequire;
  }
  const inner = (candidate as { require?: unknown } | undefined)?.require;
  return typeof inner === 'function' ? (inner as SyncRequire) : undefined;
}

/**
 * Takes the workflow's variable input from the loaded workflow client module.
 *
 * Importing `@nocobase/plugin-workflow/client-v2` statically is not an option: the workflow plugin can be disabled, and
 * this bundle is resolved by RequireJS, which then fails to define the whole client plugin because one of its declared
 * dependencies was never defined. The module is looked up at runtime instead, the same way the node takes its base
 * instruction class.
 */
function resolveVariableInput(): VariableInputComponent | undefined {
  const requireSync = getSyncRequire();
  if (!requireSync) {
    return undefined;
  }
  try {
    const module = requireSync(WORKFLOW_CLIENT_MODULE) as { WorkflowVariableInput?: unknown } | undefined;
    return isComponent(module?.WorkflowVariableInput) ? module.WorkflowVariableInput : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One condition of the node: the workflow variable input (text with an inline variable picker, the same control the
 * calculation and condition nodes use) when it is available, a plain input otherwise. Either way the stored value is a
 * string that may contain `{{...}}`, which the server resolves before querying.
 */
function ConditionField({ onChange, placeholder, value }: VariableInputProps) {
  const VariableInput = React.useMemo(resolveVariableInput, []);

  if (VariableInput) {
    return <VariableInput value={value} onChange={onChange} placeholder={placeholder} />;
  }

  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  return <Input value={text} onChange={(event) => onChange?.(event.target.value)} placeholder={placeholder} />;
}

/**
 * Config form of the credential node.
 *
 * Both conditions feed the `mailAccounts` query and are either a constant or a workflow variable the server resolves
 * before querying; an empty condition does not constrain that column.
 */
export function TencentCredentialFieldset() {
  const { t } = useTencentExmailTranslation();

  return (
    <>
      <Form.Item
        name={['config', 'filter', 'userId']}
        label={t('User ID')}
        extra={t('Pick a variable such as the applicant of the current record, or type the user ID.')}
      >
        <ConditionField placeholder="24" />
      </Form.Item>
      <Form.Item
        name={['config', 'filter', 'email']}
        label={t('Mailbox address')}
        extra={t('Pick a variable or type the mailbox address.')}
      >
        <ConditionField placeholder="someone@example.com" />
      </Form.Item>

      <Alert
        type="info"
        showIcon
        message={t('How the mailbox is resolved')}
        description={
          <>
            <div>{t('Both conditions are applied together; a condition left empty is ignored.')}</div>
            <div>{t('The most recently updated mailbox that matches the conditions is used.')}</div>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {t('Outputs')}
              {': '}
              <Typography.Text code>email</Typography.Text> <Typography.Text code>userId</Typography.Text>{' '}
              <Typography.Text code>password</Typography.Text> <Typography.Text code>smtp.host</Typography.Text>{' '}
              <Typography.Text code>smtp.port</Typography.Text> <Typography.Text code>smtp.secure</Typography.Text>{' '}
              <Typography.Text code>smtp.user</Typography.Text>
            </Typography.Paragraph>
          </>
        }
      />
    </>
  );
}
