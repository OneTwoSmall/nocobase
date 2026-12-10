/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { TENCENT_CREDENTIAL_NODE_TYPE } from '../../constants';
import type { ProviderLogger } from '../../types';
import { createTencentExmailCredentialInstruction } from './credential-instruction';
import type { CredentialDatabaseLike } from './credential-instruction';

export type { CredentialDatabaseLike } from './credential-instruction';

/** The only part of `@nocobase/plugin-workflow` this module touches. */
export interface WorkflowPluginLike {
  registerInstruction?: (
    type: string,
    instruction: new (workflow: unknown) => { run: (node: never, input: never, processor: never) => Promise<unknown> },
  ) => void;
}

export interface RegisterCredentialNodeOptions {
  db: CredentialDatabaseLike;
  logger: ProviderLogger;
  getWorkflowPlugin: () => WorkflowPluginLike | undefined;
}

const registered = new Set<string>();

/**
 * Publishes the credential node to the workflow plugin.
 *
 * Returns `false` when the workflow plugin is disabled, which is a normal configuration; the rest of this plugin keeps
 * working without it.
 */
export function registerTencentCredentialNode({ db, logger, getWorkflowPlugin }: RegisterCredentialNodeOptions) {
  const workflow = getWorkflowPlugin();
  if (!workflow?.registerInstruction) {
    return false;
  }
  if (registered.has(TENCENT_CREDENTIAL_NODE_TYPE)) {
    return true;
  }

  workflow.registerInstruction(TENCENT_CREDENTIAL_NODE_TYPE, createTencentExmailCredentialInstruction({ db, logger }));
  registered.add(TENCENT_CREDENTIAL_NODE_TYPE);
  return true;
}
