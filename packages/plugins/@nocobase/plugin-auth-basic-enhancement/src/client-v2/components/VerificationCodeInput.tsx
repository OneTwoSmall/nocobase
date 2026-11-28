/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client-v2';
import { useMemoizedFn } from 'ahooks';
import { App as AntdApp, Button, Input, Space } from 'antd';
import React, { useEffect, useRef, useState } from 'react';
import { useAuthBasicEnhancementTranslation } from '../locale';

type SendCodeError = {
  message?: string;
  response?: { data?: { errors?: Array<{ message?: string }> } };
};

export type SendCodeButtonProps = {
  /** Authenticator name — the server keys the verification config off it. */
  authenticator: string;
  action: 'signUp' | 'signIn';
  /** Sign-up: the receiver typed by the visitor. Ignored on sign-in (resolved from the ticket). */
  receiver?: string;
  /** Sign-in: ticket returned by the first submit. */
  ticket?: string;
  disabled?: boolean;
  /** Send one code as soon as the button mounts (used when the sign-in form reveals the code step). */
  autoSend?: boolean;
};

export function SendCodeButton({ authenticator, action, receiver, ticket, disabled, autoSend }: SendCodeButtonProps) {
  const app = useApp();
  const { t } = useAuthBasicEnhancementTranslation();
  const { message, notification } = AntdApp.useApp();
  const [count, setCount] = useState(0);
  const [sending, setSending] = useState(false);
  const autoSent = useRef(false);

  const onSend = useMemoizedFn(async () => {
    if (sending) {
      return;
    }
    setSending(true);
    try {
      const response = await app.apiClient.resource('basicEnhancement').sendCode({
        values: { authenticator, action, receiver, ticket },
      });
      const data = response?.data?.data || {};
      message.success(t('Verification code sent'));
      const expiresIn = data.expiresAt ? Math.max(1, Math.ceil((Date.parse(data.expiresAt) - Date.now()) / 1000)) : 60;
      setCount(expiresIn);
    } catch (error) {
      const err = error as SendCodeError;
      notification.error({
        message:
          err?.response?.data?.errors?.[0]?.message ||
          err?.message ||
          t('Verification code failed to send, please try again later'),
      });
    } finally {
      setSending(false);
    }
  });

  useEffect(() => {
    if (count <= 0) {
      return;
    }
    const timer = setTimeout(() => setCount((value) => (value > 0 ? value - 1 : 0)), 1000);
    return () => clearTimeout(timer);
  }, [count]);

  useEffect(() => {
    if (!autoSend || autoSent.current) {
      return;
    }
    autoSent.current = true;
    onSend();
  }, [autoSend, onSend]);

  return (
    <Button onClick={onSend} loading={sending} disabled={disabled || count > 0}>
      {count > 0 ? t('Retry after {{count}} seconds', { count }) : t('Send code')}
    </Button>
  );
}

export type VerificationCodeInputProps = SendCodeButtonProps & {
  value?: string;
  onChange?: (value: string) => void;
};

/**
 * Code input + "send code" button, designed to be rendered as the child of a `Form.Item` (antd
 * injects `value` / `onChange`), so the parent form owns the submitted `code` value.
 */
export function VerificationCodeInput({ value, onChange, ...buttonProps }: VerificationCodeInputProps) {
  const { t } = useAuthBasicEnhancementTranslation();
  return (
    <Space.Compact style={{ width: '100%' }}>
      <Input
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
        placeholder={t('Verification code')}
        autoComplete="one-time-code"
      />
      <SendCodeButton {...buttonProps} />
    </Space.Compact>
  );
}

export default VerificationCodeInput;
