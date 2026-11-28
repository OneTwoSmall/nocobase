/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockServer, MockServer } from '@nocobase/test';

const ok = (body: unknown) => ({
  status: 200,
  statusText: 'OK',
  json: async () => body,
});

/**
 * `smsSubmail:testSend` is the endpoint behind the "Send test message" button: it must deliver with
 * the settings posted from the drawer and report the provider's reason when it fails.
 */
describe('smsSubmail:testSend', () => {
  let app: MockServer;
  let agent: ReturnType<MockServer['agent']>;

  const settings = { appid: 'a', appkey: 'k', project: 'p' };

  beforeAll(async () => {
    app = await createMockServer({
      plugins: [
        'field-sort',
        'users',
        'auth',
        'acl',
        'error-handler',
        'verification',
        'data-source-manager',
        '@onetwosmall/plugin-sms-submail',
      ],
    });
    agent = app.agent();
    // The action is root-only in production; open it for this suite so the logic can be exercised
    // without minting an admin session.
    app.acl.allow('smsSubmail', 'testSend');
  });

  afterAll(async () => {
    await app.destroy();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends with the posted settings and returns the generated code', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ status: 'success', send_id: 'sid-1' }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await agent.resource('smsSubmail').testSend({ values: { phone: '13800138000', settings } });

    expect(res.status).toBe(200);
    expect(res.body.data.code).toMatch(/^\d{6}$/);
    const body = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(body.get('appid')).toBe('a');
    expect(body.get('project')).toBe('p');
    expect(JSON.parse(String(body.get('vars')))).toEqual({ code: res.body.data.code });
  });

  it('surfaces the provider reason so the admin can fix the settings', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({ status: 'error', code: 103, msg: 'signature error' })));

    const res = await agent.resource('smsSubmail').testSend({ values: { phone: '13800138000', settings } });

    expect(res.status).toBe(400);
    expect(res.body.errors[0].code).toBe('TEST_SEND_FAILED');
    expect(res.body.errors[0].message).toContain('103');
    expect(res.body.errors[0].message).toContain('signature error');
  });

  it('rejects a missing or malformed phone number', async () => {
    const missing = await agent.resource('smsSubmail').testSend({ values: { settings } });
    expect(missing.status).toBe(400);
    expect(missing.body.errors[0].message).toBe('Please enter a phone number');

    const malformed = await agent.resource('smsSubmail').testSend({ values: { phone: 'abc', settings } });
    expect(malformed.status).toBe(400);
    expect(malformed.body.errors[0].message).toBe('Please enter a valid phone number');
  });

  it('rejects incomplete settings before calling the provider', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await agent
      .resource('smsSubmail')
      .testSend({ values: { phone: '13800138000', settings: { appid: 'a' } } });

    expect(res.status).toBe(400);
    expect(res.body.errors[0].message).toBe('App ID, App Key and Project ID are required before testing');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
