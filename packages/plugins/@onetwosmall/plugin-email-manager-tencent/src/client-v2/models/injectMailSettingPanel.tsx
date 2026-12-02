/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { TencentExmailPanel } from '../components/TencentExmailPanel';

/** Name the email manager uses for the block inside its "Email settings" popup. */
export const MAIL_SETTING_BLOCK_MODEL = 'MailSettingBlockModel';

export interface RenderableModel {
  render(): React.ReactNode;
}

export type RenderableModelClass = new (...args: never[]) => RenderableModel;

export interface FlowEngineLike {
  getModelClassAsync(name: string): Promise<unknown>;
  registerModels(models: Record<string, unknown>): void;
}

/**
 * Builds a subclass of the email manager's settings block that renders the host UI plus the Tencent Exmail panel.
 *
 * The host settings page lists only its own OAuth providers (the Gmail/Outlook buttons are hardcoded), and it exposes no
 * provider registry, so the panel is appended to the block instead of being added to that list. `super.render()` keeps
 * the host part exactly as shipped.
 */
export function createMailSettingWrapper(HostBlockModel: RenderableModelClass): RenderableModelClass {
  return class extends HostBlockModel {
    render() {
      return (
        <>
          {super.render()}
          <TencentExmailPanel />
        </>
      );
    }
  };
}

/**
 * Replaces `MailSettingBlockModel` with the wrapper above.
 *
 * The mail manager page builds its "Email settings" popup from a bundled JSON that references the block by name, so the
 * only way to reach that popup without touching the host is to register a class under the same name. `registerModels`
 * overwrites an existing entry and `ensureModel` prefers already resolved classes, which keeps the replacement sticky.
 *
 * Plugin load order is not guaranteed, hence the bounded retries: the host registers its loader during its own `load()`,
 * and the popup is only created when a user opens it, long after this resolves.
 */
export async function injectTencentPanelIntoMailSettings(
  flowEngine: FlowEngineLike,
  { attempts = 5, delayMs = 300 }: { attempts?: number; delayMs?: number } = {},
): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const hostBlockModel = (await flowEngine.getModelClassAsync(MAIL_SETTING_BLOCK_MODEL)) as
      | RenderableModelClass
      | undefined;
    if (hostBlockModel) {
      flowEngine.registerModels({ [MAIL_SETTING_BLOCK_MODEL]: createMailSettingWrapper(hostBlockModel) });
      return true;
    }
    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return false;
}
