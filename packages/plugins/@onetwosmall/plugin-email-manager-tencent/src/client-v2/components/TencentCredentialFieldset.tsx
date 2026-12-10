/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Form, Input, Typography } from 'antd';
import { useTencentExmailTranslation } from '../locale';

const VARIABLE_HINT =
  'A workflow variable is allowed here, for example {{variable}}. Leave it empty to ignore this condition.';

/**
 * Config form of the credential node.
 *
 * Both conditions feed the `mailAccounts` query and may contain workflow variables (`{{$context.userId}}`), which the
 * node resolves before querying; an empty field does not constrain that column.
 */
export function TencentCredentialFieldset() {
  const { t } = useTencentExmailTranslation();

  return (
    <>
      <Form.Item name={['config', 'filter', 'userId']} label={t('User ID')} extra={t(VARIABLE_HINT)}>
        <Input placeholder="24 / {{$context.userId}}" />
      </Form.Item>
      <Form.Item name={['config', 'filter', 'email']} label={t('Mailbox address')} extra={t(VARIABLE_HINT)}>
        <Input placeholder="someone@example.com" />
      </Form.Item>
      <Typography.Paragraph type="secondary">
        {t(
          'The node takes the most recently updated mailbox that matches the conditions and outputs email, userId, password and smtp host/port/secure/user. Pick them from the output of this node in the mailer step.',
        )}
      </Typography.Paragraph>
    </>
  );
}
