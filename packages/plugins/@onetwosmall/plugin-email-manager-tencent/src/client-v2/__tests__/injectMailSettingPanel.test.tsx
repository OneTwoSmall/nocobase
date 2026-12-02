/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TencentExmailPanel } from '../components/TencentExmailPanel';
import {
  MAIL_SETTING_BLOCK_MODEL,
  createMailSettingWrapper,
  injectTencentPanelIntoMailSettings,
  type RenderableModelClass,
} from '../models/injectMailSettingPanel';

class FakeHostBlockModel {
  render() {
    return 'HOST_SETTINGS';
  }
}

const HostClass = FakeHostBlockModel as unknown as RenderableModelClass;

describe('createMailSettingWrapper', () => {
  it('keeps the host settings and appends the Tencent Exmail panel', () => {
    const Wrapped = createMailSettingWrapper(HostClass);
    const instance = new Wrapped();

    expect(instance).toBeInstanceOf(FakeHostBlockModel);

    const element = instance.render() as React.ReactElement<{ children: React.ReactNode[] }>;
    const children = React.Children.toArray(element.props.children);

    expect(children[0]).toBe('HOST_SETTINGS');
    expect(React.isValidElement(children[1])).toBe(true);
    expect((children[1] as React.ReactElement).type).toBe(TencentExmailPanel);
  });
});

describe('injectTencentPanelIntoMailSettings', () => {
  it('registers the wrapper under the email manager block name', async () => {
    const engine = {
      getModelClassAsync: vi.fn(async () => FakeHostBlockModel),
      registerModels: vi.fn(),
    };

    await expect(injectTencentPanelIntoMailSettings(engine, { attempts: 1 })).resolves.toBe(true);

    expect(engine.getModelClassAsync).toHaveBeenCalledWith(MAIL_SETTING_BLOCK_MODEL);
    expect(engine.registerModels).toHaveBeenCalledWith({
      [MAIL_SETTING_BLOCK_MODEL]: expect.any(Function),
    });
    // The registered class must still render the host part, otherwise the mail settings popup would lose its content.
    const registered = engine.registerModels.mock.calls[0][0][MAIL_SETTING_BLOCK_MODEL] as RenderableModelClass;
    expect(new registered()).toBeInstanceOf(FakeHostBlockModel);
  });

  it('gives up quietly when the host block never shows up', async () => {
    const engine = {
      getModelClassAsync: vi.fn(async () => undefined),
      registerModels: vi.fn(),
    };

    await expect(injectTencentPanelIntoMailSettings(engine, { attempts: 2, delayMs: 1 })).resolves.toBe(false);
    expect(engine.registerModels).not.toHaveBeenCalled();
  });

  it('retries until the host plugin has registered its model loader', async () => {
    const engine = {
      getModelClassAsync: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValue(FakeHostBlockModel),
      registerModels: vi.fn(),
    };

    await expect(injectTencentPanelIntoMailSettings(engine, { attempts: 5, delayMs: 1 })).resolves.toBe(true);
    expect(engine.getModelClassAsync).toHaveBeenCalledTimes(3);
    expect(engine.registerModels).toHaveBeenCalledTimes(1);
  });
});
