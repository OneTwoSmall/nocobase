/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client-v2';
import { Alert, App as AntdApp, Button, InputNumber, Space, Typography } from 'antd';
import React, { useEffect, useState } from 'react';
import { SETTINGS_MENU_KEY } from '../../constants';
import { useAuthBasicEnhancementTranslation } from '../locale';

type Settings = { sendCodeMax: number; sendCodeWindowSeconds: number };

type ApiError = { response?: { data?: { errors?: { message?: string }[] } }; message?: string };

function apiErrorText(error: unknown): string | undefined {
  const err = error as ApiError;
  return err?.response?.data?.errors?.[0]?.message || err?.message;
}

/**
 * Editor of the send quota, rendered inside the authenticator settings drawer.
 *
 * The quota is global — one counter per receiver, not per authenticator — so the numbers are saved
 * on their own instead of joining the surrounding drawer form, which posts the authenticator
 * options as a whole. Keeping the editor here means an administrator who just configured the SMS
 * channel does not have to know that the numbers live in the settings center.
 */
export default function SendLimitEditor() {
  const app = useApp();
  const { t } = useAuthBasicEnhancementTranslation();
  const { message } = AntdApp.useApp();
  const [sendCodeMax, setSendCodeMax] = useState(0);
  const [sendCodeWindowSeconds, setSendCodeWindowSeconds] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await app.apiClient.resource('basicEnhancementThrottle').getSettings({}, { skipNotify: true });
        const settings = response?.data?.data as Partial<Settings> | undefined;
        setSendCodeMax(Number(settings?.sendCodeMax ?? 0));
        setSendCodeWindowSeconds(Number(settings?.sendCodeWindowSeconds ?? 0));
      } catch (error) {
        message.error(apiErrorText(error) || t('Failed to load'));
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [app, message, t]);

  const onSave = async () => {
    setSaving(true);
    try {
      const values: Settings = {
        sendCodeMax: Number(sendCodeMax) || 0,
        sendCodeWindowSeconds: Number(sendCodeWindowSeconds) || 0,
      };
      const response = await app.apiClient
        .resource('basicEnhancementThrottle')
        .updateSettings({ values }, { skipNotify: true });
      const settings = response?.data?.data as Partial<Settings> | undefined;
      setSendCodeMax(Number(settings?.sendCodeMax ?? 0));
      setSendCodeWindowSeconds(Number(settings?.sendCodeWindowSeconds ?? 0));
      message.success(t('Saved'));
    } catch (error) {
      message.error(apiErrorText(error) || t('Failed to save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label={t('Send limit')} style={{ marginBottom: 24 }}>
      <Typography.Title level={5} style={{ marginTop: 0 }}>
        {t('Send limit')}
      </Typography.Title>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message={t(
          'Only the receiver is counted; the source IP is ignored, so one office network cannot block everyone.',
        )}
      />
      <Space wrap align="center">
        <label htmlFor="send-code-max">{t('Send code quota')}</label>
        <InputNumber
          id="send-code-max"
          min={0}
          precision={0}
          style={{ width: 110 }}
          disabled={loading}
          value={sendCodeMax}
          onChange={(value) => setSendCodeMax(Number(value) || 0)}
        />
        <span>{t('Times')}</span>
        <label htmlFor="send-code-window">{t('Window (seconds)')}</label>
        <InputNumber
          id="send-code-window"
          min={0}
          precision={0}
          style={{ width: 130 }}
          disabled={loading}
          value={sendCodeWindowSeconds}
          onChange={(value) => setSendCodeWindowSeconds(Number(value) || 0)}
        />
        <Button type="primary" loading={saving} disabled={loading} onClick={onSave}>
          {t('Save')}
        </Button>
        <Button type="link" onClick={() => app.router.navigate(`/admin/settings/${SETTINGS_MENU_KEY}`)}>
          {t('View blocked numbers')}
        </Button>
      </Space>
      <Typography.Paragraph type="secondary" style={{ margin: '8px 0 0' }}>
        {t('A value of 0 disables the limit.')} {t('Applies to every authenticator; changes take effect immediately.')}
      </Typography.Paragraph>
    </section>
  );
}
