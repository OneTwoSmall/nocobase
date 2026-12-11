/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { VerifierSelect } from '@nocobase/plugin-verification/client-v2';
import { Alert, Checkbox, Form, Input, Radio, Typography } from 'antd';
import React from 'react';
import { VERIFICATION_SCENE } from '../../constants';
import SendLimitEditor from '../components/SendLimitEditor';
import { useAuthBasicEnhancementTranslation } from '../locale';

const CHANNEL_NONE = 'none';
const CHANNEL_SMS = 'sms';
const CHANNEL_EMAIL = 'email';

function getTargetField(channel?: string) {
  if (channel === CHANNEL_SMS) {
    return 'phone';
  }
  if (channel === CHANNEL_EMAIL) {
    return 'email';
  }
  return '—';
}

/**
 * Admin settings of the "Basic (with verification)" auth type.
 *
 * Verification is deliberately a single-channel choice: one verifier, one code row. The two scene
 * switches only take effect while a channel is selected; picking "Disabled" keeps the stored values
 * but greys them out, so switching back restores the previous setup.
 *
 * Sign-up fields are not configured here — the form reuses the authenticator's `signupForm` (set via
 * the API or by switching this authenticator to Basic first) and always renders the verification
 * target, so a missing configuration cannot break the flow.
 */
export default function BasicEnhancementAdminSettings() {
  const { t } = useAuthBasicEnhancementTranslation();
  const form = Form.useFormInstance();
  const channel: string = Form.useWatch(['options', 'public', 'verification', 'channel'], form) || CHANNEL_NONE;
  const signupForm: Array<{ field: string; show?: boolean }> =
    Form.useWatch(['options', 'public', 'signupForm'], form) || [];
  const active = channel !== CHANNEL_NONE;
  const targetField = getTargetField(channel);
  const targetShown = signupForm.some((item) => item.field === targetField && item.show);

  return (
    <>
      <SendLimitEditor />
      <Typography.Title level={5} style={{ marginTop: 0 }}>
        {t('Verification')}
      </Typography.Title>
      <Alert
        style={{ marginBottom: 16 }}
        type="info"
        showIcon
        message={t('A single verification channel is active at a time. Choose SMS, Email, or disable verification.')}
      />

      <Form.Item
        name={['options', 'public', 'allowSignUp']}
        label={t('Allow to sign up')}
        valuePropName="checked"
        initialValue
      >
        <Checkbox />
      </Form.Item>

      <Form.Item
        name={['options', 'public', 'verification', 'channel']}
        label={t('Verification channel')}
        initialValue={CHANNEL_NONE}
      >
        <Radio.Group
          options={[
            { label: t('Disabled'), value: CHANNEL_NONE },
            { label: t('SMS'), value: CHANNEL_SMS },
            { label: t('Email'), value: CHANNEL_EMAIL },
          ]}
        />
      </Form.Item>

      <Form.Item
        name={['options', 'public', 'verification', 'signUp', 'enabled']}
        label={t('Verify on sign-up')}
        valuePropName="checked"
      >
        <Checkbox disabled={!active} />
      </Form.Item>
      <Form.Item
        name={['options', 'public', 'verification', 'signIn', 'enabled']}
        label={t('Verify on sign-in')}
        valuePropName="checked"
      >
        <Checkbox disabled={!active} />
      </Form.Item>

      <Form.Item
        name={['options', 'public', 'verification', 'verifier']}
        label={t('Verifier')}
        rules={active ? [{ required: true, message: t('Please select a verifier') }] : []}
      >
        <VerifierSelect scene={VERIFICATION_SCENE} disabled={!active} />
      </Form.Item>

      <Form.Item label={t('Target field')}>
        <Input readOnly value={targetField} />
      </Form.Item>

      {!active || targetShown ? null : (
        <Alert
          style={{ marginBottom: 16 }}
          type="info"
          showIcon
          message={t(
            'The sign-up form does not include the {{field}} field; it will be rendered automatically on the sign-up page.',
            { field: targetField },
          )}
        />
      )}

      {channel === CHANNEL_EMAIL ? (
        <Alert
          style={{ marginBottom: 16 }}
          type="warning"
          showIcon
          message={t('The email channel is provided by a separate plugin. Enable it before selecting Email.')}
        />
      ) : null}
    </>
  );
}
