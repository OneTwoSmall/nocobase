/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * Key of the workflow `$system` variable that resolves to an account's client specific password.
 *
 * One variable per account, because the workflow template engine only resolves paths and always invokes a resolved
 * function without arguments (`Processor.getScope` + `json-templates`), so the account has to be part of the key. The
 * segments are joined with dots, hence underscores between them.
 */
export function credentialVariableKey(accountId: string | number) {
  return `txmail_${accountId}_password`;
}

/**
 * Service provider type written into `mailAccounts.type` of `@nocobase/plugin-email-manager`.
 * Keep it stable: existing accounts are matched by this value.
 */
export const PROVIDER_TYPE_TENCENT_EXMAIL = 'tencent-exmail';

// i18n namespace equals the package name: the server registers `src/locale` under the package name and the client
// registers the same bundle, so `ctx.t(key, { ns: NAMESPACE })` resolves on both sides.
export const NAMESPACE = '@onetwosmall/plugin-email-manager-tencent';

// ACL snippet of the settings entry. The `member` role blocks settings with `!pm` / `!pm.*`, so a role that should
// bind its own mailbox needs this single positive snippet.
export const TENCENT_EXMAIL_SETTINGS_SNIPPET = 'pm.tencent-exmail';

/**
 * Tencent Exmail endpoints. They are the same for every tenant; a tenant specific host (for example a
 * white-labelled domain) can be provided through plugin options: `options.servers.imap.host` / `options.servers.smtp.host`.
 */
export const DEFAULT_SERVERS = {
  imap: { host: 'imap.exmail.qq.com', port: 993, secure: true },
  smtp: { host: 'smtp.exmail.qq.com', port: 465, secure: true },
};

/** How many UIDs are fetched per IMAP round trip; full message sources are heavy, keep the batch small. */
export const FETCH_BATCH_SIZE = 20;

/** On incremental sync, re-read flags of this many most recent messages per mailbox so read state stays accurate. */
export const FLAG_REFRESH_WINDOW = 200;

/** Localized folder names used when the server does not advertise SPECIAL-USE for a mailbox. */
export const MAILBOX_NAME_HINTS = {
  in: ['inbox'],
  out: ['sent', 'sent messages', 'sent items', '已发送', '已发送邮件'],
  draft: ['drafts', 'draft', '草稿箱', '草稿'],
  trash: ['trash', 'deleted messages', 'deleted items', '已删除', '已删除邮件'],
  spam: ['junk', 'spam', '垃圾邮件', 'junk e-mail'],
};
