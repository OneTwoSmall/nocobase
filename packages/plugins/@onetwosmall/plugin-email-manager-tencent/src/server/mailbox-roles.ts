/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { MAILBOX_NAME_HINTS } from '../constants';
import type { MailboxDescriptor, MailboxRole, MailboxRoleMap } from '../types';

const SPECIAL_USE_ROLES: Record<string, MailboxRole> = {
  '\\Sent': 'out',
  '\\Drafts': 'draft',
  '\\Trash': 'trash',
  '\\Junk': 'spam',
};

function normalizeMailboxName(name: string) {
  return `${name || ''}`.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Maps a folder name to a role. Exact names win over substrings so `Drafts` never wins over a folder literally named
 * `Draft archive`; the substring pass only exists because tenants rename folders (`Sent Mail`, `已发送邮件箱`, ...).
 */
function matchByName(name: string): MailboxRole | undefined {
  const normalized = normalizeMailboxName(name);
  if (!normalized) {
    return undefined;
  }
  const roles = Object.keys(MAILBOX_NAME_HINTS) as MailboxRole[];
  const exact = roles.find((role) => MAILBOX_NAME_HINTS[role].includes(normalized));
  if (exact) {
    return exact;
  }
  return roles.find(
    (role) => role !== 'in' && MAILBOX_NAME_HINTS[role].some((hint) => hint && normalized.includes(hint)),
  );
}

/**
 * Maps the mailboxes reported by the server to the buckets the email manager renders.
 *
 * `SPECIAL-USE` is authoritative (Exmail advertises it); server side flags win over the localized name
 * so a tenant that renamed its folders keeps working. INBOX is always the inbox folder.
 */
export function detectMailboxRoles(mailboxes: MailboxDescriptor[]): MailboxRoleMap {
  const roles: MailboxRoleMap = {};

  for (const mailbox of mailboxes) {
    const isInbox = `${mailbox.path || ''}`.trim().toUpperCase() === 'INBOX';
    const role: MailboxRole | undefined = isInbox
      ? 'in'
      : SPECIAL_USE_ROLES[mailbox.specialUse || ''] ?? matchByName(mailbox.path);
    if (!role || roles[role]) {
      continue;
    }
    roles[role] = mailbox.path;
  }

  return roles;
}
