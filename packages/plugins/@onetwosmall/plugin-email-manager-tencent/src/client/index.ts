/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/client';

/**
 * The Tencent Exmail panel is a v2 (FlowEngine) block, so there is nothing to add to the v1 client.
 *
 * The entry still has to exist: `pm:listEnabled` hands every enabled plugin to the v1 client, and the page fails with
 * `Script error for "@onetwosmall/plugin-email-manager-tencent"` when `dist/client/index.js` is missing.
 */
export default class PluginEmailManagerTencentClient extends Plugin {
  async load() {
    // Intentionally empty: this package only extends the v2 client.
  }
}
