/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client-v2';
import {
  App as AntdApp,
  Alert,
  Button,
  Form,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import React, { useCallback, useEffect, useState } from 'react';
import { useAuthBasicEnhancementTranslation } from '../locale';

type Settings = {
  sendCodeMax: number;
  sendCodeWindowSeconds: number;
  passwordMaxAttempts: number;
  passwordWindowSeconds: number;
  passwordLockoutSeconds: number;
};

/** Thresholds that currently govern password failures, as resolved by the server on every sign-in. */
type PasswordPolicy = {
  mode: 'system' | 'local';
  maxSignInAttempts: number;
  intervalSeconds: number;
  lockoutSeconds: number;
};

type LockRow = {
  id: number;
  target: string;
  scene: string;
  count: number;
  maxCount: number;
  lockedAt?: string;
  expiresAt?: string;
  status: string;
  releasedAt?: string;
  releasedBy?: string;
};

type ApiError = { response?: { data?: { errors?: { message?: string }[] } }; message?: string };

/**
 * Text of a failed request.
 *
 * The server already answers with a human message (for example "无权限"), so surface that one instead of
 * stacking a generic "failed to load" on top of the global error toast.
 */
function apiErrorText(error: unknown): string | undefined {
  const err = error as ApiError;
  return err?.response?.data?.errors?.[0]?.message || err?.message;
}

/**
 * Where the password-attempt limits live.
 *
 * The server follows the system password policy while it is enabled and keeps a self-owned short lockout
 * otherwise, so this line has to name the actual source — otherwise an administrator tunes the wrong page
 * and the lock row is looked for in the wrong list.
 */
function PasswordLimitNotice({ policy }: { policy: PasswordPolicy | null }) {
  const { t } = useAuthBasicEnhancementTranslation();
  if (!policy) {
    return null;
  }
  const interval = Math.max(1, Math.round(policy.intervalSeconds / 60));
  const lockout = Math.max(1, Math.round(policy.lockoutSeconds / 60));
  if (policy.mode === 'system') {
    return (
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={
          policy.maxSignInAttempts > 0
            ? t(
                'Password attempts follow the system password policy: {{max}} wrong passwords within {{interval}} minutes, locked for {{lockout}} minutes.',
                { max: policy.maxSignInAttempts, interval, lockout },
              )
            : t('Password attempts are not limited: the system password policy is set to "No limit".')
        }
        description={t('Unlock a locked user in Settings → Security → Locked users.')}
      />
    );
  }
  return (
    <Alert
      type="warning"
      showIcon
      style={{ marginBottom: 16 }}
      message={t(
        'The password policy plugin is not enabled, so this plugin limits password attempts itself: {{max}} wrong passwords within {{interval}} minutes, locked for {{lockout}} minutes.',
        { max: policy.maxSignInAttempts, interval, lockout },
      )}
      description={t('Release a locked account from the "Throttled targets" tab below.')}
    />
  );
}

/** Quota form: the two numbers are validated as a pair, mirroring the server-side normaliser. */
function SendLimitForm() {
  const app = useApp();
  const { t } = useAuthBasicEnhancementTranslation();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<Settings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [policy, setPolicy] = useState<PasswordPolicy | null>(null);
  // While the system policy owns the thresholds, these three inputs only show what would apply in local mode.
  const systemMode = policy?.mode === 'system';

  const applySettings = useCallback(
    (settings?: Partial<Settings>) => {
      form.setFieldsValue({
        sendCodeMax: Number(settings?.sendCodeMax ?? 0),
        sendCodeWindowSeconds: Number(settings?.sendCodeWindowSeconds ?? 0),
        passwordMaxAttempts: Number(settings?.passwordMaxAttempts ?? 0),
        passwordWindowSeconds: Number(settings?.passwordWindowSeconds ?? 0),
        passwordLockoutSeconds: Number(settings?.passwordLockoutSeconds ?? 0),
      });
    },
    [form],
  );

  const load = useCallback(async () => {
    try {
      const response = await app.apiClient.resource('basicEnhancementThrottle').getSettings({}, { skipNotify: true });
      applySettings(response?.data?.data);
      setPolicy(response?.data?.data?.passwordPolicy ?? null);
    } catch (error) {
      message.error(apiErrorText(error) || t('Failed to load'));
    } finally {
      setLoading(false);
    }
  }, [app, applySettings, message, t]);

  useEffect(() => {
    load();
  }, [load]);

  const onFinish = async (values: Settings) => {
    setSaving(true);
    try {
      const response = await app.apiClient
        .resource('basicEnhancementThrottle')
        .updateSettings({ values }, { skipNotify: true });
      applySettings(response?.data?.data);
      // The notice above the form shows the effective thresholds, so it is reloaded once they changed.
      await load();
      message.success(t('Saved'));
    } catch (error) {
      message.error(apiErrorText(error) || t('Failed to save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Form form={form} layout="vertical" disabled={loading} onFinish={onFinish} style={{ maxWidth: 520 }}>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t(
          'Only the receiver is counted; the source IP is ignored, so one office network cannot block everyone.',
        )}
      />
      <Typography.Paragraph type="secondary">{t('A value of 0 disables the limit.')}</Typography.Paragraph>

      <Form.Item label={t('Send code quota')} required>
        <Space align="start">
          <Form.Item
            name="sendCodeMax"
            noStyle
            rules={[
              {
                required: true,
                type: 'number',
                min: 0,
                message: t('Please enter a number greater than or equal to 0'),
              },
            ]}
          >
            <InputNumber min={0} precision={0} style={{ width: 120 }} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ lineHeight: '32px' }}>
            {t('Times')}
          </Typography.Text>
          <Form.Item
            name="sendCodeWindowSeconds"
            noStyle
            rules={[
              {
                required: true,
                type: 'number',
                min: 0,
                message: t('Please enter a number greater than or equal to 0'),
              },
            ]}
          >
            <InputNumber min={0} precision={0} style={{ width: 140 }} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ lineHeight: '32px' }}>
            {t('Window (seconds)')}
          </Typography.Text>
        </Space>
      </Form.Item>

      <Form.Item
        noStyle
        shouldUpdate={(prev, next) =>
          prev.sendCodeMax !== next.sendCodeMax || prev.sendCodeWindowSeconds !== next.sendCodeWindowSeconds
        }
      >
        {() => {
          const max = Number(form.getFieldValue('sendCodeMax') ?? 0);
          const window = Number(form.getFieldValue('sendCodeWindowSeconds') ?? 0);
          if (max > 0 && window > 0) {
            return null;
          }
          if (max === 0 && window === 0) {
            return null;
          }
          return (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message={t('The quota must be 0 (off) or greater than 0 on both fields.')}
            />
          );
        }}
      </Form.Item>

      <PasswordLimitNotice policy={policy} />

      <Typography.Title level={5} style={{ marginTop: 24 }}>
        {t('Password failure limit (local mode)')}
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        {t(
          'Applies only while the password policy plugin is disabled. 0 attempts turns the limit off; 0 lockout keeps rejecting attempts without locking the account.',
        )}
      </Typography.Paragraph>

      <Form.Item label={t('Max wrong passwords')} required>
        <Space align="start">
          <Form.Item
            name="passwordMaxAttempts"
            noStyle
            rules={[
              {
                required: true,
                type: 'number',
                min: 0,
                message: t('Please enter a number greater than or equal to 0'),
              },
            ]}
          >
            <InputNumber min={0} max={100} precision={0} style={{ width: 120 }} disabled={systemMode} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ lineHeight: '32px' }}>
            {t('Times')}
          </Typography.Text>
          <Form.Item
            name="passwordWindowSeconds"
            noStyle
            rules={[
              {
                required: true,
                type: 'number',
                min: 0,
                message: t('Please enter a number greater than or equal to 0'),
              },
            ]}
          >
            <InputNumber min={0} precision={0} style={{ width: 140 }} disabled={systemMode} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ lineHeight: '32px' }}>
            {t('Window (seconds)')}
          </Typography.Text>
        </Space>
      </Form.Item>

      <Form.Item label={t('Lock duration (seconds)')} required>
        <InputNumber min={0} precision={0} style={{ width: 140 }} disabled={systemMode} />
      </Form.Item>

      <Space>
        <Button
          onClick={() => {
            applySettings({
              sendCodeMax: 5,
              sendCodeWindowSeconds: 600,
              passwordMaxAttempts: 10,
              passwordWindowSeconds: 300,
              passwordLockoutSeconds: 300,
            });
          }}
        >
          {t('Reset to default')}
        </Button>
        <Button type="primary" htmlType="submit" loading={saving}>
          {t('Save')}
        </Button>
      </Space>
    </Form>
  );
}

/** List of throttled targets with single and bulk release. */
function LockList() {
  const app = useApp();
  const { t } = useAuthBasicEnhancementTranslation();
  const { message } = AntdApp.useApp();
  const [rows, setRows] = useState<LockRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [statusFilter, setStatusFilter] = useState('locked');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await app.apiClient.resource('basicEnhancementThrottle').listLocks(
        {
          // Empty string means "all": the server only filters when a status is given.
          values: { status: statusFilter, pageSize: 100 },
        },
        { skipNotify: true },
      );
      setRows(response?.data?.data?.data || []);
      setSelected([]);
    } catch (error) {
      message.error(apiErrorText(error) || t('Failed to load'));
    } finally {
      setLoading(false);
    }
  }, [app, message, statusFilter, t]);

  useEffect(() => {
    load();
  }, [load]);

  const release = async (ids: number[]) => {
    try {
      const response = await app.apiClient
        .resource('basicEnhancementThrottle')
        .releaseLocks({ values: { ids } }, { skipNotify: true });
      message.success(`${t('Release')} ${response?.data?.data?.released ?? 0}`);
      await load();
    } catch (error) {
      message.error(apiErrorText(error) || t('Failed to load'));
    }
  };

  const columns = [
    { title: t('Target'), dataIndex: 'target', key: 'target' },
    {
      title: t('Scene'),
      dataIndex: 'scene',
      key: 'scene',
      render: (scene: string) => (
        <Tag color={scene === 'signIn' ? 'blue' : scene === 'password' ? 'red' : 'orange'}>
          {t(scene === 'signIn' ? 'Sign in code' : scene === 'password' ? 'Password' : 'Sign up code')}
        </Tag>
      ),
    },
    {
      title: t('Count'),
      key: 'count',
      render: (_: unknown, row: LockRow) => `${row.count} / ${row.maxCount}`,
    },
    {
      title: t('Locked at'),
      dataIndex: 'lockedAt',
      key: 'lockedAt',
      render: (value?: string) => (value ? new Date(value).toLocaleString() : '—'),
    },
    {
      title: t('Auto unlock'),
      dataIndex: 'expiresAt',
      key: 'expiresAt',
      render: (value?: string) => (value ? new Date(value).toLocaleString() : '—'),
    },
    {
      title: t('Status'),
      dataIndex: 'status',
      key: 'status',
      render: (status: string, row: LockRow) =>
        status === 'released' ? (
          <Tag>
            {t('Released')}
            {row.releasedBy ? ` · ${row.releasedBy}` : ''}
          </Tag>
        ) : (
          <Tag color="red">{t('Locked')}</Tag>
        ),
    },
    {
      title: t('Actions'),
      key: 'actions',
      render: (_: unknown, row: LockRow) =>
        row.status === 'released' ? (
          '—'
        ) : (
          <Popconfirm title={`${t('Release')} ${row.target}?`} onConfirm={() => release([row.id])}>
            <Button type="link" size="small">
              {t('Release')}
            </Button>
          </Popconfirm>
        ),
    },
  ];

  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message={t('Targets that reached the send quota are listed here. Releasing takes effect immediately.')}
      />
      <Space>
        <Select
          value={statusFilter}
          style={{ width: 140 }}
          onChange={setStatusFilter}
          options={[
            { value: 'locked', label: t('Locked') },
            { value: 'released', label: t('Released') },
            { value: 'expired', label: t('Expired') },
            { value: '', label: t('All statuses') },
          ]}
        />
        <Button onClick={load} loading={loading}>
          {t('Refresh')}
        </Button>
        <Button danger disabled={!selected.length} onClick={() => release(selected)}>
          {`${t('Release selected')}${selected.length ? ` (${selected.length})` : ''}`}
        </Button>
      </Space>
      <Table<LockRow>
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={rows}
        locale={{ emptyText: t('No throttled target') }}
        rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as number[]) }}
        pagination={false}
      />
    </Space>
  );
}

export default function ThrottleSettingsPage() {
  const { t } = useAuthBasicEnhancementTranslation();
  return (
    <Tabs
      items={[
        { key: 'limit', label: t('Send limit'), children: <SendLimitForm /> },
        { key: 'locks', label: t('Throttled targets'), children: <LockList /> },
      ]}
    />
  );
}
