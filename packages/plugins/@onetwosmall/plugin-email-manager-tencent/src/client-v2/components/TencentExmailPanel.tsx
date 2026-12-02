/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client-v2';
import { Alert, Button, Card, Form, Input, Typography, message } from 'antd';
import React, { useState } from 'react';
import { useTencentExmailTranslation } from '../locale';

type BindValues = { email: string; password: string };

type ApiError = { message?: string; response?: { data?: { errors?: Array<{ message?: string }> } } };

function toErrorMessage(error: unknown) {
  const apiError = error as ApiError;
  return apiError?.response?.data?.errors?.[0]?.message || apiError?.message || String(error);
}

/**
 * Binds Tencent Exmail mailboxes of the current user.
 *
 * This is the binding form only. The host's "Email settings" popup already lists every bound account - its own
 * "关联邮箱" table - together with the sync and unbind actions, so listing them again here would show the same rows
 * twice and leave two places to keep in sync. Accounts bound here appear in that table.
 */
export function TencentExmailPanel() {
  const { t } = useTencentExmailTranslation();
  const app = useApp();
  const [form] = Form.useForm<BindValues>();
  const [binding, setBinding] = useState(false);

  const onBind = async (values: BindValues) => {
    setBinding(true);
    try {
      await app.apiClient.resource('tencentExmail').create({ values });
      message.success(t('Bound successfully'));
      form.resetFields();
    } catch (error) {
      message.error(toErrorMessage(error));
    } finally {
      setBinding(false);
    }
  };

  return (
    <Card bordered={false} style={{ marginTop: 16 }}>
      <Typography.Title level={5} style={{ marginTop: 0 }}>
        {t('Bind a Tencent Exmail mailbox')}
      </Typography.Title>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t(
          'Generate a client specific password in the Tencent Exmail admin console (Settings - Security - Client specific password) and make sure IMAP/SMTP is enabled for the account.',
        )}
      />
      <Form form={form} layout="vertical" onFinish={onBind} style={{ maxWidth: 480 }}>
        <Form.Item
          name="email"
          label={t('Email address')}
          rules={[
            { required: true, message: t('Please enter a valid email address') },
            { type: 'email', message: t('Please enter a valid email address') },
          ]}
        >
          <Input autoComplete="username" placeholder="name@example.com" aria-label={t('Email address')} />
        </Form.Item>
        <Form.Item
          name="password"
          label={t('Client specific password')}
          rules={[{ required: true, message: t('Please enter the client specific password') }]}
        >
          <Input.Password autoComplete="current-password" aria-label={t('Client specific password')} />
        </Form.Item>
        <Form.Item>
          <Button type="primary" htmlType="submit" loading={binding}>
            {t('Bind')}
          </Button>
        </Form.Item>
      </Form>
    </Card>
  );
}

export default TencentExmailPanel;
