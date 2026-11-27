/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import PluginVerificationServer from '@nocobase/plugin-verification';
import { InstallOptions, Plugin } from '@nocobase/server';
import { PROVIDER_TYPE_SMS_SUBMAIL } from '../constants';
import testSendResource from './actions/test-send';
import SubmailProvider from './sms-submail';

/**
 * Registers the Submail SMS provider into `@nocobase/plugin-verification`.
 *
 * The verification plugin owns the OTP pipeline (code generation, rate limiting, `otpRecords`); this
 * plugin only contributes the delivery implementation, so `verification` must be enabled.
 */
export class PluginSmsSubmailServer extends Plugin {
  private registerProvider() {
    const verification = this.app.getPlugin('verification') as PluginVerificationServer | undefined;
    if (!verification?.smsOTPProviderManager) {
      this.app.logger.warn('plugin-sms-submail: @nocobase/plugin-verification is required and must be enabled');
      return;
    }
    // Stay idempotent: another package may already have registered the same provider type.
    if (verification.smsOTPProviderManager.providers.get(PROVIDER_TYPE_SMS_SUBMAIL)) {
      return;
    }
    verification.smsOTPProviderManager.registerProvider(PROVIDER_TYPE_SMS_SUBMAIL, {
      title: 'Submail SMS',
      provider: SubmailProvider,
    });
  }

  async load() {
    // `testSend` powers the "Test send" button in the provider settings drawer. Root-only: it sends a
    // real message using credentials supplied in the request, so it must not be reachable by others.
    this.app.resourceManager.define(testSendResource);
    this.app.acl.allow('smsSubmail', 'testSend', 'root');

    // Plugin load order is not guaranteed, so fall back to `afterLoad` when `verification` is not
    // loaded yet — by then every plugin has been initialised and requests are still rejected.
    if (this.app.getPlugin('verification')) {
      this.registerProvider();
      return;
    }
    this.app.once('afterLoad', () => this.registerProvider());
  }

  async install(options?: InstallOptions) {}

  async afterEnable() {}

  async afterDisable() {}

  async remove() {}
}

export default PluginSmsSubmailServer;
