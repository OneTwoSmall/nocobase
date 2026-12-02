/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockServer, MockServer } from '@nocobase/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installTencentExmailProvider, resolveMailFactoryClass, type MailFactoryLike } from '../dispatch';
import { PROVIDER_TYPE_TENCENT_EXMAIL } from '../../constants';

const HOST_PLUGIN = '@nocobase/plugin-email-manager';
const HOST_MAIL_FACTORY = `${HOST_PLUGIN}/dist/server/actions/modules/MailFactory`;
const HOST_MAIL_ACTIONS = `${HOST_PLUGIN}/dist/server/actions/mail`;

/** The host class as this plugin sees it: the dispatch contract plus the flag the patch sets. */
type MailFactoryProbe = MailFactoryLike & { __tencentExmailPatched?: boolean };

/**
 * `MailFactory` ships as CommonJS, so a `default` import may hand over either the class or the wrapping
 * `module.exports` object. Resolve it exactly like the plugin does, otherwise the assertions would patch a wrapper.
 */
function hostMailFactory(mod: unknown): MailFactoryProbe {
  return resolveMailFactoryClass<{ create?: unknown }>(
    mod as { create?: unknown } & { default: { create?: unknown } },
  ) as unknown as MailFactoryProbe;
}

let hostInstalled = true;
try {
  require.resolve(HOST_PLUGIN);
} catch {
  hostInstalled = false;
}

/** The app level run needs a test database dialect; opt in instead of failing environments without one. */
const appIntegrationEnabled = hostInstalled && process.env.TENCENT_APP_INTEGRATION === '1';

/**
 * The provider hand-off relies on the plugin patching the very module instance the email manager itself uses.
 * Node caches modules per resolved path, so requiring the same deep path from both sides must yield one object.
 *
 * This only holds in a plain Node graph. Vitest loads linked workspace packages through its own module graph, so the
 * class the plugin patched and the class a bare `require` returns are different objects there even though a deployed
 * instance has a single one - `scripts/dist-wiring-check.mjs` covers that case against `dist`.
 */
(hostInstalled ? describe : describe.skip)('Tencent Exmail provider wiring', () => {
  it('shares the host MailFactory module instance with the email manager', () => {
    const target = require.resolve(HOST_MAIL_FACTORY);
    const loadedThroughHostActions = require.resolve(HOST_MAIL_FACTORY, {
      paths: [require.resolve(HOST_MAIL_ACTIONS)],
    });

    expect(loadedThroughHostActions).toBe(target);
  });

  it('keeps the patch on the instance the host modules resolve', () => {
    const MailFactory = hostMailFactory(require(HOST_MAIL_FACTORY));
    const originalCreate = MailFactory.create;

    try {
      installTencentExmailProvider({
        mailFactory: MailFactory,
        providerType: PROVIDER_TYPE_TENCENT_EXMAIL,
        createMail: async () => 'tencent-mail',
      });

      // Loading the host's own action module resolves MailFactory again; it must see the patched class.
      require(HOST_MAIL_ACTIONS);
      const resolvedAgain = hostMailFactory(require(HOST_MAIL_FACTORY));

      expect(resolvedAgain).toBe(MailFactory);
      expect(resolvedAgain.__tencentExmailPatched).toBe(true);
    } finally {
      // Leave the host class untouched for the app level tests below.
      MailFactory.create = originalCreate;
      delete MailFactory.__tencentExmailPatched;
    }
  });
});

(appIntegrationEnabled ? describe : describe.skip)('Tencent Exmail provider inside a real app', () => {
  let app: MockServer;

  beforeAll(async () => {
    app = await createMockServer({
      plugins: [
        'field-sort',
        'users',
        'auth',
        'acl',
        'data-source-manager',
        'email-manager',
        '@onetwosmall/plugin-email-manager-tencent',
      ],
    });
  }, 600000);

  afterAll(async () => {
    await app?.destroy();
  });

  it('loads the email manager and this plugin', () => {
    expect(app.pm.get('email-manager')).toBeTruthy();
    // The instance name follows the package name for plugins outside `@nocobase`; assert on the plugin side effect
    // (resource registration below) instead of guessing the registered key.
    const names = ['email-manager-tencent', '@onetwosmall/plugin-email-manager-tencent'].map((name) =>
      app.pm.get(name),
    );
    expect(names.some(Boolean)).toBe(true);
  });

  it('registers its resource actions into the running app', () => {
    const resource = app.resourceManager.getResource('tencentExmail');
    const actions =
      resource.actions instanceof Map ? [...resource.actions.keys()] : Object.keys(resource.actions || {});

    expect(resource).toBeTruthy();
    expect(actions).toEqual(expect.arrayContaining(['create', 'list', 'testConnection']));
  });

  it('stores a bound account with the provider type the dispatcher reads', async () => {
    const account = await app.db.getRepository('mailAccounts').create({
      values: {
        type: PROVIDER_TYPE_TENCENT_EXMAIL,
        email: 'bob@corp.com',
        userId: 1,
        tokens: { password: 'secret' },
        config: {},
      },
    });

    expect(account.get('type')).toBe(PROVIDER_TYPE_TENCENT_EXMAIL);
    // The collection must keep the password server side; the response middleware strips it from API output.
    expect(account.get('tokens')).toEqual({ password: 'secret' });
  });
});
