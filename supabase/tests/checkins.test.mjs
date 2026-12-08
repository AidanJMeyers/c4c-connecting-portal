// Monthly presenter check-in: who gets one, how it is answered, and who can see it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from './helpers.mjs';
import { renderEmail } from '../functions/_shared/emails.js';

let db, ids, q, one, as, signUp;
const outbox = () => q(`select * from email_outbox where template = 'profile_checkin' order by id`);
const checkins = name => q(`select * from profile_checkins where professional_id = $1 order by id`, [ids[name]]);
const confirmedAt = async name => (await one(`select profile_confirmed_at from professionals where id = $1`, [ids[name]])).profile_confirmed_at;

before(async () => {
  ({ db, ids, q, one, as, signUp } = await createDb());
  await signUp('admin', { role: 'professional', full_name: 'Ada Admin' });
  await db.exec(`update profiles set role = 'admin' where id = '${ids.admin}'`);
  for (const p of ['live1', 'live2', 'waiting', 'paused']) {
    await signUp(p, { role: 'professional', full_name: p });
    await as(p, () => q(`insert into professionals (id, display_name, license_type, license_state, bio)
                         values ('${ids[p]}', '${p}, LMHC', 'LMHC', 'FL', 'bio')`));
    await as(p, () => q(`insert into professional_private (professional_id, license_number, ins_carrier, ins_policy_number, ins_limits, ins_expires)
                         values ('${ids[p]}', 'MH-1', 'ACME', 'POL-1', '1M / 3M', '2027-12-31')`));
  }
  await as('admin', () => q(`update professionals set status = 'approved' where id in ('${ids.live1}', '${ids.live2}', '${ids.paused}')`));
  await as('admin', () => q(`update professionals set status = 'suspended' where id = '${ids.paused}'`));
  await signUp('school', { role: 'organization', full_name: 'School Lead' });
});

test('a new profile starts out confirmed on the day it was created', async () => {
  assert.ok(await confirmedAt('waiting'));
});

test('only admins and the schedule can send the check-in', async () => {
  await assert.rejects(as('live1', () => q(`select queue_profile_checkins()`)), /Admins only/);
  await assert.rejects(as('school', () => q(`select queue_profile_checkins()`)), /Admins only/);
  await assert.rejects(as(null, () => q(`select queue_profile_checkins()`)), /permission denied/);
  assert.equal((await outbox()).length, 0);
});

test('the check-in goes to live presenters only, once', async () => {
  const n = (await as('admin', () => one(`select queue_profile_checkins() as n`))).n;
  assert.equal(n, 2);
  const mail = await outbox();
  assert.deepEqual(mail.map(m => m.to_emails[0]).sort(), ['live1@example.test', 'live2@example.test']);
  assert.match(mail[0].payload.checkin_token, /^[0-9a-f]{32}$/);
  assert.equal(mail[0].payload.ins_expires, '2027-12-31');
  assert.equal((await checkins('waiting')).length + (await checkins('paused')).length, 0);

  // a second run in the same month sends nothing, whoever starts it (here: the schedule, with no user)
  assert.equal((await one(`select queue_profile_checkins() as n`)).n, 0);
  assert.equal((await outbox()).length, 2);

  // a month later everyone live is asked again
  await db.exec(`update profile_checkins set sent_at = sent_at - interval '31 days'`);
  assert.equal((await one(`select queue_profile_checkins() as n`)).n, 2);
  await db.exec(`delete from profile_checkins where sent_at > now() - interval '1 day'`);
  await db.exec(`update profile_checkins set sent_at = now()`);
});

test('the email link confirms with one click and no sign-in', async () => {
  await db.exec(`update professionals set profile_confirmed_at = now() - interval '40 days' where id = '${ids.live1}'`);
  const [c] = await checkins('live1');
  const r = (await as(null, () => one(`select confirm_checkin($1) as r`, [c.token]))).r;
  assert.equal(r.ok, true);
  assert.equal(r.presenter_name, 'live1, LMHC');
  const [after] = await checkins('live1');
  assert.equal(after.response, 'confirmed');
  assert.ok(after.responded_at);
  assert.ok(new Date(await confirmedAt('live1')) > new Date(Date.now() - 60000));
  assert.equal((await one(`select status from professionals where id = $1`, [ids.live1])).status, 'approved');

  // clicking again is harmless, and a made-up or expired link does nothing
  assert.equal((await as(null, () => one(`select confirm_checkin($1) as r`, [c.token]))).r.ok, true);
  assert.equal((await as(null, () => one(`select confirm_checkin($1) as r`, ['0'.repeat(32)]))).r.ok, false);
  assert.equal((await as(null, () => one(`select confirm_checkin('short') as r`))).r.ok, false);
  await db.exec(`update profile_checkins set sent_at = now() - interval '91 days' where id = ${c.id}`);
  assert.equal((await as(null, () => one(`select confirm_checkin($1) as r`, [c.token]))).r.ok, false);
  await db.exec(`update profile_checkins set sent_at = now() where id = ${c.id}`);
});

test('a signed-in presenter can confirm from their account', async () => {
  const [before] = await checkins('live2');
  assert.equal(before.responded_at, null);
  await as('live2', () => q(`select confirm_my_profile()`));
  const [after] = await checkins('live2');
  assert.equal(after.response, 'confirmed');
  await assert.rejects(as('school', () => q(`select confirm_my_profile()`)), /Create your presenter profile first/);
});

test('editing the profile also answers the check-in', async () => {
  await db.exec(`update profile_checkins set responded_at = null, response = null where professional_id = '${ids.live2}'`);
  await db.exec(`update professionals set profile_confirmed_at = now() - interval '40 days' where id = '${ids.live2}'`);
  await as('live2', () => q(`update professionals set bio = 'New bio' where id = '${ids.live2}'`));
  const [after] = await checkins('live2');
  assert.equal(after.response, 'updated');
  assert.ok(new Date(await confirmedAt('live2')) > new Date(Date.now() - 60000));
  // an admin changing someone's status does not count as that presenter confirming
  await db.exec(`update professionals set profile_confirmed_at = now() - interval '40 days' where id = '${ids.live2}'`);
  await as('admin', () => q(`update professionals set status = 'approved' where id = '${ids.live2}'`));
  assert.ok(new Date(await confirmedAt('live2')) < new Date(Date.now() - 86400000));
});

test('presenters see only their own check-ins, never the link token, and cannot write them', async () => {
  const mine = await as('live1', () => q(`select professional_id, sent_at, responded_at, response from profile_checkins`));
  assert.ok(mine.length >= 1 && mine.every(r => r.professional_id === ids.live1));
  await assert.rejects(as('live1', () => q(`select token from profile_checkins`)), /permission denied/);
  await assert.rejects(as('live1', () => q(`update profile_checkins set responded_at = null`)), /permission denied/);
  await assert.rejects(as('live1', () => q(`insert into profile_checkins (professional_id) values ('${ids.live1}')`)), /permission denied/);
  await assert.rejects(as(null, () => q(`select sent_at from profile_checkins`)), /permission denied/);
  await assert.rejects(as('live1', () => q(`select mark_profile_current('${ids.live2}')`)), /permission denied/);
  assert.equal((await as('school', () => q(`select sent_at from profile_checkins`))).length, 0);
});

test('the admin dashboard shows each presenter’s latest check-in', async () => {
  const o = (await as('admin', () => one(`select admin_overview() as o`))).o;
  const row = o.professionals.find(p => p.id === ids.live1);
  assert.equal(row.checkin.response, 'confirmed');
  assert.equal(o.professionals.find(p => p.id === ids.waiting).checkin, null);
  assert.ok(!JSON.stringify(o.professionals).includes('token'));
});

test('the check-in email carries the one-click link and the insurance date', async () => {
  const [m] = await outbox();
  const { html, text, subject } = renderEmail('profile_checkin', m.payload, { siteUrl: 'https://portal.example/' });
  assert.match(subject, /Monthly check-in/);
  assert.ok(html.includes(`href="https://portal.example/#checkin=${m.payload.checkin_token}"`));
  assert.ok(html.includes('December 31, 2027') && html.includes('Yes, everything is current'));
  assert.ok(text.includes('#checkin='));
});
