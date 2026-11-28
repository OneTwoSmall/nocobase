/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import VerificationPlugin from '@nocobase/plugin-verification';
import { createMockServer, MockServer } from '@nocobase/test';
import { PROVIDER_TYPE_SMS_SUBMAIL } from '../../constants';

/**
 * Contract check: enabling the plugin must make `Submail SMS` selectable in the SMS provider list
 * that the verifier drawer reads (`smsOTPProviders:list`).
 */
describe('plugin-sms-submail registration', () => {
  let app: MockServer;

  beforeAll(async () => {
    app = await createMockServer({
      plugins: [
        'field-sort',
        'users',
        'auth',
        'verification',
        'acl',
        'data-source-manager',
        '@onetwosmall/plugin-sms-submail',
      ],
    });
  });

  afterAll(async () => {
    await app.destroy();
  });

  it('registers the submail provider into the verification plugin', () => {
    const verification = app.pm.get('verification') as VerificationPlugin;
    const providers = verification.smsOTPProviderManager.listProviders();
    expect(providers).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: PROVIDER_TYPE_SMS_SUBMAIL, title: 'Submail SMS' })]),
    );
  });
});
