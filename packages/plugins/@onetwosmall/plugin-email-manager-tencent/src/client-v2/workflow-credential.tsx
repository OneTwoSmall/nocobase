/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { KeyOutlined } from '@ant-design/icons';
import { TENCENT_CREDENTIAL_NODE_TYPE } from '../constants';

type WorkflowInstructionBase = new () => object;

interface WorkflowClientPluginLike {
  instructions?: { get(type: string): unknown };
  registerInstruction?(type: string, instruction: unknown): void;
}

export interface WorkflowCredentialOptions {
  app: { pm: { get(name: string): unknown } };
  t: (key: string) => string;
  logger?: { warn(message: string, meta?: Record<string, unknown>): void };
}

/**
 * The base class of the workflow instructions, taken from an already registered node.
 *
 * Importing `@nocobase/plugin-workflow/client-v2` is not an option: an installed plugin bundle cannot resolve the host
 * package (the dynamic import fails at runtime), and a static one would break this plugin whenever the workflow plugin
 * is disabled. Every instruction instance carries its class, which is exactly what `registerInstruction` instantiates.
 */
function resolveInstructionBase(workflow: WorkflowClientPluginLike): WorkflowInstructionBase | undefined {
  for (const type of ['mailer', 'sql', 'create', 'update', 'delay']) {
    const instance = workflow.instructions?.get(type);
    const constructor = (instance as { constructor?: unknown } | undefined)?.constructor;
    if (typeof constructor === 'function' && constructor !== Object) {
      return constructor as WorkflowInstructionBase;
    }
  }
  return undefined;
}

/**
 * Adds the "Tencent Exmail credential" node to the workflow canvas.
 *
 * The node's own output variables carry the resolved password, so a mailer node picks
 * `{{$jobsMapByNodeKey.<nodeKey>.password}}` from "Node data" - there is no separate system variable.
 */
export async function registerWorkflowCredentialNode({ app, t, logger }: WorkflowCredentialOptions) {
  const workflow = app.pm.get('workflow') as WorkflowClientPluginLike | undefined;
  if (!workflow?.registerInstruction) {
    return { status: 'no-plugin' as const };
  }

  const Instruction = resolveInstructionBase(workflow);
  if (!Instruction) {
    logger?.warn('Tencent Exmail workflow node could not find a base instruction to extend');
    return { status: 'failed' as const, error: 'no base instruction' };
  }

  class TencentCredentialInstruction extends Instruction {
    type = TENCENT_CREDENTIAL_NODE_TYPE;

    title = t('Tencent Exmail credential');

    group = 'extended';

    description = t('Resolve a bound Tencent Exmail mailbox from conditions and use it in a mailer node.');

    icon = (<KeyOutlined />);

    FieldsetLoader = () =>
      import('./components/TencentCredentialFieldset').then((module) => ({
        default: module.TencentCredentialFieldset,
      }));

    createDefaultConfig() {
      return { filter: {} };
    }

    useVariables({ key, title }: { key: string; title?: string }) {
      const label = (name: string) => `${title ?? key} / ${name}`;
      return {
        value: key,
        label: title,
        children: [
          { value: 'password', label: label(t('Password')) },
          { value: 'email', label: label(t('Mailbox address')) },
          { value: 'userId', label: label(t('User ID')) },
          { value: 'smtp.host', label: label('SMTP host') },
          { value: 'smtp.port', label: label('SMTP port') },
          { value: 'smtp.secure', label: label('SMTP secure') },
          { value: 'smtp.user', label: label('SMTP user') },
        ],
      };
    }
  }

  workflow.registerInstruction(TENCENT_CREDENTIAL_NODE_TYPE, TencentCredentialInstruction);
  return { status: 'registered' as const };
}
