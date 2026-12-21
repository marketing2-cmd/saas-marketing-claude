-- =============================================================================
-- Dashboard só de mensagens (sem valores de cobrança)
-- =============================================================================
create or replace function public.messages_summary(p_days int default 7)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with s as (select timezone as tz from public.settings where id = 1),
  rng as (
    select (now() at time zone (select tz from s))::date - (greatest(p_days, 1) - 1) as d1,
           (now() at time zone (select tz from s))::date as d2
  ),
  out_msg as (
    select m.* from public.messages m
     where m.kind <> 'test'
       and (m.created_at at time zone (select tz from s))::date between (select d1 from rng) and (select d2 from rng)
  ),
  inb as (
    select i.* from public.inbound_messages i
     where (i.received_at at time zone (select tz from s))::date between (select d1 from rng) and (select d2 from rng)
  )
  select jsonb_build_object(
    'from', (select d1 from rng), 'to', (select d2 from rng),
    'sent',      (select count(*) from out_msg where sent_at is not null),
    'delivered', (select count(*) from out_msg where delivered_at is not null),
    'read',      (select count(*) from out_msg where read_at is not null),
    'clicked',   (select count(*) from out_msg where clicked_at is not null),
    'received',  (select count(*) from inb),
    'opt_out',   (select count(*) from inb where action_taken = 'opt_out'),
    'paid_claim',(select count(*) from inb where action_taken = 'paid_claim'),
    'failed',    (select count(*) from out_msg where status = 'failed'),
    'queued',    (select count(*) from public.messages where status = 'queued'),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object(
                'day', g::date,
                'sent', (select count(*) from out_msg where (sent_at at time zone (select tz from s))::date = g::date),
                'received', (select count(*) from inb where (received_at at time zone (select tz from s))::date = g::date)
              ) order by g), '[]'::jsonb)
              from generate_series((select d1 from rng), (select d2 from rng), interval '1 day') g)
  );
$$;

revoke execute on function public.messages_summary(int) from public, anon;
grant execute on function public.messages_summary(int) to authenticated, service_role;
