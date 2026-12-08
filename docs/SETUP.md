# Setup: what is done and what is left

Last updated 2026-12-08.

## Done

- **Supabase project** `connections-4-change` in the "Counselors for Change" organization, free plan, US East. Address: `https://znzmqrrocikuxoesvaxc.supabase.co`.
- **Database loaded:** migrations `core`, `admin_allowlist`, `harden_api_surface`, `outreach`, `checkins` and `mail_sender`. The live database matches the tested one (fingerprint check in the README), and the full walkthrough (`live-smoke.sql`) passed on 2026-12-08.
- **Admin list:** kept in the database only (table `admin_allowlist`), never in this public repository. Anyone on it becomes an admin automatically after signing up and confirming their email. To see who is on it, run `select email from admin_allowlist;` in the Supabase SQL editor.
- **Sign-up requires email confirmation.** This is on by default and the admin list depends on it. Leave it on.
- **Sign-in emails** (confirm your address, reset your password) are sent through info@counselorsforchange.org. Set up on 2026-11-15.
- **Portal wired to the project,** with the public switch off. Visitors get demo mode; `?live=1` uses the real database.
- **Portal address:** `https://connections.counselorsforchange.org/`. The domain's DNS is managed at WordPress.com, where a `CNAME` record named `connections` points to `aidanjmeyers.github.io`. The `CNAME` file at the top of this repository tells GitHub Pages which address to serve; do not delete it.
- **Monthly check-in:** every live presenter is emailed "Anything changed?" at 9:00 AM Eastern on the 1st of each month. Admins can also send it from the Check-ins tab.
- **Mail sender:** a small program (`send-queue`) wakes every two minutes when emails are waiting and sends them through info@. Installed, scheduled and connected to the mailbox on 2026-12-08 (Google accepted the sign-in, and a batch of test emails was sent).
- **Keep-alive:** a daily job in this repository asks the database one small question so Supabase does not pause it (see "Keeping the database awake").
- **Guided tour:** `https://connections.counselorsforchange.org/?tour=1` walks through one request from sign-up to check-in with made-up people.

## Left to do, in order

### 1. Connect the mail sender to the info@ mailbox (done 2026-12-08; kept here in case the password is ever replaced)

The sign-in emails already go through info@. The portal's own emails (request received, invitations, connections, date confirmed, check-ins, outreach) are sent by a separate small program, and it needs its own copy of the mailbox sign-in. Until this is done those emails wait in the queue, where admins can see them in the Emails tab. Nothing is lost: anything queued in the last 3 days goes out as soon as this step is finished.

1. Sign in to Google as `info@counselorsforchange.org`.
2. Google Account, Security, App passwords. Create one named "Connections 4 Change sender". Google shows a 16-character password once. (The one made in November cannot be viewed again, so make a new one. Both keep working.)
3. In Supabase, open **Edge Functions**, then **Secrets**. Add two secrets:
   - `SMTP_USER` = `info@counselorsforchange.org`
   - `SMTP_PASS` = the app password from step 2
4. Keep the app password out of chat, email and this repository. If it is ever exposed, delete it in Google and create a new one.
5. Check it. In the Supabase SQL editor run:

   ```sql
   select net.http_post(
     url := 'https://znzmqrrocikuxoesvaxc.supabase.co/functions/v1/send-queue',
     headers := jsonb_build_object('Content-Type', 'application/json',
                'x-c4c-sender', (select value from private_settings where key = 'mail_sender_secret')),
     body := '{"verify": true}'::jsonb);
   ```

   Wait ten seconds, then run:

   ```sql
   select status_code, content from net._http_response order by id desc limit 1;
   ```

   `"mailbox":"ok"` means Google accepted the sign-in. `"mailbox":"refused"` comes with Google's reason. `"configured":false` means the two secrets are not saved yet.

Google Workspace allows about 2,000 emails a day from one mailbox. The sender takes ten emails every two minutes, which stays far below that.

### 2. Tell Supabase the portal's new address (done 2026-12-08)

The link inside a confirmation or password-reset email is built from these settings. They still point at the old address.

In Supabase: Authentication, URL Configuration.

- **Site URL:** `https://connections.counselorsforchange.org/`
- **Redirect URLs**, add both:
  - `https://connections.counselorsforchange.org/**` (covers the address with `?live=1` on the end)
  - `http://localhost:8791/**` (for testing on your own computer)

The portal moved to this address on 2026-12-08. The earlier address, `https://aidanjmeyers.github.io/c4c-connecting-portal/`, forwards to it, so the old entries can be removed from Supabase once the new ones are saved.

### 3. Branded sign-in emails (skip if yours already showed the C4C logo)

In Supabase: Authentication, Emails, Templates. For each of the four templates, paste the subject and HTML from the matching file in `supabase/templates/`:

| Supabase template | File |
|---|---|
| Confirm signup | `confirmation.html` |
| Reset password | `recovery.html` |
| Change email address | `email_change.html` |
| Invite user | `invite.html` |

The subject is on the first line of each file.

### 4. Board test week

Each tester needs two email addresses they can open (a "+" address works with Gmail and Google Workspace, for example `yourname+school@...`).

1. Open `https://connections.counselorsforchange.org/?live=1`. A teal banner says "Live test mode".
2. **As a presenter:** For Presenters, fill in the form, confirm your email. Your profile shows as "In review".
3. **As an admin:** sign in with your board address (Sign in, then "C4C board or staff? Create your sign-in" the first time). Admin, Presenters: mark the insurance verified and approve.
4. **As a school:** with your second address, For Schools & Organizations, create the account, confirm the email, and request the presenter you just approved (or describe what you need and let an admin suggest presenters).
5. Accept as the presenter, set a date, and download the calendar file.
6. **Check-in:** as an admin open Admin, Check-ins, and choose "Send check-in now". Open the email and use the one-click button.
7. In Admin, Emails, every step above should show its messages as sent.

Write down anything confusing. Test accounts and their data are removed before launch (see "Go live").

### 5. Outreach

1. In the Admin tab, Outreach, enter C4C's mailing address. Campaigns cannot be queued without it.
2. Add contacts, noting where each batch came from.
3. Draft a campaign (there is starter text), preview it, and send yourself a test.
4. Queue it. Emails go out within a few minutes.

Decide the contact source before importing anyone. Public state licensing data is the safer choice; copying listings from directory websites may break their terms of use.

### 6. Go live

1. Attorney review of the Privacy & Terms page and the presenter acknowledgment.
2. Remove test accounts: Supabase, Authentication, Users, delete each test user. Their profiles, requests and check-ins go with them.
3. In `js/config.js`, set `live: true` and push. The public site then uses the real database for everyone. The guided tour and `?demo=1` keep working with made-up data.
4. Link the portal from counselorsforchange.org.

## Keeping the database awake

Supabase pauses projects on the free plan after about a week with no activity. A paused database means nobody can sign in and the monthly check-in does not go out. This happened once, between 2026-11-15 and 2026-12-08.

- **What prevents it:** the workflow `.github/workflows/keep-database-awake.yml` reads one row of the public directory every day. GitHub switches off scheduled workflows in a repository with no commits for 60 days, and emails the owner first; re-enable it from the repository's Actions tab if that happens.
- **If it is paused anyway:** sign in to Supabase, open the project, and choose "Restore project". It takes a few minutes and nothing is lost.
- **The lasting fix:** Supabase's Pro plan (about $25 a month) never pauses and adds daily backups. Worth it once real presenters and schools depend on the portal.

## Scheduled jobs

Two jobs run inside the database (`supabase/live/schedule.sql` sets them up):

| Job | When | What it does |
|---|---|---|
| `c4c-monthly-checkin` | 9:00 AM Eastern on the 1st | Queues the "Anything changed?" email for every live presenter |
| `c4c-send-mail` | Every two minutes | Wakes the mail sender, only if something is queued |

To see them and their recent runs (SQL editor):

```sql
select jobname, schedule, active from cron.job;
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 20;
```

To change how often presenters are asked, change the first job's schedule. For every other month: `select cron.schedule('c4c-monthly-checkin', '0 14 1 */2 *', $$select public.queue_profile_checkins()$$);`

## Everyday admin tasks

**Add an admin** (Supabase SQL editor):

```sql
insert into admin_allowlist (email) values ('someone@counselorsforchange.org');
```

They become an admin as soon as they have a confirmed account.

**Remove an admin:**

```sql
delete from admin_allowlist where email = 'someone@counselorsforchange.org';
update profiles set role = 'professional' where email = 'someone@counselorsforchange.org';
```

**Delete someone's account entirely:** Supabase, Authentication, Users, delete the user. Their profile and private details are removed with it. A presenter who has sessions on record cannot be deleted this way; pause the profile instead so impact numbers stay intact.

**An email shows as failed:** Admin, Emails shows Google's reason under the status. Fix the cause (most often a mistyped address), then choose "Try again".

**After changing an email template** (`supabase/functions/_shared/emails.js`): push the change, put the new commit id in the import line at the top of `supabase/functions/send-queue/index.ts`, and redeploy the `send-queue` function. Until then the sender keeps using the wording from the commit it was built with.

## What Supabase's security advisor will still list

The advisor warns about functions that signed-in users can call with elevated rights. Those are the portal's actions (accept a request, choose a presenter, cancel, set a date, confirm a check-in, and so on). Each one checks who is calling before it does anything, and the automated tests cover those checks.

Signed-out visitors can call five: the tracking lookup, unsubscribe, the one-click check-in link, and the two the mail sender uses. The first three need a tracking number plus email or an unguessable token. The mail sender's two refuse anyone who does not present its secret, which is stored where the public API cannot read it.
