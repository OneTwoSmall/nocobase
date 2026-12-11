/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client-v2';
import PluginAuthClientV2 from '@nocobase/plugin-auth/client-v2';
import { AUTH_TYPE, CLIENT_NAMESPACE, NAMESPACE, SETTINGS_MENU_KEY } from '../constants';
import enUS from '../locale/en-US.json';
import zhCN from '../locale/zh-CN.json';

/**
 * The package lives outside the `@nocobase` scope, so the short-name alias (`auth-basic-enhancement`) is not
 * generated for it automatically; bind the bundle under both namespaces used by this plugin.
 */
const LOCALE_BUNDLES: Record<string, Record<string, string>> = { 'en-US': enUS, 'zh-CN': zhCN };

export class PluginAuthBasicEnhancementClient extends Plugin {
  async load() {
    Object.entries(LOCALE_BUNDLES).forEach(([lng, bundle]) => {
      this.app.i18n.addResourceBundle(lng, NAMESPACE, bundle, true, true);
      this.app.i18n.addResourceBundle(lng, CLIENT_NAMESPACE, bundle, true, true);
    });

    const auth = this.app.pm.get(PluginAuthClientV2) as PluginAuthClientV2;
    if (!auth) {
      return;
    }
    auth.registerType(AUTH_TYPE, {
      signInFormLoader: () => import('./forms/BasicEnhancementSignInForm'),
      signUpFormLoader: () => import('./forms/BasicEnhancementSignUpForm'),
      adminSettingsFormLoader: () => import('./forms/BasicEnhancementAdminSettings'),
    });

    // Send quota + the release list live on their own settings page: they apply immediately, which a
    // form inside the authenticator drawer (saved as a whole) cannot express.
    this.pluginSettingsManager.addMenuItem({
      key: SETTINGS_MENU_KEY,
      title: this.app.i18n.t('Basic sign-in enhancement', { ns: NAMESPACE }),
      icon: 'SafetyOutlined',
      aclSnippet: 'pm.auth-basic-enhancement',
      // Pinned: the quota is the only place an administrator can tune or unblock sending,
      // and in the plain list it is easy to miss among platform menus.
      isPinned: true,
    });
    this.pluginSettingsManager.addPageTabItem({
      menuKey: SETTINGS_MENU_KEY,
      key: 'index',
      title: this.app.i18n.t('Send limit', { ns: NAMESPACE }),
      componentLoader: () => import('./pages/ThrottleSettingsPage'),
    });
  }
}

export default PluginAuthBasicEnhancementClient;
