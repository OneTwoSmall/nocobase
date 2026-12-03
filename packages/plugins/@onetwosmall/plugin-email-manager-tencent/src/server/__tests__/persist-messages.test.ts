/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { MappedMailMessage, ProviderLogger } from '../../types';
import type { TencentExmail } from '../tencent-exmail';

const logger: ProviderLogger = { info() {}, warn() {}, error() {} };

/** `withOutgoingCopiesDropped` is private; the filter is the unit under test, so it is reached through a cast. */
type DropCopies = (messages: MappedMailMessage[]) => Promise<MappedMailMessage[]>;

function message(overrides: Partial<MappedMailMessage>): MappedMailMessage {
  return {
    email: 'bob@corp.com',
    userId: 7,
    mailId: '<m1@corp>',
    rawId: 'INBOX:1',
    boxType: 'in',
    ...overrides,
  } as unknown as MappedMailMessage;
}

/** Builds the adapter with a repository reporting the given mailIds as already sitting in the inbox. */
async function loadDropCopies(inboxMailIds: string[]) {
  const find = vi.fn(async () => inboxMailIds.map((mailId) => ({ mailId })));
  const { TencentExmail: Adapter } = await import('../tencent-exmail');
  const adapter = new Adapter({
    db: { getRepository: () => ({ find }) } as never,
    account: { id: 1, userId: 7, email: 'bob@corp.com', tokens: { password: 'secret' }, config: {} } as never,
    logger,
    createClient: () => {
      throw new Error('this path must not touch IMAP');
    },
    sendMail: async () => ({ messageId: '<mock@corp.com>' }),
  });
  return {
    dropCopies: (adapter as unknown as { withOutgoingCopiesDropped: DropCopies }).withOutgoingCopiesDropped.bind(
      adapter,
    ),
    find,
  };
}

describe('withOutgoingCopiesDropped', () => {
  it('drops the sent copy of a mail the inbox already holds', async () => {
    const { dropCopies } = await loadDropCopies(['<m1@corp>']);

    const kept = await dropCopies([
      message({ boxType: 'in', rawId: 'INBOX:9', mailId: '<m1@corp>' }),
      message({ boxType: 'out', rawId: 'Sent Messages:5', mailId: '<m1@corp>' }),
    ]);

    expect(kept.map((item) => item.rawId)).toEqual(['INBOX:9']);
  });

  it('keeps a sent copy whose mail is not in the inbox', async () => {
    const { dropCopies, find } = await loadDropCopies([]);

    const kept = await dropCopies([message({ boxType: 'out', rawId: 'Sent Messages:5' })]);

    expect(kept.map((item) => item.rawId)).toEqual(['Sent Messages:5']);
    expect(find).toHaveBeenCalled();
  });

  it('never drops an inbox copy', async () => {
    const { dropCopies } = await loadDropCopies(['<m1@corp>']);

    const kept = await dropCopies([message({ boxType: 'in', rawId: 'INBOX:9', mailId: '<m1@corp>' })]);

    expect(kept.map((item) => item.rawId)).toEqual(['INBOX:9']);
  });

  it('skips the lookup entirely when nothing is outgoing', async () => {
    const { dropCopies, find } = await loadDropCopies(['<m1@corp>']);

    await dropCopies([message({ boxType: 'in' })]);

    expect(find).not.toHaveBeenCalled();
  });
});

/** Heavier fake: `linkSentCopies` only needs `update` and `destroy` on top of the lookup. */
async function loadLinkSentCopies(inboxMailIds: string[] = []) {
  const find = vi.fn(async () => inboxMailIds.map((mailId) => ({ mailId })));
  const update = vi.fn(async () => undefined);
  const destroy = vi.fn(async () => undefined);
  const { TencentExmail: Adapter } = await import('../tencent-exmail');
  const adapter = new Adapter({
    db: { getRepository: () => ({ find, update, destroy }) } as never,
    account: { id: 1, userId: 7, email: 'bob@corp.com', tokens: { password: 'secret' }, config: {} } as never,
    logger,
    createClient: () => {
      throw new Error('this path must not touch IMAP');
    },
    sendMail: async () => ({ messageId: '<mock@corp.com>' }),
  });
  return {
    link: (
      adapter as unknown as {
        linkSentCopies: (kept: MappedMailMessage[], dropped: MappedMailMessage[]) => Promise<void>;
      }
    ).linkSentCopies.bind(adapter),
    update,
    destroy,
  };
}

const stampedId = '<A254F126CDEA62B1+generated@corp.com>';
const ourId = '<generated@corp.com>';

describe('linkSentCopies', () => {
  it('renames the row a send wrote to the id Exmail stamped on the copy', async () => {
    const { link, update } = await loadLinkSentCopies();

    await link([message({ boxType: 'out', rawId: 'Sent Messages:9', mailId: stampedId })], []);

    expect(update).toHaveBeenCalledWith({
      values: { mailId: stampedId },
      filter: { email: 'bob@corp.com', userId: 7, mailId: ourId },
      individualHooks: false,
    });
  });

  it('removes the row when the inbox already holds the mail (mail sent to oneself)', async () => {
    const { link, update, destroy } = await loadLinkSentCopies([stampedId]);

    await link([], [message({ boxType: 'out', rawId: 'Sent Messages:9', mailId: stampedId })]);

    expect(update).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledWith({ filter: { email: 'bob@corp.com', userId: 7, mailId: ourId } });
  });

  it('leaves ids alone that Exmail did not stamp', async () => {
    const { link, update, destroy } = await loadLinkSentCopies();

    await link([message({ boxType: 'out', rawId: 'Sent Messages:9', mailId: '<plain@corp.com>' })], []);

    expect(update).not.toHaveBeenCalled();
    expect(destroy).not.toHaveBeenCalled();
  });
});
