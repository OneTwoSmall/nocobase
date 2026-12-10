/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DEFAULT_SERVERS, PROVIDER_TYPE_TENCENT_EXMAIL } from '../../constants';
import type { ProviderLogger, ServerEndpoint } from '../../types';

/** `JOB_STATUS` of `@nocobase/plugin-workflow`; only the two values this node returns. */
const STATUS_RESOLVED = 1;
const STATUS_FAILED = -1;

interface CredentialAccountRow {
  id?: string | number;
  email?: string;
  userId?: string | number;
  tokens?: { password?: string } | null;
  config?: { servers?: { smtp?: Partial<ServerEndpoint> } } | null;
}

interface MailAccountRepositoryLike {
  find(args?: Record<string, unknown>): Promise<CredentialAccountRow[]>;
}

export interface CredentialDatabaseLike {
  getRepository(name: string): MailAccountRepositoryLike;
}

/** The filter the node stores; every field may contain a workflow variable and is resolved before the query. */
export interface CredentialNodeFilter {
  userId?: unknown;
  email?: unknown;
}

export interface CredentialNodeContext {
  id?: string | number;
  config?: { filter?: CredentialNodeFilter } | null;
}

/** The parts of `Processor` this node uses. */
export interface CredentialProcessorLike {
  execution?: { id?: string | number; workflowId?: string | number };
  getParsedValue(value: unknown, nodeId?: unknown): unknown;
}

export interface CredentialInstructionOptions {
  db: CredentialDatabaseLike;
  logger: ProviderLogger;
}

function toQuery(filter: CredentialNodeFilter) {
  const query: Record<string, unknown> = { type: PROVIDER_TYPE_TENCENT_EXMAIL };
  if (filter.userId !== undefined && filter.userId !== null && `${filter.userId}`.trim() !== '') {
    query.userId = filter.userId;
  }
  if (filter.email !== undefined && filter.email !== null && `${filter.email}`.trim() !== '') {
    query.email = `${filter.email}`.trim();
  }
  return query;
}

/**
 * Workflow node that resolves one bound Tencent Exmail account from user supplied conditions.
 *
 * The filter is resolved through the workflow engine first, so `用户 ID = {{$context.申请人ID}}` picks the mailbox of that
 * user at run time. The result carries everything a mailer node needs - including the client specific password, which is
 * therefore selectable from the node's output variables (`{{$jobsMapByNodeKey.<key>.password}}`). Note that NocoBase
 * stores a node result in `jobs.result` and shows it on the execution page, so the password is visible to whoever may
 * read workflow executions.
 */
export function createTencentExmailCredentialInstruction({ db, logger }: CredentialInstructionOptions) {
  return class TencentExmailCredentialInstruction {
    constructor(readonly workflow?: unknown) {}

    async run(node: CredentialNodeContext, input?: unknown, processor?: CredentialProcessorLike) {
      if (!processor) {
        return { status: STATUS_FAILED, result: { message: 'No workflow processor available' } };
      }
      const filter = (processor.getParsedValue(node.config?.filter || {}, node.id) || {}) as CredentialNodeFilter;
      const query = toQuery(filter);
      const accounts = await db.getRepository('mailAccounts').find({ filter: query, sort: ['-updatedAt'], limit: 1 });
      const account = accounts[0];
      const password = `${account?.tokens?.password ?? ''}`;

      if (!account || !password) {
        logger.warn('Tencent Exmail credential node found no matching mailbox', {
          filter: query,
          executionId: processor.execution?.id,
        });
        return {
          status: STATUS_FAILED,
          result: {
            message: 'No Tencent Exmail mailbox with a stored client specific password matches the conditions',
            filter: query,
          },
        };
      }

      const smtp = { ...DEFAULT_SERVERS.smtp, ...(account.config?.servers?.smtp || {}) };
      logger.info('Tencent Exmail credential resolved for a workflow', {
        email: account.email,
        accountId: account.id,
        workflowId: processor.execution?.workflowId,
        executionId: processor.execution?.id,
      });

      return {
        status: STATUS_RESOLVED,
        result: {
          email: account.email,
          userId: account.userId,
          password,
          smtp: { host: smtp.host, port: smtp.port, secure: smtp.secure, user: account.email },
        },
      };
    }
  };
}

export type TencentExmailCredentialInstruction = ReturnType<typeof createTencentExmailCredentialInstruction>;
