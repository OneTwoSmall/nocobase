/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { TencentExmailPanel } from './components/TencentExmailPanel';

/**
 * Standalone settings page (Settings center → Tencent Exmail).
 *
 * The same panel is injected into the email manager's "Email settings" popup, so users can also bind from
 * `/admin/mail/manager`; this page stays as the fallback for administrators and for roles that cannot open that popup.
 */
export function TencentExmailSettings() {
  return <TencentExmailPanel />;
}

export default TencentExmailSettings;
