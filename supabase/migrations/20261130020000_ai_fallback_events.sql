-- ai_fallback: the server answered without Claude (canned chat reply, rule-based advisor summary, failed report
-- reading or plan). Before this, an invalid or out-of-credit ANTHROPIC_API_KEY went unnoticed for days.
-- events.detail = '<feature>:<reason>', e.g. 'chat:auth'. Features: chat, report, review, plan. Reasons: no_key,
-- auth (401/403, bad or revoked key), credits (billing / credit balance), rate_limit (429), overloaded (5xx/529),
-- timeout, bad_output (Claude answered but not valid JSON), other. Never the error text or the student's question.

alter table public.events add column if not exists detail text check (detail is null or detail ~ '^[a-z_]{1,20}:[a-z_]{1,20}$');

alter table public.events drop constraint events_event_check;
alter table public.events add constraint events_event_check check (event in (
  'visit', 'sign_up', 'core_action', 'plan_built', 'seat_alert_added', 'advisor_booked', 'advisor_escalated', 'ai_fallback'
));

-- Server-only (same token as record_event).
create or replace function public.record_ai_fallback(p_token text, p_actor_id text, p_feature text, p_reason text)
returns void
language plpgsql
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
  if p_feature not in ('chat', 'report', 'review', 'plan') then
    raise exception 'unsupported feature';
  end if;
  if p_reason not in ('no_key', 'auth', 'credits', 'rate_limit', 'overloaded', 'timeout', 'bad_output', 'other') then
    raise exception 'unsupported reason';
  end if;
  insert into public.events (event, actor_id, detail)
  values ('ai_fallback', left(coalesce(nullif(p_actor_id, ''), 'anonymous'), 64), p_feature || ':' || p_reason);
end;
$$;
revoke all on function public.record_ai_fallback(text, text, text, text) from public;
grant execute on function public.record_ai_fallback(text, text, text, text) to anon, authenticated;
