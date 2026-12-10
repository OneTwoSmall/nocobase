/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client-v2';
import { NAMESPACE, TENCENT_EXMAIL_SETTINGS_SNIPPET } from '../constants';
import enUS from '../locale/en-US.json';
import zhCN from '../locale/zh-CN.json';
import { injectTencentPanelIntoMailSettings } from './models/injectMailSettingPanel';
import { registerWorkflowCredentialNode } from './workflow-credential';

/**
 * Contributes the Tencent Exmail binding UI.
 *
 * Two entry points share one panel component:
 * 1. `/admin/mail/manager` → "Email settings" → the panel appended to the email manager's settings block, so a user can
 *    bind a mailbox from the mail manager itself. The host has no provider registry, so the block is replaced by name.
 * 2. Settings center → "Tencent Exmail", behind the `pm.tencent-exmail` snippet, as the fallback for administrators and
 *    for roles that cannot open the mail manager settings popup.
 *
 * The locale bundles are registered explicitly because the package lives outside `@nocobase`, so the build-time locale
 * scan does not see them.
 */
export class PluginEmailManagerTencentClient extends Plugin {
  async load() {
    const bundles: Record<string, Record<string, string>> = { 'en-US': enUS, 'zh-CN': zhCN };
    Object.entries(bundles).forEach(([lng, bundle]) => {
      this.app.i18n.addResourceBundle(lng, NAMESPACE, bundle, true, true);
    });

    // Addable block with the same panel, used when the automatic injection below cannot find the host block.
    this.flowEngine.registerModelLoaders({
      TencentMailSettingBlockModel: { loader: () => import('./models/TencentMailSettingBlockModel') },
    });
    this.attachToMailSettings();
    this.registerWorkflowNode();

    // Both the menu entry and its page carry the same ACL snippet, so a role only needs one entry (`pm.tencent-exmail`)
    // to reach the page: the default page snippet would otherwise be `pm.tencent-exmail.index` and require a second one.
    this.pluginSettingsManager.addMenuItem({
      key: 'tencent-exmail',
      title: this.t('Tencent Exmail'),
      icon: 'MailOutlined',
      aclSnippet: TENCENT_EXMAIL_SETTINGS_SNIPPET,
    });
    this.pluginSettingsManager.addPageTabItem({
      menuKey: 'tencent-exmail',
      key: 'index',
      aclSnippet: TENCENT_EXMAIL_SETTINGS_SNIPPET,
      componentLoader: () => import('./TencentExmailSettings'),
    });
  }

  /**
   * Appends the panel to the email manager's settings block.
   *
   * Runs in the background on purpose: it retries while the host registers its model loaders, and a failure must never
   * block the app - the settings page and the addable block stay available.
   */
  private attachToMailSettings() {
    injectTencentPanelIntoMailSettings(this.flowEngine)
      .then((injected) => {
        if (!injected) {
          console.warn(
            'plugin-email-manager-tencent: MailSettingBlockModel of @nocobase/plugin-email-manager was not found, the Tencent Exmail panel is only available as a block or on its settings page',
          );
        }
      })
      .catch((error: Error) => {
        console.warn('plugin-email-manager-tencent: failed to attach the Tencent Exmail panel', error?.message);
      });
  }

  /**
   * Adds the credential node to the workflow canvas.
   *
   * Runs in the background: this plugin does not depend on the workflow plugin, so a missing one (or a host client that
   * cannot be loaded) only means the node is absent.
   */
  private async registerWorkflowNode() {
    try {
      const result = await registerWorkflowCredentialNode({
        app: this.app as unknown as { pm: { get(name: string): unknown } },
        t: (key) => `${this.t(key)}`,
        logger: console,
      });
      if (result.status === 'registered') {
        console.info('plugin-email-manager-tencent: workflow credential node ready');
      } else if (result.status === 'failed') {
        console.warn('plugin-email-manager-tencent: workflow credential node not registered', result);
      }
    } catch (error) {
      console.warn(
        'plugin-email-manager-tencent: failed to register the workflow credential node',
        (error as Error)?.message,
      );
    }
  }
}

export default PluginEmailManagerTencentClient;
