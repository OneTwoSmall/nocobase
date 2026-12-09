/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client';
import { NAMESPACE } from '../constants';
import enUS from '../locale/en-US.json';
import zhCN from '../locale/zh-CN.json';
import { registerWorkflowCredentialVariables } from '../workflow-variables';
import type { WorkflowVariableAppLike } from '../workflow-variables';

/**
 * The Tencent Exmail panel is a v2 (FlowEngine) block, so the v1 client only contributes the workflow variables.
 *
 * The entry has to exist regardless: `pm:listEnabled` hands every enabled plugin to the v1 client, and the page fails
 * with `Script error for "@onetwosmall/plugin-email-manager-tencent"` when `dist/client/index.js` is missing.
 */
export default class PluginEmailManagerTencentClient extends Plugin {
  async load() {
    const bundles: Record<string, Record<string, string>> = { 'en-US': enUS, 'zh-CN': zhCN };
    Object.entries(bundles).forEach(([lng, bundle]) => {
      this.app.i18n.addResourceBundle(lng, NAMESPACE, bundle, true, true);
    });
    await this.registerWorkflowVariables();
  }

  /**
   * Publishes the bound mailboxes to the v1 workflow variable picker.
   *
   * Runs here as well as in the v2 client because each runtime keeps its own `systemVariables` registry; the second
   * registration of a key is ignored by the helper.
   */
  private async registerWorkflowVariables() {
    try {
      const result = await registerWorkflowCredentialVariables({
        app: this.app as unknown as WorkflowVariableAppLike,
        t: (key) => this.app.i18n.t(key, { ns: NAMESPACE }),
        logger: console,
      });
      if (result.status === 'registered') {
        console.info('plugin-email-manager-tencent: workflow credential variables ready', result.keys);
      } else {
        console.warn('plugin-email-manager-tencent: no workflow credential variable registered', result);
      }
    } catch (error) {
      console.warn(
        'plugin-email-manager-tencent: failed to register the workflow credential variables',
        (error as Error)?.message,
      );
    }
  }
}
