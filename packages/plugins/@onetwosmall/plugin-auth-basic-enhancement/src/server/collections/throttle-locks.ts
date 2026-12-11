/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { defineCollection } from '@nocobase/database';
import { LOCKS_COLLECTION } from '../../constants';

/**
 * One row per target that hit the send-code quota.
 *
 * The counter itself lives in the cache (`Counter` cannot enumerate keys), so this table is the only
 * way an administrator can see who is blocked, and the anchor for releasing them: a release resets
 * the counter key derived from `target` + `scene` + `windowSeconds`.
 */
export default defineCollection({
  name: LOCKS_COLLECTION,
  dataCategory: 'system',
  migrationRules: ['overwrite', 'schema-only'],
  indexes: [{ fields: ['target', 'scene'] }, { fields: ['status'] }, { fields: ['userId'] }],
  fields: [
    { type: 'string', name: 'target' },
    { type: 'string', name: 'scene' },
    /** Password locks belong to a user; send-code rows leave it empty and match on `target`. */
    { type: 'bigInt', name: 'userId' },
    /** Exact counter key of the row, so releasing it resets the failures it was created for. */
    { type: 'string', name: 'counterKey' },
    { type: 'integer', name: 'count', defaultValue: 0 },
    { type: 'integer', name: 'maxCount', defaultValue: 0 },
    { type: 'integer', name: 'windowSeconds', defaultValue: 0 },
    { type: 'date', name: 'lockedAt' },
    { type: 'date', name: 'expiresAt' },
    { type: 'string', name: 'status', defaultValue: 'locked' },
    { type: 'date', name: 'releasedAt' },
    { type: 'string', name: 'releasedBy' },
    { type: 'string', name: 'releaseReason' },
  ],
});
