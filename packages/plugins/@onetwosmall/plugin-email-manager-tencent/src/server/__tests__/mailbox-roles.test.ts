/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { detectMailboxRoles } from '../mailbox-roles';

describe('detectMailboxRoles', () => {
  it('uses SPECIAL-USE flags reported by the server', () => {
    expect(
      detectMailboxRoles([
        { path: 'INBOX' },
        { path: 'Sent Messages', specialUse: '\\Sent' },
        { path: 'Drafts', specialUse: '\\Drafts' },
        { path: 'Deleted Messages', specialUse: '\\Trash' },
        { path: 'Junk', specialUse: '\\Junk' },
      ]),
    ).toEqual({
      in: 'INBOX',
      out: 'Sent Messages',
      draft: 'Drafts',
      trash: 'Deleted Messages',
      spam: 'Junk',
    });
  });

  it('falls back to localized folder names when SPECIAL-USE is missing', () => {
    expect(
      detectMailboxRoles([
        { path: 'INBOX' },
        { path: '已发送' },
        { path: '草稿箱' },
        { path: '已删除邮件' },
        { path: '垃圾邮件' },
      ]),
    ).toEqual({
      in: 'INBOX',
      out: '已发送',
      draft: '草稿箱',
      trash: '已删除邮件',
      spam: '垃圾邮件',
    });
  });

  it('maps tenant renamed folders through the substring fallback', () => {
    expect(
      detectMailboxRoles([
        { path: 'INBOX' },
        { path: 'Sent Mail' },
        { path: 'Copy of Drafts 2019' },
        { path: 'Deleted Items Archive' },
        { path: 'Spam Reports' },
      ]),
    ).toEqual({
      in: 'INBOX',
      out: 'Sent Mail',
      draft: 'Copy of Drafts 2019',
      trash: 'Deleted Items Archive',
      spam: 'Spam Reports',
    });
  });

  it('keeps the first folder of a role and ignores unrelated folders', () => {
    const roles = detectMailboxRoles([{ path: 'INBOX' }, { path: 'Archive' }, { path: 'Trash' }, { path: 'My Trash' }]);
    expect(roles).toEqual({ in: 'INBOX', trash: 'Trash' });
  });
});
