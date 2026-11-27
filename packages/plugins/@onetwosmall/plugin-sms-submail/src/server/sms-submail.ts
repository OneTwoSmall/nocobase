/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { SMSProvider } from '@nocobase/plugin-verification';

const DEFAULT_ENDPOINT = 'https://api-v4.mysubmail.com/sms/xsend';

type SubmailResponse = {
  status?: string;
  code?: string | number;
  msg?: string;
  send_id?: string;
};

/**
 * Submail (赛邮) SMS provider.
 *
 * Uses the template endpoint `sms/xsend`: the code is injected through `vars`, so the Submail
 * template must reference it as `@code` (matching the `{ code }` payload the OTP pipeline sends).
 * Authentication uses Submail's "normal" mode — `signature` carries the app key directly.
 */
export default class extends SMSProvider {
  endpoint: string;

  constructor(options: any) {
    super(options);
    this.endpoint = this.options.endpoint || DEFAULT_ENDPOINT;
  }

  async send(receiver: string, data: { [key: string]: any }) {
    const { appid, appkey, project } = this.options;

    const body = new URLSearchParams({
      appid,
      // International numbers must be sent with the country code, e.g. +8613800138000
      to: receiver,
      project,
      vars: JSON.stringify(data),
      signature: appkey,
    });

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const result = (await response.json().catch(() => ({}))) as SubmailResponse;

    if (result.status === 'success') {
      return result.send_id;
    }

    const message = String(result.msg || response.statusText || '');
    const error = new Error(`${result.code ?? response.status}:${message}`);
    // Only the two cases the OTP pipeline reacts to are classified; everything else stays generic so
    // provider internals are never surfaced to the end user.
    if (/phone|mobile|号码|手机/i.test(message)) {
      error.name = 'InvalidReceiver';
      throw error;
    }
    if (/frequen|limit|too many|频繁/i.test(message)) {
      error.name = 'RateLimit';
      throw error;
    }
    throw error;
  }
}
