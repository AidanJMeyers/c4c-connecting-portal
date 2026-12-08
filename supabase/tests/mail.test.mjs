// Delivering the email queue: only the sender (with its secret) can take emails, and the
// safety rules hold whatever the sender does.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from './helpers.mjs';

let db, ids, q, one, as, signUp, secret;
const queue = (to, extra = '') => one(
  `insert into email_outbox (template, to_emails, cc_emails, payload ${extra ? ', created_at' : ''})
   values ('request_received', $1, '{}', '{}' ${extra}) returning id`, [to]).then(r => r.id);
const row = id => one(`select * from email_outbox where id = $1`, [id]);
const claim = (s, n = 10) => one(`select claim_queued_emails($1, $2) as r`, [s, n]).then(x => x.r);

before(async () => {
  ({ db, ids, q, one, as, signUp } = await createDb());
  await signUp('admin', { role: 'professional', full_name: 'Ada Admin' }, { email: 'ada@c4c-board.org' });
  await db.exec(`update profiles set role = 'admin' where id = '${ids.admin}'`);
  await signUp('pat', { role: 'professional', full_name: 'Pat' }, { email: 'pat@practice.org' });
  secret = (await one(`select value from private_settings where key = 'mail_sender_secret'`)).value;
  await db.exec(`delete from email_outbox`);
});

test('the secret is long, random and unreadable through the API', async () => {
  assert.match(secret, /^[0-9a-f]{64}$/);
  for (const who of [null, 'pat', 'admin']) {
    await assert.rejects(as(who, () => q(`select * from private_settings`)), /permission denied/, `read as ${who}`);
  }
  await assert.rejects(as('admin', () => q(`select mail_sender_ok('x')`)), /permission denied/);
});

test('nobody can take or finish emails without the secret', async () => {
  const id = await queue(['lee@school.org']);
  for (const who of [null, 'pat', 'admin']) {
    await assert.rejects(as(who, () => claim('')), /Not allowed/);
    await assert.rejects(as(who, () => claim('0'.repeat(64))), /Not allowed/);
    await assert.rejects(as(who, () => q(`select finish_email($1, $2, true, 'x')`, ['0'.repeat(64), id])), /Not allowed/);
  }
  assert.equal((await row(id)).status, 'queued');
  assert.equal((await row(id)).attempts, 0);
  await db.exec(`delete from email_outbox`);
});

test('the sender gets real addresses only, oldest first, and stale mail is never sent late', async () => {
  const stale = await queue(['lee@school.org'], `, now() - interval '4 days'`);
  const sample = await queue(['presenter1@sample.invalid', 'someone@example.com']);
  const a = await queue(['lee@school.org', 'school@sample.invalid']);
  const b = await queue(['kim@school.org']);
  await db.exec(`update email_outbox set cc_emails = '{principal@school.org,cc@example.test}' where id = ${a}`);

  const got = await as(null, () => claim(secret, 1));           // the sender calls in with the public key
  assert.deepEqual(got.map(m => m.id), [a]);
  assert.deepEqual(got[0].to_emails, ['lee@school.org']);
  assert.deepEqual(got[0].cc_emails, ['principal@school.org']);
  assert.equal((await row(stale)).status, 'skipped');
  assert.match((await row(stale)).error, /3 days/);
  assert.equal((await row(sample)).status, 'skipped');
  assert.equal((await row(a)).attempts, 1);

  // an email already handed out is not handed out again for ten minutes
  assert.deepEqual((await as(null, () => claim(secret))).map(m => m.id), [b]);
  assert.deepEqual(await as(null, () => claim(secret)), []);
  await db.exec(`update email_outbox set claimed_at = now() - interval '11 minutes' where id = ${a}`);
  assert.deepEqual((await as(null, () => claim(secret))).map(m => m.id), [a]);
});

test('results are recorded, and a failing email stops after five tries', async () => {
  const [a, b] = (await q(`select id from email_outbox where status = 'queued' order by id`)).map(r => r.id);
  await as(null, () => q(`select finish_email($1, $2, true, '<msg-1@mail>')`, [secret, a]));
  const sent = await row(a);
  assert.equal(sent.status, 'sent');
  assert.ok(sent.sent_at);
  assert.equal(sent.provider_id, '<msg-1@mail>');

  await as(null, () => q(`select finish_email($1, $2, false, 'Mailbox unavailable')`, [secret, b]));
  assert.equal((await row(b)).status, 'queued');
  assert.equal((await row(b)).error, 'Mailbox unavailable');
  await db.exec(`update email_outbox set attempts = 5 where id = ${b}`);
  await as(null, () => q(`select finish_email($1, $2, false, 'Mailbox unavailable')`, [secret, b]));
  assert.equal((await row(b)).status, 'failed');
  assert.deepEqual(await as(null, () => claim(secret)), []);

  // a sent email cannot be flipped back by a late report
  await as(null, () => q(`select finish_email($1, $2, false, 'late')`, [secret, a]));
  assert.equal((await row(a)).status, 'sent');
});

test('only an admin can put a failed email back in the queue', async () => {
  const failed = (await one(`select id from email_outbox where status = 'failed'`)).id;
  await assert.rejects(as('pat', () => q(`select retry_email($1)`, [failed])), /Admins only/);
  await assert.rejects(as(null, () => q(`select retry_email($1)`, [failed])), /permission denied/);
  await as('admin', () => q(`select retry_email($1)`, [failed]));
  const r = await row(failed);
  assert.equal(r.status, 'queued');
  assert.equal(r.attempts, 0);
  assert.equal(r.error, null);
});
