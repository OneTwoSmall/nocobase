/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import nodemailer from 'nodemailer';
import type { SendMailOptions, SentMessageInfo } from 'nodemailer';
import type { ProviderLogger, ServerEndpoint } from '../types';

export interface SmtpAttachment {
  filename: string;
  path?: string;
  content?: Buffer;
  contentType?: string;
}

export interface SmtpSendParams {
  endpoint: ServerEndpoint;
  user: string;
  password: string;
  from: { name: string; address: string };
  to: string[];
  cc?: string[];
  subject: string;
  html?: string;
  text?: string;
  attachments?: SmtpAttachment[];
  inReplyTo?: string;
  references?: string[];
  logger?: ProviderLogger;
}
/** Result of one SMTP send: the Message-ID that ends up on the message and on the copy Exmail stores. */
export interface SmtpSendResult {
  messageId: string;
}

/**
 * Sends one message through Tencent Exmail SMTP.
 *
 * Exmail keeps a copy of sent messages in "Sent Messages" by itself, so no explicit IMAP APPEND is needed: the next
 * sync picks the message up as an outgoing message of the account.
 */
export async function sendSmtpMail({
  endpoint,
  user,
  password,
  from,
  to,
  cc,
  subject,
  html,
  text,
  attachments,
  inReplyTo,
  references,
  logger,
}: SmtpSendParams): Promise<SmtpSendResult> {
  const transporter = nodemailer.createTransport({
    host: endpoint.host,
    port: endpoint.port,
    secure: endpoint.secure,
    auth: { user, pass: password },
    connectionTimeout: 30 * 1000,
    greetingTimeout: 30 * 1000,
  });

  const options: SendMailOptions = {
    from: { name: from.name || from.address, address: from.address },
    to,
    subject,
    html,
    text,
    attachments: (attachments || []).map((attachment) => ({
      filename: attachment.filename,
      ...(attachment.path ? { path: attachment.path } : { content: attachment.content }),
      contentType: attachment.contentType,
    })),
    ...(cc && cc.length > 0 ? { cc } : {}),
    ...(inReplyTo ? { inReplyTo } : {}),
    ...(references && references.length > 0 ? { references } : {}),
  };

  try {
    const info: SentMessageInfo = await transporter.sendMail(options);
    logger?.info('Tencent Exmail message sent', { from: from.address, to: to.join(','), messageId: info.messageId });

    return { messageId: info.messageId };
  } finally {
    transporter.close();
  }
}
