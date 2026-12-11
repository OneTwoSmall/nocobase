/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Cache, Counter } from '@nocobase/cache';
import PluginVerificationServer from '@nocobase/plugin-verification';
import { InstallOptions, Plugin } from '@nocobase/server';
import { tval } from '@nocobase/utils';
import { randomUUID } from 'crypto';
import { AUTH_TYPE, NAMESPACE, TICKET_TTL_MS, VERIFICATION_SCENE } from '../constants';
import sendCodeResource from './actions/send-code';
import throttleAdminResource from './actions/throttle-admin';
import { BasicEnhancementAuth } from './basic-enhancement-auth';
import { VerificationChannel, VerificationChannelManager } from './channel-manager';
import { smsChannel } from './channels/sms';
import { ensurePasswordPolicyTables } from './password-policy-tables';

export class PluginAuthBasicEnhancementServer extends Plugin {
  /** Channel adapters keyed by channel (`sms` ships built-in, `email` is injected by other plugins). */
  readonly channelManager = new VerificationChannelManager();

  private ticketCache?: Cache;

  private throttleCounter?: Counter;

  /**
   * Shared quota counter for the public endpoints (send-code, sign-in). `memory` counters live inside this
   * instance, so dropping the reference (as the tests do) clears every window.
   */
  async getThrottleCounter(): Promise<Counter> {
    if (!this.throttleCounter) {
      this.throttleCounter = await this.app.cacheManager.createCounter(
        { name: 'basicEnhancementThrottle', prefix: 'auth-basic-enhancement:throttle' },
        this.app.lockManager,
      );
    }
    return this.throttleCounter;
  }

  private async getTicketCache(): Promise<Cache> {
    if (!this.ticketCache) {
      this.ticketCache = await this.app.cacheManager.createCache({
        name: 'basicEnhancementTicket',
        prefix: 'auth-basic-enhancement:ticket',
      });
    }
    return this.ticketCache;
  }

  /** Register (or replace) a verification channel adapter. Called by plugins that deliver codes. */
  registerChannel(channel: VerificationChannel) {
    this.channelManager.register(channel);
  }

  /** Short-lived ticket tying "password already validated" to the second sign-in submit. */
  async issueSignInTicket(userId: number): Promise<string> {
    const cache = await this.getTicketCache();
    const ticket = randomUUID();
    await cache.set(ticket, { userId }, TICKET_TTL_MS);
    return ticket;
  }

  async getSignInTicketUserId(ticket: string): Promise<number | null> {
    if (!ticket) {
      return null;
    }
    const cache = await this.getTicketCache();
    const payload = await cache.get<{ userId?: number }>(ticket);
    return payload?.userId ?? null;
  }

  async consumeSignInTicket(ticket: string): Promise<void> {
    if (!ticket) {
      return;
    }
    const cache = await this.getTicketCache();
    await cache.del(ticket);
  }

  async load() {
    this.registerChannel(smsChannel);

    const verificationPlugin = this.app.getPlugin('verification') as PluginVerificationServer | undefined;
    if (verificationPlugin) {
      // A single channel is active at a time and the verifier type is asserted by the adapter, so every
      // registered verifier is selectable in this scene. No verification action is registered here: the auth
      // flow verifies the code itself, and `auth:signIn` / `auth:signUp` already belong to other auth plugins
      // (`registerAction` refuses to override a key, e.g. the one `plugin-auth-sms` owns).
      verificationPlugin.verificationManager.addSceneRule((scene) => scene === VERIFICATION_SCENE);
    } else {
      this.app.logger.warn('auth-basic-enhancement: @nocobase/plugin-verification is required');
    }

    this.app.resourceManager.define(sendCodeResource);
    this.app.acl.allow('basicEnhancement', 'sendCode');

    // Quota tuning and release are destructive, so they stay with the built-in administrator roles.
    //
    // A predicate is required here: the third argument of `acl.allow` is a *condition name*, not a
    // role (`'root'` is not a registered condition and therefore silently grants nothing), and the
    // `admin` role strategy only lists the standard CRUD verbs, which do not cover custom action
    // names such as `listLocks`. Root already bypasses ACL, so the predicate mainly serves `admin`.
    this.app.resourceManager.define(throttleAdminResource);
    this.app.acl.allow(
      'basicEnhancementThrottle',
      ['listLocks', 'releaseLocks', 'getSettings', 'updateSettings', 'diagnose'],
      (ctx) => {
        const roles: string[] = ctx.state?.currentRoles || [ctx.state?.currentRole];
        return roles.includes('root') || roles.includes('admin');
      },
    );

    this.app.authManager.registerTypes(AUTH_TYPE, {
      auth: BasicEnhancementAuth,
      title: tval('Basic (with verification)', { ns: NAMESPACE }),
    });

    // `password-policy` may be enabled without its schema (that is what `nocobase upgrade` builds), and it
    // reads `passwordPolicy` from its own afterLoad. Create the tables as soon as it has loaded — or right
    // here when it loaded before this plugin — so they exist before that hook runs.
    this.app.on('afterLoadPlugin', (plugin: Plugin) => {
      if (plugin?.name === 'password-policy') {
        return ensurePasswordPolicyTables(this.app);
      }
    });
    await ensurePasswordPolicyTables(this.app);
  }

  async afterLoad() {
    // A password policy plugin enabled without `nocobase upgrade` has no tables yet: build them at boot so
    // the very first sign-in already sees system mode instead of degrading to local.
    await ensurePasswordPolicyTables(this.app);
  }

  async install(options?: InstallOptions) {}

  async afterEnable() {}

  async afterDisable() {}

  async remove() {}
}

export default PluginAuthBasicEnhancementServer;
