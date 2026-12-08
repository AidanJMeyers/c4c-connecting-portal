-- =====================================================================
-- Connections 4 Change · delivering the email queue
--
-- Every email the portal writes lands in email_outbox as "queued". A small sender
-- (supabase/functions/send-queue) wakes every couple of minutes, takes a few queued rows,
-- sends them through the C4C mailbox and reports back. It talks to the database only
-- through the two functions below, and must present a shared secret each time. The secret
-- lives in private_settings, which nobody can read through the public API.
--
--   * claim_queued_emails   hand the sender its next few emails
--   * finish_email          record that one was sent, or why it was not
--
-- Safety rules built in here rather than in the sender:
--   * anything queued more than 3 days ago is marked skipped, never sent late
--   * made-up addresses (.invalid, .test, .example, example.com and friends) are skipped
--   * an email is tried at most 5 times, 10 minutes apart, then marked failed
-- =====================================================================

alter table email_outbox add column claimed_at timestamptz;          -- when the sender last picked it up
alter table email_outbox add column attempts int not null default 0;

-- Settings that must never be readable through the API (no policies, no grants).
create table private_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
alter table private_settings enable row level security;
revoke all on private_settings from anon, authenticated;

-- The sender's shared secret. Created once, at random; rotate it by updating this row.
insert into private_settings (key, value)
values ('mail_sender_secret', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));

create or replace function mail_sender_ok(p_secret text) returns boolean
language sql stable security definer set search_path = public as $$
  select length(coalesce(p_secret, '')) >= 32
     and exists (select 1 from private_settings where key = 'mail_sender_secret' and value = p_secret);
$$;

-- True for addresses that can never receive mail (sample and test accounts).
create or replace function is_undeliverable(p_email text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(lower(p_email) ~ '(\.invalid|\.test|\.example|\.localhost|@example\.(com|org|net))$', true);
$$;

-- Hand the sender its next emails, oldest first, and note that they were picked up.
create or replace function claim_queued_emails(p_secret text, p_limit int default 10) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rows jsonb;
begin
  if not mail_sender_ok(p_secret) then raise exception 'Not allowed'; end if;

  update email_outbox set status = 'skipped', error = 'Queued more than 3 days before it could be sent'
   where status = 'queued' and created_at < now() - interval '3 days';
  update email_outbox set status = 'skipped', error = 'Sample or test address'
   where status = 'queued' and not exists (select 1 from unnest(to_emails) as e where not is_undeliverable(e));

  with picked as (
    select id from email_outbox
     where status = 'queued' and attempts < 5
       and (claimed_at is null or claimed_at < now() - interval '10 minutes')
     order by id
     limit least(greatest(coalesce(p_limit, 10), 0), 25)          -- 0 just checks the secret and tidies up
     for update skip locked
  ), claimed as (
    update email_outbox o set claimed_at = now(), attempts = o.attempts + 1
      from picked where o.id = picked.id
    returning o.id, o.template, o.payload,
              (select coalesce(array_agg(e), '{}') from unnest(o.to_emails) as e where not is_undeliverable(e)) as to_emails,
              (select coalesce(array_agg(e), '{}') from unnest(o.cc_emails) as e where not is_undeliverable(e)) as cc_emails
  )
  select coalesce(jsonb_agg(to_jsonb(claimed) order by claimed.id), '[]'::jsonb) into v_rows from claimed;
  return v_rows;
end $$;

-- The sender reports the outcome of one email.
create or replace function finish_email(p_secret text, p_id bigint, p_sent boolean, p_detail text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not mail_sender_ok(p_secret) then raise exception 'Not allowed'; end if;
  if p_sent then
    update email_outbox set status = 'sent', sent_at = now(), provider_id = left(p_detail, 200), error = null
     where id = p_id and status = 'queued';
  else
    update email_outbox
       set error = left(coalesce(p_detail, 'Unknown error'), 500),
           status = (case when attempts >= 5 then 'failed' else 'queued' end)::email_status
     where id = p_id and status = 'queued';
  end if;
end $$;

-- Admin: put a failed email back in the queue for another try (the Emails tab "Try again" button).
create or replace function retry_email(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update email_outbox set status = 'queued', attempts = 0, claimed_at = null, error = null
   where id = p_id and status = 'failed';
end $$;

revoke execute on function mail_sender_ok(text), is_undeliverable(text), claim_queued_emails(text, int),
                           finish_email(text, bigint, boolean, text), retry_email(bigint)
  from public, anon, authenticated;
-- The sender calls these with the public key plus the secret; without the secret they refuse.
grant execute on function claim_queued_emails(text, int), finish_email(text, bigint, boolean, text) to anon, authenticated;
grant execute on function retry_email(bigint) to authenticated;
