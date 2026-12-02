/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ProviderLogger } from '../types';

export interface ResolvedMailAccount {
  id?: unknown;
  type?: string;
  email?: string;
}

export interface PatchedCreateParams {
  db?: unknown;
  account?: ResolvedMailAccount;
  email?: string;
  currentUser?: { id: unknown };
  logger?: ProviderLogger;
}
/**
 * Signature of `MailFactory.create` of `@nocobase/plugin-email-manager`, reduced to what the patch needs.
 * The class is not imported here so the dispatch logic stays testable without the host plugin.
 */
export interface MailFactoryLike {
  findAccount(args: {
    db: unknown;
    account?: unknown;
    email?: string;
    currentUser?: { id: unknown };
  }): Promise<ResolvedMailAccount | null>;
  create(args: PatchedCreateParams): Promise<unknown>;
}

export interface CreateMailParams extends PatchedCreateParams {
  account: ResolvedMailAccount;
}

type PatchedMailFactory = MailFactoryLike & { __tencentExmailPatched?: boolean };

/**
 * Unwraps the class from the shape the host module actually arrives in.
 *
 * `@nocobase/plugin-email-manager` ships CommonJS (`exports.__esModule = true` with the class on `default`). A CJS
 * build hands the class to a `default` import, but ESM interop of the same file hands over the wrapping
 * `module.exports` object instead - patching the wrapper would silently leave the host's own `create` untouched.
 */
export function resolveMailFactoryClass<T extends object>(value: T | { default: T }): T {
  if (typeof (value as { create?: unknown }).create === 'function') {
    return value as T;
  }
  const candidate = (value as { default?: T }).default;
  if (candidate && typeof (candidate as { create?: unknown }).create === 'function') {
    return candidate;
  }
  throw new TypeError('MailFactory.create is not available on the imported module');
}

/**
 * Teaches `MailFactory.create` about the Tencent Exmail provider.
 *
 * The email manager dispatches on `mailAccounts.type` with hardcoded Google/Microsoft branches, and it has no
 * registry to extend. Wrapping the static method keeps every existing call site working: sync jobs, sending,
 * read state, trash and attachment downloads all go through `MailFactory.create`, so they resolve to this provider
 * as soon as an account carries the provider type.
 *
 * Idempotent: a second call (plugin re-enable, HMR) returns `false` and leaves the existing patch in place.
 */
export function installTencentExmailProvider({
  mailFactory,
  providerType,
  createMail,
  logger,
}: {
  mailFactory: MailFactoryLike;
  providerType: string;
  createMail: (params: CreateMailParams) => Promise<unknown>;
  logger?: ProviderLogger;
}) {
  const target = mailFactory as PatchedMailFactory;
  if (target.__tencentExmailPatched) {
    return false;
  }

  const { create } = target;
  if (typeof create !== 'function') {
    throw new TypeError('MailFactory.create is not available on the resolved class');
  }
  const originalCreate = create.bind(mailFactory);
  target.create = async function create(params: PatchedCreateParams) {
    const account = await mailFactory.findAccount({
      db: params.db,
      account: params.account,
      email: params.email,
      currentUser: params.currentUser,
    });

    if (account?.type === providerType) {
      return createMail({ ...params, account });
    }

    const resolvedLogger = params.logger || logger;
    if (account && resolvedLogger) {
      resolvedLogger.warn('Account uses an unsupported mail provider', { email: account.email, type: account.type });
    }
    return originalCreate(params);
  };
  target.__tencentExmailPatched = true;

  logger?.info('Tencent Exmail provider registered into the email manager');
  return true;
}
