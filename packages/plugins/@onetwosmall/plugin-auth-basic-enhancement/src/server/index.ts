/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export { default } from './plugin';
export { PluginAuthBasicEnhancementServer } from './plugin';
export { BasicEnhancementAuth } from './basic-enhancement-auth';
export type { SignInVerificationRequired } from './basic-enhancement-auth';
export { VerificationChannelManager } from './channel-manager';
export type { VerificationChannel, SendCodeOptions, SendCodeResult } from './channel-manager';
export { getVerificationOptions, maskTarget } from './verification-options';
export type { VerificationOptions } from './verification-options';
export { smsChannel } from './channels/sms';
export * from '../constants';
