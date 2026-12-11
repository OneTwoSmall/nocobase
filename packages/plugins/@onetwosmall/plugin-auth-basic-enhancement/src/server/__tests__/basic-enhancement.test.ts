/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Database, Model } from '@nocobase/database';
import VerificationPlugin from '@nocobase/plugin-verification';
import { createMockServer, MockServer } from '@nocobase/test';
import { AUTH_TYPE } from '../../constants';
import { FALLBACK_POLICY, normalizePasswordPolicy } from '../password-policy';
import { ensurePasswordPolicyTables } from '../password-policy-tables';
import { normalizeThrottleSettings } from '../throttle-settings';
import type { Application } from '@nocobase/server';

class FakeProvider {
  /** Receivers this provider was asked to deliver to, so tests can assert nothing was sent. */
  static sent: string[] = [];

  constructor(
    protected plugin: VerificationPlugin,
    protected options: Record<string, unknown>,
  ) {}

  async send(receiver: string, data: Record<string, unknown>): Promise<void> {
    FakeProvider.sent.push(receiver);
  }
}

const SIGNUP_FORM = [
  { field: 'username', show: true, required: true },
  { field: 'phone', show: true, required: true },
  { field: 'email', show: true, required: false },
];

describe('auth-basic-enhancement', () => {
  let app: MockServer;
  let db: Database;
  let agent: ReturnType<MockServer['agent']>;
  let verifier: Model;

  const createAuthenticator = async (options: Record<string, unknown>) => {
    await db.getRepository('authenticators').destroy({ filter: { name: 'basic-enhancement' } });
    return db.getRepository('authenticators').create({
      values: {
        name: 'basic-enhancement',
        authType: AUTH_TYPE,
        enabled: true,
        options: {
          public: {
            allowSignUp: true,
            signupForm: SIGNUP_FORM,
            ...options,
          },
        },
      },
    });
  };

  /** POST with the authenticator pinned, mirroring what the browser sends. */
  const postAsAuthenticator = (url: string) => agent.post(url).set('X-Authenticator', 'basic-enhancement');

  const sendCode = async (values: Record<string, unknown>) => {
    return agent.resource('basicEnhancement').sendCode({
      values: {
        authenticator: 'basic-enhancement',
        ...values,
      },
    });
  };

  const getCode = async (action: string, receiver: string) => {
    const record = await db.getRepository('otpRecords').findOne({
      filter: { action, receiver },
      sort: ['-createdAt'],
    });
    return record?.get('code');
  };

  /** Write the plugin quota (single-row settings collection). */
  const setSendCodeQuota = async (sendCodeMax: number, sendCodeWindowSeconds = 600) => {
    const repository = db.getRepository('basicEnhancementSettings');
    const options = { sendCodeMax, sendCodeWindowSeconds };
    const existing = await repository.findOne();
    if (existing) {
      await repository.update({ filter: { id: existing.get('id') }, values: { options } });
      return;
    }
    await repository.create({ values: { options } });
  };

  beforeAll(async () => {
    app = await createMockServer({
      plugins: [
        'field-sort',
        'users',
        'auth',
        'auth-sms',
        'verification',
        'acl',
        'error-handler',
        '@onetwosmall/plugin-auth-basic-enhancement',
        'data-source-manager',
      ],
    });
    db = app.db;
    agent = app.agent();

    const verificationPlugin = app.pm.get('verification') as VerificationPlugin;
    verificationPlugin.smsOTPProviderManager.registerProvider('fake', {
      title: 'Fake',
      provider: FakeProvider as never,
    });

    verifier = await db.getRepository('verifiers').create({
      values: {
        name: 'signup-sms',
        title: 'Sign up SMS',
        verificationType: 'sms-otp',
        options: {
          provider: 'fake',
        },
      },
    });
  });

  afterAll(async () => {
    await app.destroy();
  });

  afterEach(async () => {
    await db.getRepository('otpRecords').destroy({ truncate: true });
    await db.getRepository('basicEnhancementThrottleLocks').destroy({ truncate: true });
    await db.getRepository('basicEnhancementSettings').destroy({ truncate: true });
    await db.getRepository('users').destroy({ truncate: true, cascade: true });
    FakeProvider.sent.length = 0;
    // `memory` counters live inside the plugin instance, so dropping it clears every throttle window.
    (
      app.pm.get('@onetwosmall/plugin-auth-basic-enhancement') as unknown as { throttleCounter?: unknown }
    ).throttleCounter = undefined;
  });

  it('signs up with a valid SMS code', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });

    const sent = await sendCode({ action: 'signUp', receiver: '13800138000' });
    expect(sent.status).toBe(200);
    expect(sent.body.data.expiresAt).toBeDefined();

    const code = await getCode('auth:signUp', '13800138000');
    expect(code).toBeDefined();

    const rejected = await postAsAuthenticator('/auth:signUp').send({
      username: 'zhangsan',
      phone: '13800138000',
      password: 'p@ssword1',
      confirm_password: 'p@ssword1',
      code: '000000',
    });
    expect(rejected.statusCode).toBe(400);

    const accepted = await postAsAuthenticator('/auth:signUp').send({
      username: 'zhangsan',
      phone: '13800138000',
      password: 'p@ssword1',
      confirm_password: 'p@ssword1',
      code,
    });
    expect(accepted.statusCode).toBe(200);

    const user = await db.getRepository('users').findOne({ filter: { username: 'zhangsan' } });
    expect(user).toBeTruthy();
    expect(user.get('phone')).toBe('13800138000');
  });

  it('skips the code when no channel is configured', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'none' },
    });

    const rejected = await sendCode({ action: 'signUp', receiver: '13800138001' });
    expect(rejected.status).toBe(403);

    const accepted = await postAsAuthenticator('/auth:signUp').send({
      username: 'lisi',
      phone: '13800138001',
      password: 'p@ssword1',
      confirm_password: 'p@ssword1',
    });
    expect(accepted.statusCode).toBe(200);
  });

  it('requires a ticket and a code to sign in', async () => {
    await createAuthenticator({
      verification: { signIn: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });

    await postAsAuthenticator('/auth:signUp').send({
      username: 'wangwu',
      phone: '13800138002',
      password: 'p@ssword1',
      confirm_password: 'p@ssword1',
    });

    const first = await postAsAuthenticator('/auth:signIn').send({
      account: 'wangwu',
      password: 'p@ssword1',
    });
    expect(first.statusCode).toBe(200);
    expect(first.body.data.verificationRequired).toBe(true);
    expect(first.body.data.ticket).toBeDefined();
    expect(first.body.data.token).toBeUndefined();
    expect(first.body.data.channel.maskedTarget).toBe('*******8002');

    const ticket = first.body.data.ticket;

    const sent = await sendCode({ action: 'signIn', ticket });
    expect(sent.status).toBe(200);

    const code = await getCode('auth:signIn', '13800138002');
    expect(code).toBeDefined();

    const wrongTicket = await postAsAuthenticator('/auth:signIn').send({
      account: 'wangwu',
      password: 'p@ssword1',
      code,
      ticket: 'not-a-real-ticket',
    });
    expect(wrongTicket.statusCode).toBe(401);

    const signedIn = await postAsAuthenticator('/auth:signIn').send({
      account: 'wangwu',
      password: 'p@ssword1',
      code,
      ticket,
    });
    expect(signedIn.statusCode).toBe(200);
    expect(signedIn.body.data.token).toBeDefined();
    expect(signedIn.body.data.user.username).toBe('wangwu');

    // The code record is consumed on success, which also covers `onActionComplete` being reached.
    const record = await db.getRepository('otpRecords').findOne({
      filter: { action: 'auth:signIn', receiver: '13800138002' },
    });
    expect(record.get('status')).toBe(1);
  });

  it('rejects a channel whose adapter is not registered', async () => {
    const mismatched = await db.getRepository('verifiers').create({
      values: {
        name: 'signup-email-like',
        title: 'Mismatched',
        verificationType: 'sms-otp',
        options: {},
      },
    });
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'email', verifier: mismatched.name },
    });

    // The email channel has no adapter registered in this plugin, so the request must fail loudly.
    const res = await sendCode({ action: 'signUp', receiver: 'someone@example.com' });
    expect(res.status).toBe(400);
  });

  it('keeps the code usable when the username is already taken', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });
    await db.getRepository('users').create({
      values: { username: 'zhangsan', phone: '13800138011', password: 'p@ssword1' },
    });

    await sendCode({ action: 'signUp', receiver: '13800138012' });
    const code = await getCode('auth:signUp', '13800138012');
    expect(code).toBeDefined();

    const duplicated = await postAsAuthenticator('/auth:signUp').send({
      username: 'zhangsan',
      phone: '13800138012',
      password: 'p@ssword1',
      confirm_password: 'p@ssword1',
      code,
    });
    expect(duplicated.statusCode).toBe(400);
    expect(duplicated.body.errors[0].message).toMatch(/already registered|已被注册/);

    // The taken username is rejected before the code is verified, so the same code still signs up.
    const accepted = await postAsAuthenticator('/auth:signUp').send({
      username: 'zhaoliu',
      phone: '13800138012',
      password: 'p@ssword1',
      confirm_password: 'p@ssword1',
      code,
    });
    expect(accepted.statusCode).toBe(200);

    const record = await db.getRepository('otpRecords').findOne({
      filter: { action: 'auth:signUp', receiver: '13800138012' },
    });
    expect(record.get('status')).toBe(1);
  });

  it('keeps the code usable when the sign-up payload is rejected', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });

    await sendCode({ action: 'signUp', receiver: '13800138013' });
    const code = await getCode('auth:signUp', '13800138013');

    const mismatch = await postAsAuthenticator('/auth:signUp').send({
      username: 'sunqi',
      phone: '13800138013',
      password: 'p@ssword1',
      confirm_password: 'p@ssword2',
      code,
    });
    expect(mismatch.statusCode).toBe(400);

    const record = await db.getRepository('otpRecords').findOne({
      filter: { action: 'auth:signUp', receiver: '13800138013' },
    });
    expect(record.get('status')).toBe(0);

    const accepted = await postAsAuthenticator('/auth:signUp').send({
      username: 'sunqi',
      phone: '13800138013',
      password: 'p@ssword1',
      confirm_password: 'p@ssword1',
      code,
    });
    expect(accepted.statusCode).toBe(200);
  });

  it('rejects a taken target before the code is sent', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });
    await db.getRepository('users').create({
      values: { username: 'taken', phone: '13800138014', password: 'p@ssword1' },
    });

    const res = await sendCode({ action: 'signUp', receiver: '13800138014' });
    expect(res.status).toBe(400);
    expect(res.body.errors[0].message).toMatch(/already registered|已被注册/);

    // Nothing was delivered and no code record was created, so the visitor is not charged for an SMS.
    expect(FakeProvider.sent).not.toContain('13800138014');
    const records = await db.getRepository('otpRecords').find({ filter: { receiver: '13800138014' } });
    expect(records.length).toBe(0);
  });

  it('counts one receiver, not the whole office network', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });

    // Regression for the office-wide block: ten different numbers from the same client must all pass.
    // The old per-IP quota rejected the sixth request no matter which number it carried.
    for (let index = 0; index < 10; index++) {
      const allowed = await sendCode({ action: 'signUp', receiver: `1390000000${index}` });
      expect(allowed.status).toBe(200);
    }

    await setSendCodeQuota(1);
    const receiver = '13900000099';
    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(200);
    // Spend the pending code first, otherwise the per-receiver cooldown answers instead of the quota.
    await db.getRepository('otpRecords').destroy({ filter: { receiver } });

    const blocked = await sendCode({ action: 'signUp', receiver });
    expect(blocked.status).toBe(429);
    expect(blocked.body.errors[0].message).toMatch(/reached the limit|已达上限/);
    // The message must state the rule, not just "too many": max and window are part of it.
    expect(blocked.body.errors[0].message).toMatch(/10 minutes|10 分钟/);

    const lock = await db
      .getRepository('basicEnhancementThrottleLocks')
      .findOne({ filter: { target: receiver, status: 'locked' } });
    expect(lock).toBeTruthy();
  });

  it('counts a rejected target against the quota of that number', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });
    await setSendCodeQuota(1);
    const phone = '13900000011';
    await db.getRepository('users').create({ values: { username: 'taken-1', phone, password: 'p@ssword1' } });

    // The target is taken, but the request still consumed the quota (anti-enumeration).
    expect((await sendCode({ action: 'signUp', receiver: phone })).status).toBe(400);
    const blocked = await sendCode({ action: 'signUp', receiver: phone });
    expect(blocked.status).toBe(429);
  });

  it('maps the system password policy onto the local shape', () => {
    // Pure mapping: the professional plugin cannot run in this suite, so its options are fed in directly.
    expect(
      normalizePasswordPolicy({ maxSignInAttempts: 3, maxSignInAttemptsInterval: 600, lockoutDuration: 900 }),
    ).toEqual({ mode: 'system', maxSignInAttempts: 3, intervalSeconds: 600, lockoutSeconds: 900 });
    // `0` is the plugin's "No limit" and must not fall back to the default.
    expect(normalizePasswordPolicy({ maxSignInAttempts: 0 })).toEqual({
      mode: 'system',
      maxSignInAttempts: 0,
      intervalSeconds: FALLBACK_POLICY.intervalSeconds,
      lockoutSeconds: 0,
    });
    // A missing lockout means "count and reject, never write a lock row", exactly like the plugin.
    expect(normalizePasswordPolicy({})).toEqual({
      mode: 'system',
      maxSignInAttempts: FALLBACK_POLICY.maxSignInAttempts,
      intervalSeconds: FALLBACK_POLICY.intervalSeconds,
      lockoutSeconds: 0,
    });
  });

  it('reports the password mode so the admin page can point at the right unlock list', async () => {
    const settings = await agent.resource('basicEnhancementThrottle').getSettings({ values: {} });
    expect(settings.status).toBe(200);
    // No password-policy plugin in this app, so the plugin owns both the thresholds and the lock rows.
    expect(settings.body.data.passwordPolicy).toEqual({ ...FALLBACK_POLICY, mode: 'local' });
  });

  it('throttles repeated wrong passwords for one account', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });
    const user = await db.getRepository('users').create({
      values: { username: 'guess-me', phone: '13800138020', password: 'p@ssword1' },
    });

    for (let index = 0; index < 9; index++) {
      const rejected = await postAsAuthenticator('/auth:signIn').send({
        account: 'guess-me',
        password: 'wrong-password',
      });
      expect(rejected.statusCode).toBe(401);
    }

    // The attempt that crosses the quota is already answered as "locked", so the visitor stops retrying.
    const locked = await postAsAuthenticator('/auth:signIn').send({ account: 'guess-me', password: 'wrong-password' });
    expect(locked.statusCode).toBe(423);
    expect(locked.body.errors[0].message).toMatch(/locked|锁定/);

    // While the lock is active the password is not verified at all.
    const blocked = await postAsAuthenticator('/auth:signIn').send({ account: 'guess-me', password: 'wrong-password' });
    expect(blocked.statusCode).toBe(423);

    const row = await db
      .getRepository('basicEnhancementThrottleLocks')
      .findOne({ filter: { scene: 'password', status: 'locked' } });
    expect(row).toBeTruthy();
    expect(row.get('target')).toBe('guess-me');
    // Keyed by user id, so the same account cannot get a fresh budget by typing another identifier.
    expect(row.get('userId')).toBe(user.get('id'));
    expect(row.get('counterKey')).toContain(`sign-in:user:${user.get('id')}:`);
  });

  it('counts the identifier variants of one account as one budget', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });
    await db.getRepository('users').create({
      values: {
        username: 'spell-me',
        email: 'spell-me@example.com',
        phone: '13800138023',
        password: 'p@ssword1',
      },
    });

    // Five failures with the username and five with the email must spend the same counter.
    for (let index = 0; index < 5; index++) {
      await postAsAuthenticator('/auth:signIn').send({ account: 'spell-me', password: 'wrong-password' });
    }
    for (let index = 0; index < 4; index++) {
      await postAsAuthenticator('/auth:signIn').send({ account: 'spell-me@example.com', password: 'wrong-password' });
    }
    const locked = await postAsAuthenticator('/auth:signIn').send({
      account: 'spell-me@example.com',
      password: 'wrong-password',
    });
    expect(locked.statusCode).toBe(423);
  });

  it('counts an unknown account without writing a lock row', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });

    for (let index = 0; index < 10; index++) {
      const rejected = await postAsAuthenticator('/auth:signIn').send({
        account: 'nobody-here',
        password: 'wrong-password',
      });
      expect(rejected.statusCode).toBe(401);
    }

    // There is no user to lock, so the counter keeps refusing the submitted string.
    const blocked = await postAsAuthenticator('/auth:signIn').send({
      account: 'nobody-here',
      password: 'wrong-password',
    });
    expect(blocked.statusCode).toBe(429);
    const rows = await db.getRepository('basicEnhancementThrottleLocks').count({ filter: { scene: 'password' } });
    expect(rows).toBe(0);
  });

  it('releases a password lock through the admin list', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });
    await db.getRepository('users').create({
      values: { username: 'lock-me', phone: '13800138024', password: 'p@ssword1' },
    });

    for (let index = 0; index < 10; index++) {
      await postAsAuthenticator('/auth:signIn').send({ account: 'lock-me', password: 'wrong-password' });
    }
    const locked = await postAsAuthenticator('/auth:signIn').send({ account: 'lock-me', password: 'wrong-password' });
    expect(locked.statusCode).toBe(423);

    const listed = await agent.resource('basicEnhancementThrottle').listLocks({ values: {} });
    const row = (listed.body.data.data as { id: number; target: string; scene: string }[]).find(
      (item) => item.target === 'lock-me' && item.scene === 'password',
    );
    expect(row).toBeTruthy();

    // Releasing resets the counter behind the row, so the correct password is accepted immediately.
    const released = await agent.resource('basicEnhancementThrottle').releaseLocks({ values: { ids: [row.id] } });
    expect(released.body.data.released).toBe(1);
    const accepted = await postAsAuthenticator('/auth:signIn').send({ account: 'lock-me', password: 'p@ssword1' });
    expect(accepted.statusCode).toBe(200);
  });

  it('a correct password clears the failure counter', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });
    await db.getRepository('users').create({
      values: { username: 'clear-me', phone: '13800138021', password: 'p@ssword1' },
    });

    for (let index = 0; index < 5; index++) {
      await postAsAuthenticator('/auth:signIn').send({ account: 'clear-me', password: 'wrong-password' });
    }
    const accepted = await postAsAuthenticator('/auth:signIn').send({ account: 'clear-me', password: 'p@ssword1' });
    expect(accepted.statusCode).toBe(200);

    for (let index = 0; index < 5; index++) {
      const rejected = await postAsAuthenticator('/auth:signIn').send({
        account: 'clear-me',
        password: 'wrong-password',
      });
      expect(rejected.statusCode).toBe(401);
    }
  });

  it('releases a throttled receiver through the admin list', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });
    await setSendCodeQuota(1);
    const receiver = '13900000031';

    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(200);
    await db.getRepository('otpRecords').destroy({ filter: { receiver } });
    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(429);

    const listed = await agent.resource('basicEnhancementThrottle').listLocks({ values: {} });
    expect(listed.status).toBe(200);
    const row = listed.body.data.data.find((item: { target: string }) => item.target === receiver);
    expect(row).toBeTruthy();

    const released = await agent.resource('basicEnhancementThrottle').releaseLocks({ values: { ids: [row.id] } });
    expect(released.status).toBe(200);
    expect(released.body.data.released).toBe(1);

    // Counter reset + unused code spent ⇒ the next request is accepted again.
    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(200);
  });

  it('expires the lock once the window elapses so sending recovers', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });
    await setSendCodeQuota(1, 1);
    const receiver = '13900000051';

    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(200);
    await db.getRepository('otpRecords').destroy({ filter: { receiver } });
    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(429);
    expect(
      (await db.getRepository('basicEnhancementThrottleLocks').findOne({ filter: { target: receiver } })).get('status'),
    ).toBe('locked');

    // Past the window the counter is gone: the list must stop reporting "locked" and sending recovers.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const listed = await agent.resource('basicEnhancementThrottle').listLocks({ values: { status: 'locked' } });
    expect((listed.body.data.data as { target: string }[]).find((item) => item.target === receiver)).toBeFalsy();
    expect(
      (await db.getRepository('basicEnhancementThrottleLocks').findOne({ filter: { target: receiver } })).get('status'),
    ).toBe('expired');
    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(200);
  });

  it('stores the quota and disables it when set to zero', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });

    const saved = await agent.resource('basicEnhancementThrottle').updateSettings({ values: { sendCodeMax: 0 } });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toEqual({
      sendCodeMax: 0,
      sendCodeWindowSeconds: 0,
      passwordMaxAttempts: 10,
      passwordWindowSeconds: 300,
      passwordLockoutSeconds: 300,
    });

    // Disabled quota: the same receiver may ask again as soon as its code is spent.
    const receiver = '13900000041';
    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(200);
    await db.getRepository('otpRecords').destroy({ filter: { receiver } });
    expect((await sendCode({ action: 'signUp', receiver })).status).toBe(200);
    const locks = await db.getRepository('basicEnhancementThrottleLocks').count({ filter: { target: receiver } });
    expect(locks).toBe(0);
  });
  it('normalises the local password limit and keeps 0 meaningful', () => {
    expect(
      normalizeThrottleSettings({ passwordMaxAttempts: 3, passwordWindowSeconds: 60, passwordLockoutSeconds: 30 }),
    ).toMatchObject({ passwordMaxAttempts: 3, passwordWindowSeconds: 60, passwordLockoutSeconds: 30 });
    // 0 attempts turns the limit off; the stored numbers are kept for when it is switched back on.
    expect(normalizeThrottleSettings({ passwordMaxAttempts: 0 })).toMatchObject({
      passwordMaxAttempts: 0,
      passwordWindowSeconds: 300,
      passwordLockoutSeconds: 300,
    });
    // While the limit is on, a window below the floor is lifted: a 1 second window would count almost nothing.
    expect(normalizeThrottleSettings({ passwordMaxAttempts: 5, passwordWindowSeconds: 1 })).toMatchObject({
      passwordWindowSeconds: 30,
    });
    // Values are bounded, so a typo cannot stall the limiter for a year.
    expect(normalizeThrottleSettings({ passwordMaxAttempts: 9999, passwordLockoutSeconds: 999999 })).toMatchObject({
      passwordMaxAttempts: 100,
      passwordLockoutSeconds: 86400,
    });
  });

  it('applies the configured local password limit', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });
    await db.getRepository('users').create({
      values: { username: 'cfg-me', phone: '13800138025', password: 'p@ssword1' },
    });

    const saved = await agent.resource('basicEnhancementThrottle').updateSettings({
      values: {
        sendCodeMax: 5,
        sendCodeWindowSeconds: 600,
        passwordMaxAttempts: 3,
        passwordWindowSeconds: 60,
        passwordLockoutSeconds: 30,
      },
    });
    expect(saved.status).toBe(200);

    // The sign-in path must read the configured numbers, not the shipped constants.
    const settings = await agent.resource('basicEnhancementThrottle').getSettings({ values: {} });
    expect(settings.body.data.passwordPolicy).toEqual({
      mode: 'local',
      maxSignInAttempts: 3,
      intervalSeconds: 60,
      lockoutSeconds: 30,
    });

    for (let index = 0; index < 2; index++) {
      const rejected = await postAsAuthenticator('/auth:signIn').send({
        account: 'cfg-me',
        password: 'wrong-password',
      });
      expect(rejected.statusCode).toBe(401);
    }
    const locked = await postAsAuthenticator('/auth:signIn').send({ account: 'cfg-me', password: 'wrong-password' });
    expect(locked.statusCode).toBe(423);

    const row = await db.getRepository('basicEnhancementThrottleLocks').findOne({ filter: { scene: 'password' } });
    expect(row).toBeTruthy();
    expect(row.get('maxCount')).toBe(3);
    expect(row.get('windowSeconds')).toBe(60);
    // The lock lasts the configured 30 seconds, not the old fixed five minutes.
    const remaining = Math.round((new Date(row.get('expiresAt') as string).getTime() - Date.now()) / 1000);
    expect(remaining).toBeGreaterThan(20);
    expect(remaining).toBeLessThanOrEqual(31);
  });

  it('turns the local password limit off when 0 attempts is configured', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });
    await db.getRepository('users').create({
      values: { username: 'off-me', phone: '13800138026', password: 'p@ssword1' },
    });
    await agent.resource('basicEnhancementThrottle').updateSettings({
      values: {
        sendCodeMax: 5,
        sendCodeWindowSeconds: 600,
        passwordMaxAttempts: 0,
        passwordWindowSeconds: 300,
        passwordLockoutSeconds: 300,
      },
    });

    for (let index = 0; index < 12; index++) {
      const rejected = await postAsAuthenticator('/auth:signIn').send({
        account: 'off-me',
        password: 'wrong-password',
      });
      expect(rejected.statusCode).toBe(401);
    }
    const rows = await db.getRepository('basicEnhancementThrottleLocks').count({ filter: { scene: 'password' } });
    expect(rows).toBe(0);
  });
  it('never creates the password policy tables while that plugin is absent', async () => {
    // The collections only exist once `plugin-password-policy` is loaded; without them the helper must stay
    // a no-op instead of inventing a schema the professional plugin would then fight over.
    expect(app.pm.get('password-policy')).toBeFalsy();
    expect(db.getCollection('passwordPolicy')).toBeFalsy();

    await ensurePasswordPolicyTables(app as unknown as Application);

    expect(db.getCollection('passwordPolicy')).toBeFalsy();
    expect(db.getCollection('lockedUsers')).toBeFalsy();
  });
});
