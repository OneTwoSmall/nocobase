/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { EnvVariableInput, useApp } from '@nocobase/client-v2';
import { Alert, Button, Divider, Form, Input, Space } from 'antd';
import React, { useState } from 'react';
import { useSmsSubmailTranslation } from './locale';

type TestResult = { type: 'success' | 'error'; text: string };

type ApiError = {
  message?: string;
  response?: { data?: { errors?: Array<{ message?: string }> } };
};

/**
 * Submail SMS provider settings. Field names live under `options.settings.*`, the shape
 * `SMSOTPVerification.getProvider()` renders (via `renderJsonTemplate`, so `{{ $env.X }}` works)
 * and passes to the provider constructor.
 *
 * The test block sends one real message with the values currently typed in the drawer (nothing is
 * persisted), which makes template / signature / credential problems visible before saving.
 */
export function SubmailSettings() {
  const { t } = useSmsSubmailTranslation();
  const app = useApp();
  const form = Form.useFormInstance();
  const [phone, setPhone] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  const onTest = async () => {
    setResult(null);
    setTesting(true);
    try {
      const settings = form.getFieldValue(['options', 'settings']) || {};
      const response = await app.apiClient.resource('smsSubmail').testSend({ values: { phone, settings } });
      const data = response?.data?.data || {};
      setResult({ type: 'success', text: t('Test message sent, code: {{code}}', { code: data.code }) });
    } catch (error) {
      const err = error as ApiError;
      setResult({
        type: 'error',
        text: err?.response?.data?.errors?.[0]?.message || err?.message || String(error),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <Form.Item
        name={['options', 'settings', 'appid']}
        label={t('App ID')}
        rules={[{ required: true, message: t('Please enter the app ID') }]}
      >
        <EnvVariableInput />
      </Form.Item>
      <Form.Item
        name={['options', 'settings', 'appkey']}
        label={t('App Key')}
        rules={[{ required: true, message: t('Please enter the app key') }]}
      >
        <EnvVariableInput password />
      </Form.Item>
      <Form.Item
        name={['options', 'settings', 'project']}
        label={t('Project ID')}
        rules={[{ required: true, message: t('Please enter the project ID') }]}
      >
        <EnvVariableInput />
      </Form.Item>
      <Form.Item name={['options', 'settings', 'endpoint']} label={t('Endpoint')}>
        <EnvVariableInput placeholder="https://api-v4.mysubmail.com/sms/xsend" />
      </Form.Item>

      <Divider orientation="left" style={{ margin: '8px 0 16px' }}>
        {t('Test send')}
      </Divider>
      <Form.Item extra={t('Sends one real SMS with the settings above, without saving.')}>
        <Space.Compact style={{ width: '100%' }}>
          <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder={t('Phone number')} />
          <Button onClick={onTest} loading={testing} disabled={!phone}>
            {t('Send test message')}
          </Button>
        </Space.Compact>
      </Form.Item>
      {result ? <Alert style={{ marginBottom: 16 }} type={result.type} showIcon message={result.text} /> : null}
    </>
  );
}

export default SubmailSettings;
