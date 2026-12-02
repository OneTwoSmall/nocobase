/**
 * Real-protocol check for @onetwosmall/plugin-email-manager-tencent.
 *
 * Runs the plugin's own IMAP client, MIME mapping, sync algorithm and SMTP sender against a real IMAP server
 * (imapkit) and a real SMTP server (smtp-server) on localhost, so the wire behaviour is exercised without a
 * Tencent Exmail account and without booting NocoBase.
 *
 * Extra dev dependencies (test only, not needed at runtime):
 *   npm i --no-save imapkit smtp-server imapflow tsx
 *
 * Run from the plugin package:
 *   npx tsx scripts/real-protocol-test.mts
 */
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const imapkit = require('imapkit');
const { ImapFlow } = require('imapflow');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');

const SRC = fileURLToPath(new URL('../src/server', import.meta.url));
const load = (file) => import(pathToFileURL(path.join(SRC, file)).href);

const { ImapflowMailClient } = await load('imap-client.ts');
const { mapMailboxMessage } = await load('message-mapping.ts');
const { detectMailboxRoles } = await load('mailbox-roles.ts');
const { syncTencentMailboxes } = await load('sync.ts');
const { sendSmtpMail } = await load('smtp.ts');

const IMAP_PORT = 1143;
const SMTP_PORT = 2525;
const USER = 'bob@corp.com';
const PASS = 'secret';
const FOLDERS = ['Sent Messages', 'Drafts', 'Deleted Messages', 'Junk', 'Large'];
const WEEK_AGO = () => new Date(Date.now() - 7 * 24 * 3600 * 1000);

const logger = { info() {}, warn() {}, error() {} };
const results = [];
const check = (name, fn) => {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(`FAIL  ${name} -> ${error.message}`);
  }
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const mime = ({ subject, messageId, from = 'alice@example.com', to = USER, replyTo, attachment }) =>
  Buffer.from(
    [
      `From: Alice <${from}>`,
      `To: Bob <${to}>`,
      `Subject: ${subject}`,
      `Message-ID: ${messageId}`,
      ...(replyTo ? [`In-Reply-To: ${replyTo}`] : []),
      'Date: Tue, 03 Jun 2025 08:30:00 +0800',
      'MIME-Version: 1.0',
      ...(attachment
        ? [
            'Content-Type: multipart/mixed; boundary="MIXED"',
            '',
            '--MIXED',
            'Content-Type: text/plain; charset=utf-8',
            '',
            'body text',
            '--MIXED',
            'Content-Type: text/plain; name="note.txt"',
            'Content-Disposition: attachment; filename="note.txt"',
            'Content-Transfer-Encoding: base64',
            '',
            Buffer.from('attachment-body').toString('base64'),
            '--MIXED--',
          ]
        : ['Content-Type: text/plain; charset=utf-8', '', 'plain body']),
      '',
    ].join('\r\n'),
  );

/** The file the large message carries after its 200KB body, so the part sits past the first fetch window. */
const LARGE_ATTACHMENT = '%PDF-1.4 trailing attachment';

/**
 * A message well past the 64KB window a partial fetch returns, with the attachment after that boundary.
 * Reproduces the truncation `download()` caused: the trailing part was lost and its attachment 500ed.
 */
const largeMime = () =>
  Buffer.from(
    [
      'From: Alice <alice@example.com>',
      `To: Bob <${USER}>`,
      'Subject: large one',
      'Message-ID: <large@corp>',
      'Date: Tue, 03 Jun 2025 08:30:00 +0800',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="BIG"',
      '',
      '--BIG',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'x'.repeat(200 * 1024),
      '--BIG',
      'Content-Type: application/pdf; name="contract.pdf"',
      'Content-Disposition: attachment; filename="contract.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(LARGE_ATTACHMENT).toString('base64'),
      '--BIG--',
      '',
    ].join('\r\n'),
  );
const connect = (password = PASS) =>
  new ImapFlow({
    host: '127.0.0.1',
    port: IMAP_PORT,
    secure: false,
    logger: false,
    disableAutoIdle: true,
    auth: { user: USER, pass: password },
  });

// ---------------------------------------------------------------- servers
const imapServer = imapkit({ users: { [USER]: { password: PASS } } });
await new Promise((resolve) => imapServer.listen(IMAP_PORT, resolve));
console.log(`IMAP server listening on ${IMAP_PORT}`);

const smtpMessages = [];
const smtpServer = new SMTPServer({
  authOptional: true,
  onAuth(auth, session, callback) {
    // Accept any credentials: the point is to verify what nodemailer sends, not the auth policy.
    callback(null, { user: auth.username });
  },
  disabledCommands: ['STARTTLS'],
  onData(stream, session, callback) {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => {
      smtpMessages.push({ raw: Buffer.concat(chunks).toString('utf8'), session });
      callback();
    });
  },
});
await new Promise((resolve) => smtpServer.listen(SMTP_PORT, '127.0.0.1', resolve));
console.log(`SMTP server listening on ${SMTP_PORT}`);

// ---------------------------------------------------------------- seed mail
const seed = connect();
await seed.connect();
for (const folder of FOLDERS) {
  try {
    await seed.mailboxCreate(folder);
  } catch (error) {
    console.log(`folder ${folder}: ${error.responseText || error.message}`);
  }
}
await seed.append(
  'INBOX',
  mime({ subject: '=?UTF-8?B?5L2g5aW9?=', messageId: '<m1@corp>', replyTo: '<root@corp>', attachment: true }),
  ['\\Seen'],
);
await seed.append('INBOX', mime({ subject: 'second', messageId: '<m2@corp>' }), []);
await seed.append('Large', largeMime(), ['\\Seen']);
await seed.append(
  'Sent Messages',
  mime({ subject: 'sent one', messageId: '<m3@corp>', from: USER, to: 'alice@example.com' }),
  ['\\Seen'],
);
await seed.logout();
console.log('seeded: 2 INBOX + 1 Sent Messages');

// ---------------------------------------------------------------- IMAP client
const endpoint = { host: '127.0.0.1', port: IMAP_PORT, secure: false };
const client = new ImapflowMailClient({ endpoint, user: USER, password: PASS, logger });
await client.connect();

const mailboxes = await client.listMailboxes();
const roles = detectMailboxRoles(mailboxes);
check('IMAP: connect + listMailboxes + role detection', () => {
  const paths = mailboxes.map((m) => m.path);
  assert(paths.includes('INBOX'), `missing INBOX in ${paths.join(',')}`);
  assert(roles.in === 'INBOX', `in=${roles.in}`);
  assert(Boolean(roles.out), `out missing (roles=${JSON.stringify(roles)})`);
  assert(Boolean(roles.draft), 'draft missing');
  assert(Boolean(roles.trash), 'trash missing');
  assert(Boolean(roles.spam), 'spam missing');
});

const state = await client.getMailboxState('INBOX');
check('IMAP: getMailboxState returns uidValidity/uidNext', () => {
  assert(typeof state.uidValidity === 'string', `uidValidity type ${typeof state.uidValidity}`);
  assert(state.uidNext > 0, `uidNext=${state.uidNext}`);
});

const inboxUids = await client.searchUids('INBOX', { since: WEEK_AGO() });
check('IMAP: searchUids(SINCE) finds the 2 inbox messages', () =>
  assert(inboxUids.length === 2, `got ${inboxUids.length}`),
);

const fetched = await client.fetchMessages('INBOX', inboxUids);
check('IMAP: fetchMessages streams full sources', () => {
  assert(fetched.length === 2, `got ${fetched.length}`);
  assert(
    fetched.every((m) => m.source.length > 0),
    'empty source',
  );
  assert(
    fetched.every((m) => Array.isArray(m.flags)),
    'flags not an array',
  );
});

const mapped = [];
for (const message of fetched) {
  mapped.push(
    await mapMailboxMessage({
      accountEmail: USER,
      userId: 7,
      identityEmails: [],
      role: 'in',
      mailbox: 'INBOX',
      uid: message.uid,
      uidValidity: state.uidValidity,
      flags: message.flags,
      source: message.source,
    }),
  );
}
const first = mapped.find((m) => m.mailId === '<m1@corp>');
const second = mapped.find((m) => m.mailId === '<m2@corp>');

check('mapping: headers, subject, bodies, attachment, raw location', () => {
  assert(Boolean(first), 'first message not mapped');
  assert(first.subject === '你好', `subject=${first.subject}`);
  assert(first.from === 'alice@example.com', `from=${first.from}`);
  assert(first.to === USER, `to=${first.to}`);
  assert(first.replyTo === '<root@corp>', `replyTo=${first.replyTo}`);
  assert(first.isRead === true, 'seen message marked unread');
  assert(first.attachments.length === 1, `attachments=${first.attachments.length}`);
  assert(
    first.attachments[0].attachmentId === `INBOX:${first.raw.uid}:0`,
    `attachmentId=${first.attachments[0].attachmentId}`,
  );
  assert(first.bodyText.includes('body text'), `bodyText=${first.bodyText.slice(0, 40)}`);
  assert(first.raw.mailbox === 'INBOX' && first.raw.uid > 0, `raw=${JSON.stringify(first.raw)}`);
});

check('mapping: unread inbox message stays unread', () => {
  assert(Boolean(second), 'second message not mapped');
  assert(second.isRead === false, 'unseen message marked read');
  assert(second.identityEmail === USER, `identityEmail=${second.identityEmail}`);
});

await client.addFlags('INBOX', [second.raw.uid], ['\\Seen']);
const flagsAfterAdd = await client.fetchFlags('INBOX', [second.raw.uid]);
check('IMAP: addFlags(\\Seen)', () =>
  assert(flagsAfterAdd[0].flags.includes('\\Seen'), JSON.stringify(flagsAfterAdd[0].flags)),
);

await client.removeFlags('INBOX', [second.raw.uid], ['\\Seen']);
const flagsAfterRemove = await client.fetchFlags('INBOX', [second.raw.uid]);
check('IMAP: removeFlags(\\Seen)', () =>
  assert(!flagsAfterRemove[0].flags.includes('\\Seen'), JSON.stringify(flagsAfterRemove[0].flags)),
);

const downloaded = await client.downloadMessage('INBOX', first.raw.uid);
check('IMAP: downloadMessage returns the raw message', () =>
  assert(downloaded.toString('utf8').includes('<m1@corp>'), 'message id missing'),
);

const largeUids = await client.searchUids('Large', { since: WEEK_AGO() });
const largeSource = await client.downloadMessage('Large', largeUids[0]);
const parsedLarge = await simpleParser(largeSource);
check('IMAP: downloadMessage returns the whole large message, trailing attachment included', () => {
  assert(largeSource.length > 200 * 1024, `bytes=${largeSource.length}`);
  assert(parsedLarge.attachments.length === 1, `attachments=${parsedLarge.attachments.length}`);
  const attachment = parsedLarge.attachments[0];
  assert(attachment.filename === 'contract.pdf', `filename=${attachment.filename}`);
  // The attachment hangs past the first 64KB window, so reaching it proves the source was not truncated.
  assert(attachment.content.toString() === LARGE_ATTACHMENT, `content=${attachment.content.toString()}`);
});

await client.moveMessages('INBOX', [second.raw.uid], roles.trash);
const inboxAfterMove = await client.searchUids('INBOX', { since: WEEK_AGO() });
const trashUids = await client.searchUids(roles.trash, { since: WEEK_AGO() });
check('IMAP: moveMessages(INBOX -> trash)', () => {
  assert(inboxAfterMove.length === 1, `inbox still has ${inboxAfterMove.length}`);
  assert(trashUids.length === 1, `${roles.trash} has ${trashUids.length}`);
});

await client.deleteMessages(roles.trash, trashUids);
const trashAfterDelete = await client.searchUids(roles.trash, { since: WEEK_AGO() });
check('IMAP: deleteMessages', () =>
  assert(trashAfterDelete.length === 0, `${roles.trash} still has ${trashAfterDelete.length}`),
);
await client.logout();

// ---------------------------------------------------------------- auth failure
const wrongClient = new ImapflowMailClient({ endpoint, user: USER, password: 'wrong-password', logger });
let authError;
try {
  await wrongClient.connect();
} catch (error) {
  authError = error;
}
check('IMAP: wrong password surfaces authenticationFailed', () => {
  assert(Boolean(authError), 'connect resolved for a wrong password');
  assert(authError.authenticationFailed === true, `authenticationFailed=${authError.authenticationFailed}`);
});

// ---------------------------------------------------------------- sync core
const persisted = [];
const savedConfigs = [];
let removedRawIds = [];
const syncClient = new ImapflowMailClient({ endpoint, user: USER, password: PASS, logger });
await syncClient.connect();
const context = {
  account: { id: 1, email: USER, userId: 7, config: {} },
  client: syncClient,
  logger,
  identityEmails: [],
  persistMessages: async (messages) => {
    persisted.push(...messages);
  },
  applyReadState: async () => {},
  removeMissingMessages: async (rawIds) => {
    removedRawIds = rawIds;
    return 0;
  },
  saveConfig: async (config) => {
    savedConfigs.push(config);
  },
};

const fullProgress = await syncTencentMailboxes(context, { startDate: '2020-01-01' });
check('sync: first run persists remaining INBOX mail and the outgoing message', () => {
  const rawIds = persisted.map((m) => m.rawId);
  // One INBOX message was moved to trash and deleted by the IMAP checks above, so 1 + 1 remain.
  assert(persisted.length === 2, `persisted ${persisted.length}: ${rawIds.join(',')}`);
  assert(
    rawIds.some((id) => id.startsWith('INBOX:')),
    `no INBOX message: ${rawIds.join(',')}`,
  );
  assert(
    rawIds.some((id) => id.startsWith('Sent Messages:')),
    `no outgoing message: ${rawIds.join(',')}`,
  );
  assert(fullProgress.processedCount === 2, `processedCount=${fullProgress.processedCount}`);
  assert(fullProgress.failedCount === 0, `failedCount=${fullProgress.failedCount}`);
});

check('sync: cursor saved per mailbox', () => {
  const cursor = savedConfigs.at(-1)?.cursor;
  assert(Boolean(cursor?.in), `cursor=${JSON.stringify(savedConfigs.at(-1))}`);
  assert(cursor.in.lastUid > 0, `lastUid=${cursor.in.lastUid}`);
  assert(typeof cursor.in.uidValidity === 'string', 'uidValidity not a string');
});

check('sync: full run purges with the rawIds it saw', () => {
  assert(Array.isArray(removedRawIds) && removedRawIds.length === 2, `removedRawIds=${removedRawIds.length}`);
});

const seed2 = connect();
await seed2.connect();
await seed2.append('INBOX', mime({ subject: 'third', messageId: '<m4@corp>' }), []);
await seed2.logout();

persisted.length = 0;
const incrementalContext = { ...context, account: { ...context.account, config: savedConfigs.at(-1) } };
const incrementalProgress = await syncTencentMailboxes(incrementalContext);
check('sync: incremental run only fetches the new message', () => {
  const summary = persisted.map((m) => m.mailId).join(',');
  assert(persisted.length === 1, `persisted ${persisted.length} (${summary})`);
  assert(persisted[0].mailId === '<m4@corp>', `mailId=${persisted[0].mailId}`);
  assert(incrementalProgress.processedCount === 1, `processedCount=${incrementalProgress.processedCount}`);
  assert(incrementalProgress.deletedCount === 0, `deletedCount=${incrementalProgress.deletedCount}`);
});
await syncClient.logout();

// ---------------------------------------------------------------- SMTP
await sendSmtpMail({
  endpoint: { host: '127.0.0.1', port: SMTP_PORT, secure: false },
  user: USER,
  password: PASS,
  from: { name: 'Bob', address: USER },
  to: ['alice@example.com'],
  cc: ['carol@example.com'],
  subject: '真机测试主题',
  html: '<p>hello from tencent provider</p>',
  attachments: [{ filename: 'note.txt', content: Buffer.from('attachment-body'), contentType: 'text/plain' }],
  inReplyTo: '<m2@corp>',
  references: ['<m2@corp>'],
  logger,
});
const received = smtpMessages.at(-1)?.raw || '';
check('SMTP: delivered with recipients, cc, attachment and threading headers', () => {
  assert(received.includes('alice@example.com'), 'recipient missing');
  assert(received.includes('carol@example.com'), 'cc missing');
  assert(received.includes('note.txt'), 'attachment filename missing');
  assert(/In-Reply-To:\s*<m2@corp>/i.test(received), 'in-reply-to missing');
  assert(/Subject:/i.test(received), 'subject header missing');
});

// ---------------------------------------------------------------- summary
smtpServer.close();
await new Promise((resolve) => imapServer.close(resolve));
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log(failed.map((result) => `FAILED: ${result.name} -> ${result.error}`).join('\n'));
}
process.exit(failed.length === 0 ? 0 : 1);
