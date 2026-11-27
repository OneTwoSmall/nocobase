/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context, Next } from '@nocobase/actions';
import SubmailProvider from '../sms-submail';

function randomCode() {
  return String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
}

/**
 * Sends one real SMS with the settings currently typed in the verifier drawer, without persisting
 * anything. Intended for the "Test send" button in the Submail settings form.
 *
 * `settings` goes through `renderJsonTemplate`, so `{{ $env.SUBMAIL_APPKEY }}` style references work
 * exactly like they do for the runtime provider.
 */
export default {
  name: 'smsSubmail',
  actions: {
    async testSend(ctx: Context, next: Next) {
      const values = (ctx.action.params.values || {}) as Record<string, unknown>;
      const phone = String(values.phone || '').trim();
      if (!phone) {
        ctx.throw(400, 'Please enter a phone number');
      }
      if (!/^\+?\d{6,20}$/.test(phone)) {
        ctx.throw(400, 'Please enter a valid phone number');
      }

      const settings = ctx.app.environment.renderJsonTemplate((values.settings || {}) as Record<string, unknown>);
      if (!settings?.appid || !settings?.appkey || !settings?.project) {
        ctx.throw(400, 'App ID, App Key and Project ID are required before testing');
      }

      const code = randomCode();
      try {
        const sendId = await new SubmailProvider(settings).send(phone, { code });
        ctx.body = { sendId, code };
      } catch (error) {
        // Test mode is for debugging, so surface the provider reason instead of the generic message.
        const name = error?.name && error.name !== 'Error' ? error.name : 'TEST_SEND_FAILED';
        ctx.throw(400, { code: name, message: error?.message || String(error) });
      }
      await next();
    },
  },
};
