-- Advisor onboarding without waiting for each advisor to sign in.
--
-- * Every advisor named on a student's Advising Report is checked against Ohio State's directory by the
--   server (/api/advisor-sync). If the directory lists an academic-advising job for them, preenroll_advisor()
--   creates their public.advisors row ahead of time, marks it verified ("osu_directory"), and assigns the
--   requests their students already sent. They are an advisor the first time they sign in.
-- * advisors.photo_url: the headshot from the advisor's public college staff page (Fisher: fisher.osu.edu/people/name.#).
--   OSU's Find People directory has no photos. Null = show initials.
-- * verified_source: 'osu_directory' (confirmed by the directory) or 'manual' (added by hand: demo logins,
--   lecturers who advise). Only the server token or a migration can set these columns.

alter table public.advisors
  add column if not exists photo_url text check (photo_url is null or photo_url ~ '^https://'),
  add column if not exists verified_source text check (verified_source in ('osu_directory', 'manual')),
  add column if not exists verified_at timestamptz;

update public.advisors
set verified_source = case when osu_username is not null then 'osu_directory' else 'manual' end,
    verified_at = coalesce(verified_at, created_at)
where verified_source is null;

-- Server-only: the OSU usernames and names of advisors named on students' reports, so the server can check
-- them in the directory. No student data leaves: only the advisor fields from each report.
create or replace function public.advisor_sync_candidates(p_token text)
returns table (username text, advisor_name text, students bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from private.settings
    where key = 'events_write_token_sha256'
      and value = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
  ) then
    raise exception 'not allowed';
  end if;
  return query
    select lower(p.advisor_directory ->> 'username'), min(p.advisor_name), count(*)
    from public.student_profiles p
    where p.advisor_directory ->> 'username' ~ '^[a-z-]+\.[0-9]+$'
    group by 1;
end;
$$;
revoke all on function public.advisor_sync_candidates(text) from public;
grant execute on function public.advisor_sync_candidates(text) to anon, authenticated;

-- Server-only: create (or refresh) a directory-confirmed advisor before they have an account. The email
-- is always the OSU username's @osu.edu address. Returns the advisor id. Never touches a row added by hand
-- beyond linking its username and photo.
create or replace function public.preenroll_advisor(
  p_token text,
  p_username text,
  p_full_name text,
  p_title text,
  p_office text,
  p_photo_url text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := lower(trim(p_username));
  v_email text := v_username || '@osu.edu';
  v_photo text := nullif(trim(coalesce(p_photo_url, '')), '');
  v_id uuid;
begin
  if not exists (
    select 1 from private.settings
    where key = 'events_write_token_sha256'
      and value = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
  ) then
    raise exception 'not allowed';
  end if;
  if v_username !~ '^[a-z-]+\.[0-9]+$' then
    raise exception 'not an OSU username';
  end if;
  if v_photo is not null and v_photo !~ '^https://' then
    v_photo := null;
  end if;

  select id into v_id from public.advisors where osu_username = v_username or email = v_email limit 1;
  if v_id is null then
    insert into public.advisors (email, full_name, title, office, osu_username, photo_url, verified_source, verified_at)
    values (
      v_email,
      left(coalesce(nullif(trim(p_full_name), ''), v_username), 120),
      left(coalesce(nullif(trim(p_title), ''), 'Academic Advisor'), 200),
      left(coalesce(nullif(trim(p_office), ''), 'Undergraduate Advising'), 200),
      v_username, v_photo, 'osu_directory', now()
    )
    returning id into v_id;
  else
    update public.advisors
    set osu_username = v_username,
        photo_url = coalesce(v_photo, photo_url),
        verified_source = case when verified_source = 'manual' then 'manual' else 'osu_directory' end,
        verified_at = case when verified_source = 'manual' then verified_at else now() end
    where id = v_id;
  end if;

  -- Requests this advisor's students already sent.
  perform set_config('buckai.assigning_advisor', 'on', true);
  update public.advising_requests r
  set advisor_id = v_id
  where r.advisor_id is null and public.advisor_for_student(r.user_id) = v_id;
  perform set_config('buckai.assigning_advisor', '', true);

  return v_id;
end;
$$;
revoke all on function public.preenroll_advisor(text, text, text, text, text, text) from public;
grant execute on function public.preenroll_advisor(text, text, text, text, text, text) to anon, authenticated;

-- Self-enrollment on sign-in also counts as directory-verified.
create or replace function public.enroll_advisor(
  p_token text,
  p_user_id uuid,
  p_email text,
  p_username text,
  p_full_name text,
  p_title text,
  p_office text,
  p_directory_advisor boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
  v_username text := lower(trim(p_username));
  v_id uuid;
begin
  if not exists (
    select 1 from private.settings
    where key = 'events_write_token_sha256'
      and value = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
  ) then
    raise exception 'not allowed';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id and lower(u.email) = v_email) then
    raise exception 'unknown account';
  end if;
  if v_username !~ '^[a-z-]+\.[0-9]+$' or split_part(v_email, '@', 1) <> v_username then
    raise exception 'not an OSU username';
  end if;
  if not coalesce(p_directory_advisor, false) then
    return false;
  end if;

  insert into public.advisors (email, full_name, title, office, osu_username, verified_source, verified_at)
  values (
    v_email,
    left(coalesce(nullif(trim(p_full_name), ''), v_username), 120),
    left(coalesce(nullif(trim(p_title), ''), 'Academic Advisor'), 200),
    left(coalesce(nullif(trim(p_office), ''), 'Undergraduate Advising'), 200),
    v_username, 'osu_directory', now()
  )
  on conflict (email) do update set osu_username = excluded.osu_username
  returning id into v_id;

  perform set_config('buckai.assigning_advisor', 'on', true);
  update public.advising_requests r
  set advisor_id = v_id
  where r.advisor_id is null and public.advisor_for_student(r.user_id) = v_id;
  perform set_config('buckai.assigning_advisor', '', true);

  return true;
end;
$$;
