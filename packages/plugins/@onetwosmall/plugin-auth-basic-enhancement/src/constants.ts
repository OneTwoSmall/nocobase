/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @ts-ignore
import { name } from '../package.json';

/** Auth type registered on the server and matched by the client forms. */
export const AUTH_TYPE = 'basic-enhancement';

/** Server-side i18n namespace (kept as the package name, same as other plugins). */
export const NAMESPACE = name;

/** Client-side i18n namespace (`src/locale/*.json`). */
export const CLIENT_NAMESPACE = 'auth-basic-enhancement';

/**
 * Key of the plugin's entry in the settings center (`/admin/settings/<key>`).
 *
 * It must be a slug: the settings manager splits a page name on the first `.` and builds the route
 * path from the key, so a scoped package name (`@scope/name`) would produce a path with a nested
 * `/` and a menu the settings center cannot route to.
 */
export const SETTINGS_MENU_KEY = CLIENT_NAMESPACE;

/** Verification scene used to filter selectable verifiers in the admin form. */
export const VERIFICATION_SCENE = 'auth-basic-enhancement';

export const CHANNEL_NONE = 'none';
export const CHANNEL_SMS = 'sms';
export const CHANNEL_EMAIL = 'email';

export const SIGN_UP_ACTION = 'auth:signUp';
export const SIGN_IN_ACTION = 'auth:signIn';

/** Public endpoint that delivers a verification code for sign-up / sign-in. */
export const SEND_CODE_ACTION = 'basicEnhancement:sendCode';

/** Lifetime of the sign-in verification ticket (5 minutes). */
export const TICKET_TTL_MS = 5 * 60 * 1000;

/** Returned when the plugin cannot reach the configured verifier / channel (details go to the log only). */
export const MSG_VERIFICATION_UNAVAILABLE =
  'Verification is temporarily unavailable. Please try again later or contact the administrator';

/** Returned when the plugin itself is misconfigured or a dependency is missing (details go to the log only). */
export const MSG_INTERNAL_UNAVAILABLE = 'Verification is temporarily unavailable. Please try again later';

/**
 * Human label of a verification target field.
 *
 * The field name (`phone` / `email`) is an internal identifier; messages should say 手机号 / 邮箱 instead.
 */
export function targetFieldLabel(t: (key: string) => string, field: string) {
  return field === 'phone' ? t('Phone') : field === 'email' ? t('Email') : field;
}

/** Single-row collection holding the send-code quota (`options` JSON). */
export const SETTINGS_COLLECTION = 'basicEnhancementSettings';

/** One row per throttled target, shown in the admin release list. */
export const LOCKS_COLLECTION = 'basicEnhancementThrottleLocks';

/** Defaults mirror the values that used to be hard-coded in `throttle.ts`. */
export const DEFAULT_SEND_CODE_MAX = 5;
export const DEFAULT_SEND_CODE_WINDOW_SECONDS = 600;

/**
 * Local password limit, used while `plugin-password-policy` is absent.
 *
 * All three numbers are editable in the settings page: the defaults are what this plugin shipped with
 * before they became configurable (10 wrong passwords inside 5 minutes lock the account for 5 minutes).
 */
export const DEFAULT_PASSWORD_MAX_ATTEMPTS = 10;
export const DEFAULT_PASSWORD_WINDOW_SECONDS = 300;
export const DEFAULT_PASSWORD_LOCKOUT_SECONDS = 300;

export const PASSWORD_MAX_ATTEMPTS_CEILING = 100;
export const PASSWORD_WINDOW_CEILING_SECONDS = 86400;
export const PASSWORD_LOCKOUT_CEILING_SECONDS = 86400;

/** A shorter window would count so few attempts that the limit stops protecting anything. */
export const PASSWORD_WINDOW_MIN_SECONDS = 30;

/**
 * `0` turns a quota off. The two send-code numbers are validated as a pair, so a half-configured
 * quota (max without window) can never silently block every request.
 */
export const SEND_CODE_MAX_CEILING = 1000;
export const SEND_CODE_WINDOW_CEILING_SECONDS = 86400;

/** Distinct error codes per rejection reason, so logs and the client can tell them apart. */
export const ERR_SEND_CODE_QUOTA = 'SEND_CODE_RATE_LIMITED';
export const ERR_SEND_CODE_COOLDOWN = 'SEND_CODE_COOLDOWN';
export const ERR_PROVIDER_RATE_LIMIT = 'SMS_PROVIDER_RATE_LIMITED';
export const ERR_PROVIDER_UNAVAILABLE = 'SMS_PROVIDER_UNAVAILABLE';
export const ERR_SIGN_IN_QUOTA = 'SIGN_IN_RATE_LIMITED';
/** Same code the professional password-policy plugin returns, so a client can treat both locks alike. */
export const ERR_SIGN_IN_LOCKED = 'USER_LOCKED';

/**
 * Scene of the local password lock rows.
 *
 * `signIn` / `signUp` are code scenes; a password lock has no receiver and no OTP to invalidate, so it
 * needs its own scene to keep the admin list and the release logic apart.
 */
export const PASSWORD_LOCK_SCENE = 'password';
