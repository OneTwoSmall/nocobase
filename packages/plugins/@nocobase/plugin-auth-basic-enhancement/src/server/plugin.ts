/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Context } from '@nocobase/actions';
import { Cache } from '@nocobase/cache';
import PluginVerificationServer from '@nocobase/plugin-verification';
import { InstallOptions, Plugin } from '@nocobase/server';
import { tval } from '@nocobase/utils';
import { randomUUID } from 'crypto';
import { AUTH_TYPE, NAMESPACE, SIGN_IN_ACTION, SIGN_UP_ACTION, TICKET_TTL_MS, VERIFICATION_SCENE } from '../constants';
import sendCodeResource from './actions/send-code';
import { BasicEnhancementAuth } from './basic-enhancement-auth';
import { VerificationChannel, VerificationChannelManager } from './channel-manager';
import { smsChannel } from './channels/sms';

type BoundInfoState = {
  receiver?: string;
};

export class PluginAuthBasicEnhancementServer extends Plugin {
  /** Channel adapters keyed by channel (`sms` ships built-in, `email` is injected by other plugins). */
  readonly channelManager = new VerificationChannelManager();

  private ticketCache?: Cache;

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
      const { verificationManager } = verificationPlugin;
      const getBoundInfoFromCtx = (ctx: Context) => {
        const state = (ctx.state?.basicEnhancement || {}) as BoundInfoState;
        if (!state.receiver) {
          ctx.throw(400, ctx.t('Missing verification target', { ns: NAMESPACE }));
        }
        return { uuid: state.receiver };
      };
      // `manual: true` keeps the generic middleware out of the way — the auth flow drives the check
      // itself, right after the password has been validated.
      verificationManager.registerAction(SIGN_UP_ACTION, { manual: true, getBoundInfoFromCtx });
      verificationManager.registerAction(SIGN_IN_ACTION, { manual: true, getBoundInfoFromCtx });
      // A single channel is active at a time and the verifier type is asserted by the adapter, so
      // every registered verifier is selectable in this scene.
      verificationManager.addSceneRule((scene) => scene === VERIFICATION_SCENE);
    } else {
      this.app.logger.warn('auth-basic-enhancement: @nocobase/plugin-verification is required');
    }

    this.app.resourceManager.define(sendCodeResource);
    this.app.acl.allow('basicEnhancement', 'sendCode');

    this.app.authManager.registerTypes(AUTH_TYPE, {
      auth: BasicEnhancementAuth,
      title: tval('Basic (with verification)', { ns: NAMESPACE }),
    });
  }

  async install(options?: InstallOptions) {}

  async afterEnable() {}

  async afterDisable() {}

  async remove() {}
}

export default PluginAuthBasicEnhancementServer;
