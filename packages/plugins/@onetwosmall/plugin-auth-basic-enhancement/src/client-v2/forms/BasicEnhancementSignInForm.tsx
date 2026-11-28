/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client-v2';
import { type Authenticator, useRedirect } from '@nocobase/plugin-auth/client-v2';
import { Alert, Button, Form, Input, Typography } from 'antd';
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { VerificationCodeInput } from '../components/VerificationCodeInput';
import { useAuthBasicEnhancementTranslation } from '../locale';
import { getClientVerificationOptions } from '../verification';

type SignInResponse = {
  token?: string;
  verificationRequired?: boolean;
  ticket?: string;
  channel?: { key: string; title: string; maskedTarget: string };
};

type SignInFormValues = {
  account?: string;
  password?: string;
  code?: string;
};

/**
 * Two-step sign-in for the "Basic (with verification)" auth type.
 *
 * Step 1 sends account + password. When the server answers `verificationRequired` it hands back a
 * short-lived ticket instead of a token; the form then reveals the code field and sends one code
 * automatically. Step 2 re-submits account + password + ticket + code, and only then is the token
 * issued.
 */
export default function BasicEnhancementSignInForm({ authenticator }: { authenticator: Authenticator }) {
  const app = useApp();
  const redirect = useRedirect();
  const { t } = useAuthBasicEnhancementTranslation();
  const [form] = Form.useForm<SignInFormValues>();
  const [errorMessage, setErrorMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [verification, setVerification] = useState<{ ticket: string; title: string; maskedTarget: string } | null>(
    null,
  );

  const allowSignUp = !!authenticator?.options?.allowSignUp;
  const showForgotPassword = !!authenticator?.options?.enableResetPassword;
  const options = useMemo(
    () => getClientVerificationOptions(authenticator?.options as Record<string, unknown>),
    [authenticator],
  );

  const finishSignIn = async () => {
    await app.apiClient.request({ url: '/auth:check', skipAuth: true, skipNotify: true }).catch(() => undefined);
    redirect();
  };

  const submit = async (values: SignInFormValues) => {
    setErrorMessage('');
    setLoading(true);
    try {
      const payload = verification ? { ...values, ticket: verification.ticket } : values;
      const response = await app.apiClient.auth.signIn(payload, authenticator.name);
      const data = (response?.data?.data || {}) as SignInResponse;
      if (data.verificationRequired && data.ticket) {
        setVerification({
          ticket: data.ticket,
          title: data.channel?.title || '',
          maskedTarget: data.channel?.maskedTarget || '',
        });
        form.setFieldValue('code', '');
        return;
      }
      await finishSignIn();
    } catch (error) {
      setErrorMessage(error?.response?.data?.errors?.[0]?.message || error?.message || String(error));
    } finally {
      setLoading(false);
    }
  };

  const back = () => {
    setVerification(null);
    form.setFieldValue('code', '');
    setErrorMessage('');
  };

  return (
    <Form form={form} layout="vertical" onFinish={submit}>
      {errorMessage ? <Alert style={{ marginBottom: 16 }} type="error" showIcon message={errorMessage} /> : null}
      <Form.Item
        name="account"
        rules={[
          { required: true, message: t('Please enter your username or email') },
          {
            validator(_, value) {
              if (!value) {
                return Promise.resolve();
              }
              if (String(value).includes('@')) {
                return /^[\w-]+(\.[\w-]+)*@[\w-]+(\.[\w-]+)+$/.test(String(value))
                  ? Promise.resolve()
                  : Promise.reject(new Error(t('Please enter a valid email')));
              }
              return /^[^@<>"'/]{1,50}$/.test(String(value))
                ? Promise.resolve()
                : Promise.reject(new Error(t('Please enter a valid username')));
            },
          },
        ]}
      >
        <Input autoComplete="username" placeholder={t('Username/Email')} disabled={!!verification} />
      </Form.Item>
      <Form.Item name="password" rules={[{ required: true, message: t('Please enter a password') }]}>
        <Input.Password autoComplete="current-password" placeholder={t('Password')} disabled={!!verification} />
      </Form.Item>

      {verification ? (
        <>
          <Alert
            style={{ marginBottom: 16 }}
            type="info"
            showIcon
            message={t('Password verified, please complete the verification below')}
          />
          <Form.Item
            label={
              <span>
                {t(options.channel === 'sms' ? 'SMS verification code' : 'Email verification code')}
                {verification.maskedTarget ? (
                  <span style={{ marginLeft: 8 }}>{`(${verification.maskedTarget})`}</span>
                ) : null}
              </span>
            }
            name="code"
            rules={[{ required: true, message: t('Please enter the verification code') }]}
          >
            <VerificationCodeInput
              authenticator={authenticator.name}
              action="signIn"
              ticket={verification.ticket}
              autoSend
            />
          </Form.Item>
        </>
      ) : null}

      <Form.Item style={{ marginBottom: 12 }}>
        <Button loading={loading} htmlType="submit" type="primary" block>
          {verification ? t('Sign in') : t('Next')}
        </Button>
      </Form.Item>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        {verification ? (
          <Typography.Link onClick={back}>{t('Back')}</Typography.Link>
        ) : (
          <>
            {allowSignUp ? <Link to={`/signup?name=${authenticator.name}`}>{t('Create an account')}</Link> : null}
            {showForgotPassword ? (
              <Link to={`/forgot-password?name=${authenticator.name}`}>{t('Forgot password')}</Link>
            ) : null}
          </>
        )}
      </div>
    </Form>
  );
}
