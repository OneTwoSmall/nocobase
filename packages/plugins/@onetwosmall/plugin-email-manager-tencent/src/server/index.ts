/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export { default } from './plugin';
export { PluginEmailManagerTencentServer, type TencentExmailPluginOptions } from './plugin';
export { TencentExmail } from './tencent-exmail';
export { installTencentExmailProvider } from './dispatch';
export { bindTencentAccount, createTencentExmailActions, toPublicAccount } from './actions/accounts';
export { syncTencentMailboxes } from './sync';
export { createTencentExmailCredentialInstruction } from './workflow/credential-instruction';
export { registerTencentCredentialNode } from './workflow';
export { mapMailboxMessage } from './message-mapping';
export { detectMailboxRoles } from './mailbox-roles';
export * from '../constants';
