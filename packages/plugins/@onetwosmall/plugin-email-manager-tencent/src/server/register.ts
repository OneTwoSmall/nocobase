/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import MailFactoryModule from '@nocobase/plugin-email-manager/dist/server/actions/modules/MailFactory';
import type { MailAccount } from '@nocobase/plugin-email-manager/dist/server/collections/mailAccounts';
import { PROVIDER_TYPE_TENCENT_EXMAIL } from '../constants';
import type { ProviderLogger } from '../types';
import { installTencentExmailProvider, resolveMailFactoryClass } from './dispatch';
import { TencentExmail, type HostDatabase } from './tencent-exmail';

/**
 * The host ships this module as CommonJS, so an ESM `default` import may hand over either the class or the wrapping
 * `module.exports` object depending on the loader. Resolve the class once and use it everywhere.
 */
const MailFactory = resolveMailFactoryClass(MailFactoryModule);

/**
 * Registers Tencent Exmail into the email manager's `MailFactory`.
 *
 * `MailFactory` is imported from the installed host package, which keeps a single module instance with the host's own
 * imports - patching the static `create` therefore affects every sync, send and attachment path the host runs.
 */
export function registerTencentExmailProvider({ db, logger }: { db: HostDatabase; logger: ProviderLogger }): boolean {
  return installTencentExmailProvider({
    mailFactory: MailFactory,
    providerType: PROVIDER_TYPE_TENCENT_EXMAIL,
    logger,
    createMail: async ({ db: hostDb, account, logger: hostLogger }) => {
      const mail = new TencentExmail({
        db: (hostDb as HostDatabase) || db,
        account: account as unknown as MailAccount,
        logger: hostLogger || logger,
      });
      await mail.init();
      return mail;
    },
  });
}
