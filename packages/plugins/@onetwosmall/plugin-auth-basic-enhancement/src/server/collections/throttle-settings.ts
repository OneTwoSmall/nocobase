/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { defineCollection } from '@nocobase/database';
import { DEFAULT_SEND_CODE_MAX, DEFAULT_SEND_CODE_WINDOW_SECONDS, SETTINGS_COLLECTION } from '../../constants';

/**
 * Single-row settings of the plugin, same shape as `passwordPolicy`: one row whose `options`
 * column carries every tunable value, so adding a field later needs no migration.
 */
export default defineCollection({
  name: SETTINGS_COLLECTION,
  dataCategory: 'system',
  migrationRules: ['overwrite', 'schema-only'],
  fields: [
    {
      type: 'jsonb',
      name: 'options',
      defaultValue: {
        sendCodeMax: DEFAULT_SEND_CODE_MAX,
        sendCodeWindowSeconds: DEFAULT_SEND_CODE_WINDOW_SECONDS,
      },
    },
  ],
});
