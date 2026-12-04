/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ImapFlow, type ImapFlowOptions, type SearchObject } from 'imapflow';
import type {
  FetchedFlags,
  FetchedMessage,
  ImapMailClient,
  MailboxDescriptor,
  MailboxState,
  ProviderLogger,
  SearchCriteria,
  ServerEndpoint,
} from '../types';

const CONNECT_TIMEOUT_MS = 30 * 1000;
const SOCKET_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Hard limit for one IMAP command. `socketTimeout` only fires when the socket goes quiet, so a command that the server
 * answers in small pieces - or a mailbox lock that is never granted - would otherwise wait forever and keep the host's
 * `syncing-<email>` guard held, which in turn blocks every later sync.
 */
const COMMAND_TIMEOUT_MS = 90 * 1000;

export interface ImapClientOptions {
  endpoint: ServerEndpoint;
  user: string;
  password: string;
  logger?: ProviderLogger;
}

function toSequenceSet(uids: number[]) {
  return uids.join(',');
}

function flagsToArray(flags?: Set<string>) {
  return flags ? [...flags] : [];
}

/**
 * `ImapMailClient` backed by imapflow.
 *
 * Every mailbox access goes through `getMailboxLock`, which selects the mailbox and serialises commands: the
 * provider only ever uses one connection per sync run, so sequential commands are the intended behaviour.
 */
export class ImapflowMailClient implements ImapMailClient {
  private readonly client: ImapFlow;

  private readonly logger?: ProviderLogger;

  private lastError?: Error;

  constructor({ endpoint, user, password, logger }: ImapClientOptions) {
    this.logger = logger;
    const options: ImapFlowOptions = {
      host: endpoint.host,
      port: endpoint.port,
      secure: endpoint.secure,
      auth: { user, pass: password },
      disableAutoIdle: true,
      greetingTimeout: CONNECT_TIMEOUT_MS,
      socketTimeout: SOCKET_TIMEOUT_MS,
      clientInfo: { name: 'NocoBase email manager (Tencent Exmail)' },
      logger: false,
    };
    this.client = new ImapFlow(options);
    // imapflow emits errors on connection loss; without a listener EventEmitter would throw and take the job down.
    this.client.on('error', (error: Error) => {
      this.lastError = error;
      this.logger?.warn('Tencent Exmail IMAP connection error', { message: error?.message });
    });
  }

  async connect() {
    try {
      await this.client.connect();
    } catch (error) {
      throw this.decorateError(error, 'connect');
    }
  }

  async logout() {
    try {
      await this.client.logout();
    } catch (error) {
      this.logger?.warn('Tencent Exmail IMAP logout failed', { message: (error as Error)?.message });
    }
  }

  async listMailboxes(): Promise<MailboxDescriptor[]> {
    const mailboxes = await this.run(() => this.client.list());
    return (mailboxes || []).map((mailbox) => ({ path: mailbox.path, specialUse: mailbox.specialUse }));
  }

  async getMailboxState(path: string): Promise<MailboxState> {
    return this.withMailbox(path, async () => {
      const mailbox = this.client.mailbox;
      if (!mailbox) {
        throw new Error(`Tencent Exmail mailbox is not selected: ${path}`);
      }
      return { path, uidValidity: String(mailbox.uidValidity), uidNext: mailbox.uidNext };
    });
  }

  async searchUids(path: string, criteria: SearchCriteria): Promise<number[]> {
    const query: SearchObject = {};
    if (criteria.since) {
      query.since = criteria.since;
    }
    if (criteria.fromUid) {
      query.uid = `${criteria.fromUid}:*`;
    }
    return this.withMailbox(path, async () => {
      const result = await this.client.search(query, { uid: true });
      // imapflow resolves `false` when the server refused the search and `undefined` when no mailbox is selected;
      // reporting those as "no messages" would silently freeze the sync cursor.
      if (!Array.isArray(result)) {
        throw new Error(`Tencent Exmail search was rejected for ${path}`);
      }
      return result;
    });
  }

  async fetchMessages(path: string, uids: number[]): Promise<FetchedMessage[]> {
    if (uids.length === 0) {
      return [];
    }
    return this.withMailbox(path, async () => {
      const messages: FetchedMessage[] = [];
      for await (const message of this.client.fetch(
        toSequenceSet(uids),
        { uid: true, source: true, flags: true },
        { uid: true },
      )) {
        if (!message.source) {
          continue;
        }
        messages.push({ uid: message.uid, flags: flagsToArray(message.flags), source: message.source });
      }
      return messages;
    });
  }

  async fetchFlags(path: string, uids: number[]): Promise<FetchedFlags[]> {
    if (uids.length === 0) {
      return [];
    }
    return this.withMailbox(path, async () => {
      const result: FetchedFlags[] = [];
      for await (const message of this.client.fetch(toSequenceSet(uids), { uid: true, flags: true }, { uid: true })) {
        result.push({ uid: message.uid, flags: flagsToArray(message.flags) });
      }
      return result;
    });
  }

  async addFlags(path: string, uids: number[], flags: string[]) {
    if (uids.length === 0) {
      return;
    }
    await this.withMailbox(path, async () => {
      const applied = await this.client.messageFlagsAdd(toSequenceSet(uids), flags, { uid: true });
      this.assertApplied(applied, 'flagging', path);
    });
  }

  async removeFlags(path: string, uids: number[], flags: string[]) {
    if (uids.length === 0) {
      return;
    }
    await this.withMailbox(path, async () => {
      const applied = await this.client.messageFlagsRemove(toSequenceSet(uids), flags, { uid: true });
      this.assertApplied(applied, 'flagging', path);
    });
  }

  async moveMessages(path: string, uids: number[], targetPath: string) {
    if (uids.length === 0 || path === targetPath) {
      return;
    }
    await this.withMailbox(path, async () => {
      const moved = await this.client.messageMove(toSequenceSet(uids), targetPath, { uid: true });
      this.assertApplied(moved !== false, 'move', path);
    });
  }

  async deleteMessages(path: string, uids: number[]) {
    if (uids.length === 0) {
      return;
    }
    await this.withMailbox(path, async () => {
      const deleted = await this.client.messageDelete(toSequenceSet(uids), { uid: true });
      this.assertApplied(deleted, 'delete', path);
    });
  }

  /** imapflow resolves `false` when the server refuses a STORE/MOVE/DELETE; surfacing it keeps both sides in step. */
  private assertApplied(applied: boolean, action: string, path: string) {
    if (applied === false) {
      throw new Error(`Tencent Exmail ${action} was rejected for ${path}`);
    }
  }

  /**
   * Reads a whole message.
   *
   * Deliberately `fetch({ source: true })` rather than `download()`: `download` streams in 64KB partial sections, and
   * Tencent Exmail answers them in a way that ends the stream after the first window, which silently truncated large
   * messages (a 20MB message came back as 64KB and lost its trailing attachments). The fetch path is the one the sync
   * already uses and returns the complete RFC822 source.
   */
  async downloadMessage(path: string, uid: number): Promise<Buffer> {
    return this.withMailbox(path, async () => {
      // The whole response is consumed before returning: leaving the fetch half-read keeps imapflow's mailbox lock held
      // and the next command on this connection then waits forever.
      let source: Buffer | undefined;
      for await (const message of this.client.fetch(String(uid), { uid: true, source: true }, { uid: true })) {
        if (!source && message.source) {
          source = message.source;
        }
      }
      if (!source) {
        throw new Error(`Tencent Exmail message not found: ${path} #${uid}`);
      }
      return source;
    });
  }
  private async withMailbox<T>(path: string, callback: () => Promise<T>): Promise<T> {
    const lock = await this.run(() => this.client.getMailboxLock(path));
    try {
      return await this.run(callback);
    } finally {
      lock.release();
    }
  }

  private async run<T>(callback: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        callback(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Tencent Exmail IMAP command timed out')), COMMAND_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      throw this.decorateError(error, 'command');
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Adds the connection level context Exmail problems need: a rejected login is reported with
   * `authenticationFailed` so callers can tell "wrong password" apart from network failures.
   */
  private decorateError(error: unknown, phase: 'connect' | 'command') {
    const source = error as Error & { authenticationFailed?: boolean; responseText?: string };
    const wrapped = new Error(source?.message || `Tencent Exmail IMAP ${phase} failed`);
    wrapped.name = source?.name || 'Error';
    Object.assign(wrapped, {
      authenticationFailed: Boolean(source?.authenticationFailed),
      responseText: source?.responseText,
      cause: error,
    });
    return wrapped;
  }
}

export function createImapClient(options: ImapClientOptions): ImapMailClient {
  return new ImapflowMailClient(options);
}
