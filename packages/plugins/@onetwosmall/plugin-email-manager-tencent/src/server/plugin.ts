/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/server';
import { DEFAULT_SERVERS, NAMESPACE, PROVIDER_TYPE_TENCENT_EXMAIL } from '../constants';
import enUS from '../locale/en-US.json';
import zhCN from '../locale/zh-CN.json';
import type { ProviderServers, ServerEndpoint } from '../types';
import { createTencentExmailActions } from './actions/accounts';
import { registerTencentExmailProvider } from './register';
import type { HostDatabase } from './tencent-exmail';
import { TencentCredentialManager } from './workflow/credentials';
import type { CredentialDatabaseLike, WorkflowPluginLike } from './workflow/credentials';

export type TencentExmailPluginOptions = {
  /** Overrides for a tenant specific endpoint; the defaults point at Tencent's public Exmail hosts. */
  servers?: Partial<Record<keyof ProviderServers, Partial<ServerEndpoint>>>;
};

/**
 * Adds Tencent Exmail (腾讯企业邮箱) as an email provider of `@nocobase/plugin-email-manager`.
 *
 * The email manager owns the collections, blocks, sync scheduler and message pipeline; this plugin contributes the
 * provider itself (IMAP/SMTP), the account binding actions and the settings page. `email-manager` must be enabled:
 * without it there is neither a `mailAccounts` collection nor a place to register the provider.
 */
export class PluginEmailManagerTencentServer extends Plugin {
  /** Publishes the stored client specific passwords to the workflow engine; absent when that plugin is disabled. */
  private workflowCredentials?: TencentCredentialManager;
  async load() {
    this.registerLocale();
    this.app.resourceManager.define({
      name: 'tencentExmail',
      actions: createTencentExmailActions({
        getServers: () => this.getServers(),
        onAccountChanged: () => this.refreshWorkflowCredentials(),
      }),
    });
    // Binding is per user and always scoped to `ctx.state.currentUser`; no action here is public.
    this.app.acl.allow('tencentExmail', ['create', 'testConnection', 'list'], 'loggedIn');
    this.hideAccountSecrets();

    // Both hooks run after every plugin is loaded, so the workflow plugin exists (if enabled) and no mail was handled yet.
    this.app.once('afterLoad', () => this.registerWorkflowCredentials());
    this.app.on('beforeStop', () => this.workflowCredentials?.stop());

    // Plugin load order is not guaranteed: fall back to `afterLoad`, by then every plugin is initialised and no
    // mail has been handled yet.
    if (this.app.getPlugin('email-manager')) {
      this.registerProvider();
      return;
    }
    this.app.once('afterLoad', () => this.registerProvider());
  }

  /** `ctx.t(key, { ns: NAMESPACE })` reads the same bundles the client registers. */
  private registerLocale() {
    const bundles: Record<string, Record<string, string>> = { 'en-US': enUS, 'zh-CN': zhCN };
    for (const [language, bundle] of Object.entries(bundles)) {
      this.app.i18n?.addResourceBundle(language, NAMESPACE, bundle, true, true);
    }
  }

  /**
   * The client specific password lives in `mailAccounts.tokens`, and the email manager exposes the whole collection
   * (`loggedIn` on `mailAccounts:*`), which would hand it to the browser. Strip it from responses for our accounts;
   * other providers keep their tokens so their flow is untouched.
   */
  private hideAccountSecrets() {
    this.app.resourceManager.use(async (ctx, next) => {
      await next();
      if (ctx.action?.resourceName !== 'mailAccounts') {
        return;
      }
      const body = ctx.body as { data?: unknown; rows?: unknown } | undefined;
      [body?.data, body?.rows].forEach((rows) => this.stripAccountTokens(rows));
    });
  }

  private stripAccountTokens(rows: unknown) {
    const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
    for (const row of list) {
      const values = ((row as { dataValues?: Record<string, unknown> }).dataValues || row) as Record<string, unknown>;
      if (values?.type === PROVIDER_TYPE_TENCENT_EXMAIL) {
        delete values.tokens;
      }
    }
  }

  private getServers(): ProviderServers {
    const options = (this.options || {}) as TencentExmailPluginOptions;
    return {
      imap: { ...DEFAULT_SERVERS.imap, ...(options.servers?.imap || {}) },
      smtp: { ...DEFAULT_SERVERS.smtp, ...(options.servers?.smtp || {}) },
    };
  }

  private registerProvider() {
    if (!this.app.getPlugin('email-manager')) {
      this.app.logger.warn(
        'plugin-email-manager-tencent: @nocobase/plugin-email-manager is required and must be enabled',
      );
      return;
    }
    try {
      registerTencentExmailProvider({
        db: this.app.db as unknown as HostDatabase,
        logger: this.app.logger,
      });
    } catch (error) {
      // A failed registration only disables the provider; other mail providers keep working.
      this.app.logger.error('plugin-email-manager-tencent: failed to register the Tencent Exmail provider', {
        message: (error as Error)?.message,
      });
    }
  }

  /**
   * Publishes the bound client specific passwords as `$system` variables, so the mailer node can pick one instead of
   * storing a copy. A disabled workflow plugin is a normal configuration, not an error.
   */
  private registerWorkflowCredentials() {
    const workflow = this.getWorkflowPlugin();
    if (!workflow?.functions) {
      return;
    }
    this.workflowCredentials = new TencentCredentialManager({
      db: this.app.db as unknown as CredentialDatabaseLike,
      logger: this.app.logger,
      getWorkflowPlugin: () => this.getWorkflowPlugin(),
    });
    this.loadWorkflowCredentials(this.workflowCredentials);
  }

  private async loadWorkflowCredentials(manager: TencentCredentialManager) {
    try {
      await manager.start();
    } catch (error) {
      // Credential variables are an extra: a failed load must not affect syncing or sending.
      this.app.logger.warn('plugin-email-manager-tencent: failed to load the workflow credentials', {
        message: (error as Error)?.message,
      });
    }
  }

  /** Picks up a mailbox that was just bound or re-bound, without waiting for the periodic pass. */
  private async refreshWorkflowCredentials() {
    if (!this.workflowCredentials) {
      return;
    }
    try {
      await this.workflowCredentials.refresh();
    } catch (error) {
      this.app.logger.warn('plugin-email-manager-tencent: failed to refresh the workflow credentials', {
        message: (error as Error)?.message,
      });
    }
  }

  private getWorkflowPlugin(): WorkflowPluginLike | undefined {
    return this.app.pm.get('workflow') as WorkflowPluginLike | undefined;
  }
}

export default PluginEmailManagerTencentServer;
