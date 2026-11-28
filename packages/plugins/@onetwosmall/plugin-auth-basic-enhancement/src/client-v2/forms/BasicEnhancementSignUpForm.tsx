/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client-v2';
import { useAuthenticator } from '@nocobase/plugin-auth/client-v2';
import { Schema } from '@formily/react';
import { Alert, Button, Checkbox, Form, Input, Select, message } from 'antd';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { VerificationCodeInput } from '../components/VerificationCodeInput';
import { useAuthBasicEnhancementTranslation } from '../locale';
import { getClientVerificationOptions, getTargetField } from '../verification';

type SignUpFormProps = {
  authenticatorName: string;
};

type SignupFieldSetting = {
  field: string;
  show?: boolean;
  required?: boolean;
  uiSchema?: Record<string, any>;
};

function renderDynamicField(field: SignupFieldSetting, t: (key: string) => string, fieldT: (key: string) => string) {
  const uiSchema = field?.uiSchema || {};
  const componentName = uiSchema['x-component'];
  const titleText = uiSchema.title ? fieldT(Schema.compile(uiSchema.title, { t })) : field.field;
  const rules = [];

  if (field.required) {
    rules.push({
      required: true,
      message: t(`Please enter ${field.field}`),
    });
  }

  if (field.field === 'email') {
    rules.push({
      type: 'email' as const,
      message: t('Please enter a valid email address'),
    });
  }

  let inputNode: React.ReactNode = <Input />;
  if (uiSchema.enum?.length) {
    inputNode = (
      <Select
        options={uiSchema.enum.map((item: any) => ({
          label: item.label || item.value,
          value: item.value,
        }))}
      />
    );
  } else if (componentName === 'Checkbox') {
    inputNode = <Checkbox />;
  } else if (componentName === 'Input.TextArea' || componentName === 'TextArea') {
    inputNode = <Input.TextArea rows={4} />;
  }

  return (
    <Form.Item
      key={field.field}
      name={field.field}
      label={titleText}
      valuePropName={componentName === 'Checkbox' ? 'checked' : 'value'}
      rules={rules}
    >
      {inputNode}
    </Form.Item>
  );
}

/**
 * Sign-up form of the "Basic (with verification)" auth type.
 *
 * Fields come from the authenticator's `signupForm` (the same setting Basic uses). Because this
 * plugin cannot extend the stock Basic settings form, two fallbacks live here:
 * - no `signupForm` configured → render the username field (mirrors `BasicAuth`'s default rule);
 * - the verification target (phone / email) is not part of `signupForm` → render it here, required,
 *   so the code always has somewhere to go. The server writes it back onto the created user.
 */
export default function BasicEnhancementSignUpForm({ authenticatorName }: SignUpFormProps) {
  const app = useApp();
  const navigate = useNavigate();
  const { t } = useAuthBasicEnhancementTranslation();
  const { t: fieldT } = useTranslation('lm-collections');
  const authenticator = useAuthenticator(authenticatorName);
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const verification = useMemo(
    () => getClientVerificationOptions(authenticator?.options as Record<string, unknown>),
    [authenticator],
  );
  const targetField = getTargetField(verification.channel);

  const configuredFields = useMemo<SignupFieldSetting[]>(() => {
    return ((authenticator?.options?.signupForm || []) as SignupFieldSetting[]).filter((item) => item?.show);
  }, [authenticator]);
  const targetConfigured = configuredFields.some((item) => item.field === targetField);
  const usernameFallback = configuredFields.length === 0;
  const targetValue = Form.useWatch(targetField, form);

  if (!authenticator?.options?.allowSignUp) {
    return <Navigate to="/not-found" replace />;
  }

  return (
    <Form
      form={form}
      layout="vertical"
      onFinish={async (values) => {
        setErrorMessage('');
        setSubmitting(true);
        try {
          await app.apiClient.auth.signUp(values, authenticatorName);
          message.success(t('Sign up successfully, and automatically jump to the sign in page'));
          window.setTimeout(() => {
            navigate('/signin', { replace: true });
          }, 2000);
        } catch (error) {
          setErrorMessage(error?.response?.data?.errors?.[0]?.message || error?.message || String(error));
        } finally {
          setSubmitting(false);
        }
      }}
    >
      {errorMessage ? <Alert style={{ marginBottom: 16 }} type="error" showIcon message={errorMessage} /> : null}
      {usernameFallback ? (
        <Form.Item
          label={t('Username')}
          name="username"
          rules={[{ required: true, message: t('Please enter a username') }]}
        >
          <Input autoComplete="username" />
        </Form.Item>
      ) : null}
      {configuredFields.map((field) => renderDynamicField(field, t, fieldT))}
      {!targetConfigured ? (
        <Form.Item
          label={t(targetField === 'phone' ? 'Phone' : 'Email')}
          name={targetField}
          rules={[
            {
              required: true,
              message: t(targetField === 'phone' ? 'Please enter a phone number' : 'Please enter an email address'),
            },
            ...(targetField === 'email'
              ? [{ type: 'email' as const, message: t('Please enter a valid email address') }]
              : []),
          ]}
        >
          <Input autoComplete={targetField === 'phone' ? 'tel' : 'email'} />
        </Form.Item>
      ) : null}
      <Form.Item
        label={t('Password')}
        name="password"
        rules={[{ required: true, message: t('Please enter a password') }]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Form.Item
        label={t('Confirm password')}
        name="confirm_password"
        dependencies={['password']}
        rules={[
          { required: true, message: t('Please enter the same password again') },
          ({ getFieldValue }) => ({
            validator(_, value) {
              if (!value || getFieldValue('password') === value) {
                return Promise.resolve();
              }
              return Promise.reject(new Error(t('The passwords entered twice are inconsistent')));
            },
          }),
        ]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      {verification.signUp ? (
        <Form.Item
          label={
            <span>
              {t(verification.channel === 'sms' ? 'SMS verification code' : 'Email verification code')}
              {targetValue ? <span style={{ marginLeft: 8 }}>{`(${targetValue})`}</span> : null}
            </span>
          }
          name="code"
          rules={[{ required: true, message: t('Please enter the verification code') }]}
          extra={targetValue ? undefined : t('Please fill in the verification target field first')}
        >
          <VerificationCodeInput
            authenticator={authenticatorName}
            action="signUp"
            receiver={targetValue ? String(targetValue) : undefined}
            disabled={!targetValue}
          />
        </Form.Item>
      ) : null}
      <Form.Item style={{ marginBottom: 12 }}>
        <Button loading={submitting} htmlType="submit" type="primary" block>
          {t('Sign up')}
        </Button>
      </Form.Item>
      <Link to="/signin">{t('Log in with an existing account')}</Link>
    </Form>
  );
}
