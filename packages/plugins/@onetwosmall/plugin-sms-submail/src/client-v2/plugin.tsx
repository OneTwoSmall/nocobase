/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client-v2';
import PluginVerificationClientV2 from '@nocobase/plugin-verification/client-v2';
import { PROVIDER_TYPE_SMS_SUBMAIL } from '../constants';
import enUS from '../locale/en-US.json';
import zhCN from '../locale/zh-CN.json';
import { NAMESPACE } from './locale';

/**
 * Contributes the Submail settings form to `@nocobase/plugin-verification`'s provider registry, so
 * the provider shows up in the verifier drawer as soon as this plugin is enabled.
 *
 * The locale bundles are registered explicitly: the package lives outside `@nocobase`, so relying on
 * the build-time locale scan is not an option.
 */
export class PluginSmsSubmailClient extends Plugin {
  async load() {
    const bundles: Record<string, Record<string, string>> = { 'en-US': enUS, 'zh-CN': zhCN };
    Object.entries(bundles).forEach(([lng, bundle]) => {
      this.app.i18n.addResourceBundle(lng, NAMESPACE, bundle, true, true);
    });

    const verification = this.app.pm.get(PluginVerificationClientV2) as PluginVerificationClientV2 | undefined;
    if (!verification?.smsOTPProviderManager) {
      return;
    }
    verification.smsOTPProviderManager.registerProvider(PROVIDER_TYPE_SMS_SUBMAIL, {
      components: {
        AdminSettingsFormLoader: () => import('./SubmailSettings'),
      },
    });
  }
}

export default PluginSmsSubmailClient;
