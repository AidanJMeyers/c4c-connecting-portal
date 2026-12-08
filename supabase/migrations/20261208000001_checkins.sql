-- =====================================================================
-- Connections 4 Change · monthly presenter check-in
--
-- Once a month the portal asks every live presenter "Anything changed?" by email.
-- One click on the link says "everything is current". Editing the profile counts too.
-- No reply means nothing changed, and the profile stays live.
--
--   * profile_checkins       one row per check-in email, with the one-click token
--   * queue_profile_checkins the monthly run, also the "Send check-in now" button
--   * confirm_checkin        the link in the email (no sign-in; the token is the key)
--   * confirm_my_profile     the button on the presenter's account page
--
-- The monthly schedule itself is set on Supabase, not here (see supabase/live/schedule.sql),
-- because the test database has no scheduler.
-- =====================================================================

create table profile_checkins (
  id              bigint generated always as identity primary key,
  professional_id uuid not null references professionals (id) on delete cascade,
  sent_at         timestamptz not null default now(),
  token           text not null unique default replace(gen_random_uuid()::text, '-', ''),
  responded_at    timestamptz,
  response        text check (response in ('confirmed', 'updated'))   -- one click, or edited the profile
);
create index on profile_checkins (professional_id, sent_at desc);

-- ---------------------------------------------------------------- guards
-- Same rules as before, plus: whenever a presenter saves their own profile, it counts as
-- confirmed today.
create or replace function professionals_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not is_privileged() then
      new.status := 'pending';
      new.approved_at := null;
    end if;
  else
    if not is_privileged() then
      new.id := old.id;
      new.created_at := old.created_at;
      new.status := old.status;
      new.approved_at := old.approved_at;
      if (new.license_type is distinct from old.license_type
          or new.license_state is distinct from old.license_state)
         and old.status in ('approved', 'rejected') then
        new.status := 'pending';
        new.approved_at := null;
      end if;
    end if;
    new.updated_at := now();
  end if;
  if auth.uid() = new.id then
    new.profile_confirmed_at := now();
  end if;
  if new.status = 'approved' and new.approved_at is null then
    new.approved_at := now();
  end if;
  return new;
end $$;

-- Same emails as before, plus: a newly confirmed profile closes any check-in still waiting.
create or replace function professionals_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_payload jsonb;
begin
  select email into v_email from profiles where id = new.id;
  v_payload := jsonb_build_object('presenter_name', new.display_name, 'presenter_email', v_email,
                                  'license_type', new.license_type, 'license_state', new.license_state);
  if tg_op = 'INSERT' then
    perform enqueue_email('application_received', array[v_email], null, v_payload);
    perform enqueue_email('admin_new_presenter', admin_emails(), null, v_payload);
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status = 'approved' then
      perform enqueue_email('profile_approved', array[v_email], null, v_payload);
    elsif new.status = 'pending' and old.status = 'approved' then
      perform enqueue_email('admin_reverify_presenter', admin_emails(), null, v_payload);
    end if;
  end if;
  if new.profile_confirmed_at > coalesce(old.profile_confirmed_at, '-infinity') then
    update profile_checkins set responded_at = new.profile_confirmed_at, response = 'updated'
     where professional_id = new.id and responded_at is null;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- check-in actions
-- Internal: record "this profile is current as of now" and close any waiting check-in.
create or replace function mark_profile_current(p_professional_id uuid) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := now();
begin
  update profile_checkins set responded_at = v_now, response = 'confirmed'
   where professional_id = p_professional_id and responded_at is null;
  update professionals set profile_confirmed_at = v_now where id = p_professional_id;
  return v_now;
end $$;

-- A signed-in presenter chooses "Yes, everything is current" on their account page.
create or replace function confirm_my_profile() returns timestamptz
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from professionals where id = auth.uid()) then
    raise exception 'Create your presenter profile first';
  end if;
  return mark_profile_current(auth.uid());
end $$;

-- The one-click link in the check-in email. No sign-in needed; the token is the key, and
-- all it can do is say "nothing changed". Links stop working 90 days after they are sent.
create or replace function confirm_checkin(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c profile_checkins%rowtype;
  v_at timestamptz;
begin
  if length(coalesce(p_token, '')) < 32 then return jsonb_build_object('ok', false); end if;
  select * into c from profile_checkins where token = p_token and sent_at > now() - interval '90 days';
  if not found then return jsonb_build_object('ok', false); end if;
  v_at := coalesce(c.responded_at, mark_profile_current(c.professional_id));
  return jsonb_build_object('ok', true, 'confirmed_at', v_at,
    'presenter_name', (select display_name from professionals where id = c.professional_id));
end $$;

-- Email every live presenter who has not had a check-in in the last 25 days. Returns how
-- many were queued, so running it twice in a month does nothing the second time.
-- Callers: a signed-in admin ("Send check-in now"), the monthly schedule, or the SQL editor.
-- Signed-out visitors cannot run it at all (no grant), so a caller with no user id is trusted.
create or replace function queue_profile_checkins() returns int
language plpgsql security definer set search_path = public as $$
declare
  p record;
  v_token text;
  n int := 0;
begin
  if auth.uid() is not null and not is_admin() then raise exception 'Admins only'; end if;
  for p in
    select pr.id, pr.display_name, pr.profile_confirmed_at, pf.email, pp.ins_expires
      from professionals pr
      join profiles pf on pf.id = pr.id
      left join professional_private pp on pp.professional_id = pr.id
     where pr.status = 'approved'
       and not exists (select 1 from profile_checkins c
                        where c.professional_id = pr.id and c.sent_at > now() - interval '25 days')
     order by pr.display_name
  loop
    insert into profile_checkins (professional_id) values (p.id) returning token into v_token;
    perform enqueue_email('profile_checkin', array[p.email], null, jsonb_build_object(
      'presenter_name', p.display_name, 'presenter_email', p.email, 'checkin_token', v_token,
      'last_confirmed_at', p.profile_confirmed_at, 'ins_expires', p.ins_expires));
    n := n + 1;
  end loop;
  return n;
end $$;

-- Admin dashboard data in one call. Each presenter now carries their latest check-in.
create or replace function admin_overview() returns jsonb
language plpgsql stable set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  return jsonb_build_object(
    'professionals', coalesce((
        select jsonb_agg(to_jsonb(p) || jsonb_build_object(
                           'email', pf.email, 'private', to_jsonb(pp) - 'professional_id',
                           'checkin', (select jsonb_build_object('sent_at', c.sent_at, 'responded_at', c.responded_at, 'response', c.response)
                                       from profile_checkins c where c.professional_id = p.id
                                       order by c.sent_at desc, c.id desc limit 1))
                         order by p.created_at desc)
        from professionals p
        join profiles pf on pf.id = p.id
        left join professional_private pp on pp.professional_id = p.id), '[]'::jsonb),
    'organizations', coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at desc) from organizations o), '[]'::jsonb),
    'requests', my_requests(),
    'outbox', coalesce((select jsonb_agg(to_jsonb(m) order by m.id desc)
                        from (select * from email_outbox order by id desc limit 200) m), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- access
-- A presenter sees their own check-ins; admins see all. Rows are written only by the
-- functions above.
alter table profile_checkins enable row level security;
create policy checkins_select on profile_checkins for select to authenticated
  using (professional_id = auth.uid() or is_admin());

revoke all on profile_checkins from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on function mark_profile_current(uuid), confirm_my_profile(), confirm_checkin(text), queue_profile_checkins()
  from public, anon, authenticated;

grant select (id, professional_id, sent_at, responded_at, response) on profile_checkins to authenticated;
grant execute on function confirm_my_profile(), queue_profile_checkins() to authenticated;
grant execute on function confirm_checkin(text) to anon, authenticated;
