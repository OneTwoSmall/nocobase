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

  it('throttles a client that requests too many codes', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });

    for (let index = 0; index < 5; index++) {
      const allowed = await sendCode({ action: 'signUp', receiver: `1390000000${index}` });
      expect(allowed.status).toBe(200);
    }

    const blocked = await sendCode({ action: 'signUp', receiver: '13900000009' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.errors[0].message).toMatch(/Too many requests|请求过于频繁/);
  });

  it('counts a rejected target against the quota', async () => {
    await createAuthenticator({
      verification: { signUp: { enabled: true }, channel: 'sms', verifier: verifier.name },
    });
    const takenPhones = ['13900000011', '13900000012', '13900000013', '13900000014', '13900000015'];
    for (const [index, phone] of takenPhones.entries()) {
      await db.getRepository('users').create({ values: { username: `taken-${index}`, phone, password: 'p@ssword1' } });
    }

    for (const phone of takenPhones) {
      const rejected = await sendCode({ action: 'signUp', receiver: phone });
      expect(rejected.status).toBe(400);
    }

    // A free number is now rejected by the per-IP quota, which proves the 400 responses were counted too.
    const blocked = await sendCode({ action: 'signUp', receiver: '13900000019' });
    expect(blocked.status).toBe(429);
  });

  it('throttles repeated wrong passwords for one account', async () => {
    await createAuthenticator({ verification: { channel: 'none' } });
    await db.getRepository('users').create({
      values: { username: 'guess-me', phone: '13800138020', password: 'p@ssword1' },
    });

    for (let index = 0; index < 10; index++) {
      const rejected = await postAsAuthenticator('/auth:signIn').send({
        account: 'guess-me',
        password: 'wrong-password',
      });
      expect(rejected.statusCode).toBe(401);
    }

    const blocked = await postAsAuthenticator('/auth:signIn').send({ account: 'guess-me', password: 'wrong-password' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body.errors[0].message).toMatch(/Too many failed attempts|失败次数过多/);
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
});
