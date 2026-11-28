/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import SubmailProvider from '../sms-submail';

const response = (body: unknown) => ({
  status: 200,
  statusText: 'OK',
  json: async () => body,
});

describe('submail sms provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts the template message and returns the send id', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 'success', send_id: 'send-1' }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new SubmailProvider({ appid: 'app-1', appkey: 'key-1', project: 'proj-1' });
    const sendId = await provider.send('13800138000', { code: '123456' });

    expect(sendId).toBe('send-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api-v4.mysubmail.com/sms/xsend');
    expect(init.method).toBe('POST');
    const body = init.body as URLSearchParams;
    expect(body.get('appid')).toBe('app-1');
    expect(body.get('to')).toBe('13800138000');
    expect(body.get('project')).toBe('proj-1');
    expect(body.get('signature')).toBe('key-1');
    expect(JSON.parse(String(body.get('vars')))).toEqual({ code: '123456' });
  });

  it('uses the configured endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 'success', send_id: 'send-2' }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new SubmailProvider({
      appid: 'a',
      appkey: 'k',
      project: 'p',
      endpoint: 'https://example.com/sms/xsend',
    });
    await provider.send('+8613800138000', { code: '1' });

    expect(fetchMock.mock.calls[0][0]).toBe('https://example.com/sms/xsend');
    expect((fetchMock.mock.calls[0][1].body as URLSearchParams).get('to')).toBe('+8613800138000');
  });

  it('classifies invalid phone numbers as InvalidReceiver', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ status: 'error', code: 121, msg: '手机号格式错误' })));

    const provider = new SubmailProvider({ appid: 'a', appkey: 'k', project: 'p' });
    await expect(provider.send('1', { code: '1' })).rejects.toMatchObject({ name: 'InvalidReceiver' });
  });

  it('classifies frequency limits as RateLimit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ status: 'error', code: 130, msg: 'too many requests' })),
    );

    const provider = new SubmailProvider({ appid: 'a', appkey: 'k', project: 'p' });
    await expect(provider.send('13800138000', { code: '1' })).rejects.toMatchObject({ name: 'RateLimit' });
  });

  it('keeps other failures generic so credentials never leak', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ status: 'error', code: 103, msg: 'signature error' })));

    const provider = new SubmailProvider({ appid: 'a', appkey: 'secret', project: 'p' });
    await expect(provider.send('13800138000', { code: '1' })).rejects.toMatchObject({ name: 'Error' });
  });
});
