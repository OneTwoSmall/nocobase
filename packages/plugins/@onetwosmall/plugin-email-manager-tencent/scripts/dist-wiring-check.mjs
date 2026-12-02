#!/usr/bin/env node
/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * Proves the built plugin patches the very `MailFactory` class the email manager uses.
 *
 * Vitest cannot answer this: it loads linked workspace packages through its own module graph while a bare `require`
 * gets Node's copy, so the patched class and the required class are different objects even though a deployed instance
 * only ever has one. This script runs in that single, normal Node graph: `require` from `dist/server` the way the
 * plugin does at runtime, then asserts the host dispatch resolves a Tencent account to this provider.
 *
 * Run after `npx nocobase-v1 build <plugin>`: `node scripts/dist-wiring-check.mjs`.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromPluginDist = createRequire(resolve(pluginRoot, 'dist/server/index.js'));
const HOST_MAIL_FACTORY = '@nocobase/plugin-email-manager/dist/server/actions/modules/MailFactory';

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const db = { getRepository: () => ({ find: async () => [] }) };
const account = {
  id: 1,
  userId: 1,
  type: 'tencent-exmail',
  email: 'bob@corp.com',
  tokens: { password: 'secret' },
  config: {},
};

const MailFactory = requireFromPluginDist(HOST_MAIL_FACTORY).default;
const hostCreate = MailFactory.create;

const { registerTencentExmailProvider } = requireFromPluginDist(resolve(pluginRoot, 'dist/server/register.js'));
assert.equal(registerTencentExmailProvider({ db, logger }), true, 'registration should install the provider');
assert.equal(MailFactory.__tencentExmailPatched, true, 'the host class the plugin patched must be this instance');
assert.notEqual(MailFactory.create, hostCreate, 'the host create must be replaced');

const mail = await MailFactory.create({ db, account, logger });
assert.equal(mail?.constructor?.name, 'TencentExmail', 'a tencent-exmail account must resolve to this provider');
assert.equal(mail?.account?.email, account.email);
assert.equal(registerTencentExmailProvider({ db, logger }), false, 'registration must be idempotent');

console.log('dist wiring ok: the email manager resolves tencent-exmail accounts to TencentExmail');
