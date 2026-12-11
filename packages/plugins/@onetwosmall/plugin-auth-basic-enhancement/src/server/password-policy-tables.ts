/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DataTypes } from '@nocobase/database';
import type { Collection } from '@nocobase/database';
import type { Application } from '@nocobase/server';

/** Collections owned by `@nocobase/plugin-password-policy`; system mode reads or writes all three. */
export const PASSWORD_POLICY_COLLECTIONS = ['passwordPolicy', 'lockedUsers', 'userPasswordHistory'];

/**
 * Add the columns a newer version of the plugin declares but the table does not have yet.
 *
 * Purely additive: an existing column keeps its type and its data, nothing is dropped, and a column
 * whose type changed is left alone (that still needs `nocobase upgrade`, which may rewrite a table).
 */
async function addMissingColumns(app: Application, collection: Collection) {
  const queryInterface = app.db.sequelize.getQueryInterface();
  const existing = await queryInterface.describeTable(collection.name);
  const added: string[] = [];
  for (const [field, attribute] of Object.entries(collection.model.rawAttributes)) {
    // Virtual attributes are computed, not columns; associations never reach `rawAttributes`.
    if (!attribute?.type || (attribute.type as unknown) === DataTypes.VIRTUAL) {
      continue;
    }
    const column = (attribute.field as string) || field;
    if (existing[column]) {
      continue;
    }
    await queryInterface.addColumn(collection.name, column, attribute);
    added.push(column);
  }
  return added;
}

let provisioning: Promise<void> | null = null;

/**
 * Build the collections of `plugin-password-policy` when it is enabled but its schema was never created.
 *
 * Enabling a plugin normally goes together with `nocobase upgrade`, which creates its collections. A
 * deployment that enables it without that step leaves system mode without a table to read the policy
 * from — worse, that plugin queries `passwordPolicy` in its own `afterLoad` and the boot fails before
 * anything can be read. Syncing the registered definitions fills in the skipped step, using the schema
 * that plugin itself declares (never one of our own).
 *
 * Safe to call repeatedly: one attempt per opportunity, retried only while the plugin's collections are
 * not registered yet, and never throwing — the caller keeps using local mode when it fails.
 */
export function ensurePasswordPolicyTables(app: Application): Promise<void> {
  if (!provisioning) {
    provisioning = provision(app)
      .catch((error) => {
        // A failure is not retried within this process: a missing privilege or a broken definition would
        // otherwise repeat the DDL on every sign-in. It is logged and the caller keeps local mode.
        app.logger.error(`[auth-basic-enhancement] cannot prepare the password policy tables: ${error}`);
        return true;
      })
      .then((complete) => {
        if (!complete) {
          // The plugin is disabled or still loading: let the next opportunity try again.
          provisioning = null;
        }
      });
  }
  return provisioning;
}

/** @returns `true` when nothing is left to do, `false` when this attempt could not finish yet. */
async function provision(app: Application): Promise<boolean> {
  // Without the plugin the collections are not registered, so there is nothing to mirror.
  if (!app.pm?.get?.('password-policy')) {
    return false;
  }

  const collections = PASSWORD_POLICY_COLLECTIONS.map((name) => app.db.getCollection(name));
  if (collections.some((collection) => !collection)) {
    return false;
  }

  for (const collection of collections) {
    if (!(await app.db.queryInterface.collectionTableExists(collection))) {
      // `Collection.sync()` is `model.sync({ force: false, alter: { drop: false } })`: it creates the table
      // from the registered definition and never drops a column.
      await collection.sync();
      app.logger.info(
        `[auth-basic-enhancement] created the missing "${collection.name}" table required by the password policy plugin`,
      );
      continue;
    }
    const added = await addMissingColumns(app, collection);
    if (added.length) {
      app.logger.info(
        `[auth-basic-enhancement] added the missing column(s) ${added.join(', ')} to "${
          collection.name
        }" required by the password policy plugin`,
      );
    }
  }

  // `install()` seeds the single policy row; enabling the plugin without an upgrade skips that too.
  const repository = app.db.getRepository('passwordPolicy');
  if (!(await repository.findOne())) {
    await repository.create({});
    app.logger.info('[auth-basic-enhancement] seeded the default password policy row');
  }

  return true;
}
