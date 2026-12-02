/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/** A small RFC 5322 message: text + html alternative, inline image, reply headers and encoded subject. */
export function sampleMessageSource() {
  return Buffer.from(
    [
      'From: Alice <alice@example.com>',
      'To: Bob <bob@corp.com>',
      'Cc: carol@example.com',
      'Subject: =?UTF-8?B?5L2g5aW9?=',
      'Message-ID: <abc123@example.com>',
      'In-Reply-To: <parent@example.com>',
      'Date: Tue, 03 Jun 2025 08:30:00 +0800',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="MIXED"',
      '',
      '--MIXED',
      'Content-Type: multipart/alternative; boundary="ALT"',
      '',
      '--ALT',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Hello text',
      '--ALT',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Hello <b>html</b></p>',
      '--ALT--',
      '',
      '--MIXED',
      'Content-Type: image/png; name="logo.png"',
      'Content-ID: <logo@example.com>',
      'Content-Disposition: inline; filename="logo.png"',
      'Content-Transfer-Encoding: base64',
      '',
      'iVBORw0KGgo=',
      '--MIXED--',
      '',
    ].join('\r\n'),
  );
}
