-- =====================================================================
-- 지후 English — 푸시 알림 (schema.sql 다음에 한 번 실행, 여러 번 실행해도 안전)
--  · 알림 받을 기기 목록 저장
--  · 지후가 하루치를 통과하면 → 부모님께 바로 알림
--  · 매일 07:30 / 21:00 (한국 시간) → 아직 안 했으면 지후에게 독려 알림 (21:00엔 부모님께도)
--  · Edge Function 'push' 가 실제 발송 (supabase/functions/push/index.ts)
-- =====================================================================

create extension if not exists pg_net with schema extensions;   -- DB → Edge Function 호출
create extension if not exists pg_cron;                         -- 매일 정해진 시각 실행

-- 1) 알림 받을 기기
create table if not exists push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  learner_id uuid not null references learners(id) on delete cascade,
  role       text not null check (role in ('kid', 'parent')),
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_ok_at timestamptz
);
alter table push_subscriptions enable row level security;
drop policy if exists "own push subs" on push_subscriptions;
create policy "own push subs" on push_subscriptions for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and learner_id in (select id from learners));

-- 2) 알림 서명 키 보관 (서버만 읽음 — 정책 없음)
create table if not exists push_config (
  key        text primary key,
  value      jsonb not null,
  created_at timestamptz not null default now()
);
alter table push_config enable row level security;

-- 3) DB → 발송 기능 호출용 비밀값 (자동 생성, Vault 에 보관)
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'je_push_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'je_push_secret');
  end if;
end $$;

create or replace function public.je_push_secret_ok(p text)
returns boolean language sql security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'je_push_secret' and decrypted_secret = p)
$$;
revoke all on function public.je_push_secret_ok(text) from public, anon, authenticated;
grant execute on function public.je_push_secret_ok(text) to service_role;

create or replace function public.je_push_call(body jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url     := 'https://bjgliqyppicrtuojgbrg.supabase.co/functions/v1/push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'je_push_secret')),
    body    := body
  );
exception when others then
  raise warning 'je_push_call failed: %', sqlerrm;   -- 알림이 실패해도 학습 저장은 막지 않음
end $$;
revoke all on function public.je_push_call(jsonb) from public, anon, authenticated;

-- 4) 하루치 통과 → 부모님 알림 (예전 기록을 옮길 때 알림 폭탄이 오지 않게 6시간 이내 통과만)
create or replace function public.je_on_day_passed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'passed'
     and (tg_op = 'INSERT' or old.status is distinct from 'passed')
     and coalesce(new.passed_at, now()) > now() - interval '6 hours' then
    perform public.je_push_call(jsonb_build_object('type', 'passed', 'learner_id', new.learner_id, 'day', new.day));
  end if;
  return new;
end $$;
drop trigger if exists je_day_passed_push on day_progress;
create trigger je_day_passed_push
  after insert or update of status on day_progress
  for each row execute function public.je_on_day_passed();

-- 5) 매일 독려 알림 (pg_cron 은 UTC 기준: 07:30 KST = 22:30 UTC 전날, 21:00 KST = 12:00 UTC)
select cron.schedule('je-remind-morning', '30 22 * * *', $$ select public.je_push_call('{"type":"remind","slot":"morning"}'::jsonb) $$);
select cron.schedule('je-remind-night',   '0 12 * * *',  $$ select public.je_push_call('{"type":"remind","slot":"night"}'::jsonb) $$);

-- 확인용: 예약 목록
select jobname, schedule from cron.job where jobname like 'je-%' order by jobname;
