/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { EnvVariableInput } from '@nocobase/client-v2';
import { Form } from 'antd';
import React from 'react';
import { useSmsSubmailTranslation } from './locale';

/**
 * Submail SMS provider settings. Field names live under `options.settings.*`, the shape
 * `SMSOTPVerification.getProvider()` renders (via `renderJsonTemplate`, so `{{ $env.X }}` works)
 * and passes to the provider constructor.
 */
export function SubmailSettings() {
  const { t } = useSmsSubmailTranslation();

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
    </>
  );
}

export default SubmailSettings;
