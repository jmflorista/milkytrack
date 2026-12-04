-- Milky Track · avisos con notificaciones web (sustituye a Telegram)

-- 1) Quitar Telegram
drop function if exists public.aviso_prueba();
drop function if exists public.tg_enviar(text);
drop table if exists public.telegram_cfg;

-- 2) Claves de envío (las crea la función la primera vez) y móviles registrados
create table if not exists public.push_cfg (
  id int primary key default 1 check (id = 1),
  vapid_public text,
  vapid_private text,
  cron_secret text not null default gen_random_uuid()::text
);
insert into public.push_cfg (id) values (1) on conflict do nothing;
alter table public.push_cfg enable row level security;
revoke all on public.push_cfg from anon, authenticated;
grant usage on schema public to service_role;
grant select, update on public.push_cfg to service_role;

create table if not exists public.push_subs (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamptz default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "solo usuarios con sesión" on public.push_subs;
create policy "solo usuarios con sesión" on public.push_subs
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.push_subs to authenticated;
grant select, delete on public.push_subs to service_role;

-- 3) Llamada a la función de envío
create or replace function public.push_enviar(titulo text, texto text, etiqueta text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  select cron_secret into s from push_cfg where id = 1;
  perform net.http_post(
    url := 'https://sprugeomabcgzipewmun.supabase.co/functions/v1/enviar-push',
    body := jsonb_build_object('action', 'enviar', 'title', titulo, 'body', texto, 'tag', etiqueta),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s));
end $$;
revoke all on function public.push_enviar(text, text, text) from public, anon, authenticated;

-- 4) Revisión que se ejecuta cada minuto (la tarea 'milky-avisos' ya existe)
create or replace function public.revisar_avisos()
returns void language plpgsql security definer set search_path = public as $$
declare a ajustes%rowtype; mins int;
begin
  select * into a from ajustes where id = 1;
  if not found or not a.activo or a.next_at is null then return; end if;

  if now() >= a.next_at - make_interval(mins => a.minutos) and now() < a.next_at
     and a.pre_for is distinct from a.next_at then
    mins := ceil(extract(epoch from (a.next_at - now())) / 60);
    perform public.push_enviar('Milky Track',
      '🍼 Próxima toma en ' || mins || ' min (' || a.next_label || ')'
      || coalesce(' · última: ' || a.last_ml || ' ml', ''),
      'pre-' || extract(epoch from a.next_at)::bigint);
    update ajustes set pre_for = a.next_at where id = 1;
  end if;

  if a.avisar_pasada and now() >= a.next_at and now() < a.next_at + interval '60 minutes'
     and a.late_for is distinct from a.next_at then
    perform public.push_enviar('Milky Track',
      '⏰ Ya ha pasado la hora de la toma (' || a.next_label || ') y no hay ninguna registrada.',
      'late-' || extract(epoch from a.next_at)::bigint);
    update ajustes set late_for = a.next_at where id = 1;
  end if;
end $$;
revoke all on function public.revisar_avisos() from public, anon, authenticated;


-- 5) Resumen diario a las 9:30 (hora de Madrid) con los datos del día anterior
alter table public.ajustes add column if not exists resumen boolean not null default true;
alter table public.ajustes add column if not exists resumen_for date;

create or replace function public.push_resumen()
returns void language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  select cron_secret into s from push_cfg where id = 1;
  perform net.http_post(
    url := 'https://sprugeomabcgzipewmun.supabase.co/functions/v1/enviar-push',
    body := jsonb_build_object('action', 'resumen'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s));
end $$;
revoke all on function public.push_resumen() from public, anon, authenticated;

create or replace function public.revisar_avisos()
returns void language plpgsql security definer set search_path = public as $$
declare
  a ajustes%rowtype; mins int;
  hoy date := (now() at time zone 'Europe/Madrid')::date;
  hora time := (now() at time zone 'Europe/Madrid')::time;
begin
  select * into a from ajustes where id = 1;
  if not found then return; end if;

  if a.resumen and hora >= time '09:30' and hora < time '12:00'
     and a.resumen_for is distinct from hoy then
    update ajustes set resumen_for = hoy where id = 1;
    perform public.push_resumen();
  end if;

  if not a.activo or a.next_at is null then return; end if;

  if now() >= a.next_at - make_interval(mins => a.minutos) and now() < a.next_at
     and a.pre_for is distinct from a.next_at then
    mins := ceil(extract(epoch from (a.next_at - now())) / 60);
    perform public.push_enviar('Milky Track',
      '🍼 Próxima toma en ' || mins || ' min (' || a.next_label || ')'
      || coalesce(' · última: ' || a.last_ml || ' ml', ''),
      'pre-' || extract(epoch from a.next_at)::bigint);
    update ajustes set pre_for = a.next_at where id = 1;
  end if;

  if a.avisar_pasada and now() >= a.next_at and now() < a.next_at + interval '60 minutes'
     and a.late_for is distinct from a.next_at then
    perform public.push_enviar('Milky Track',
      '⏰ Ya ha pasado la hora de la toma (' || a.next_label || ') y no hay ninguna registrada.',
      'late-' || extract(epoch from a.next_at)::bigint);
    update ajustes set late_for = a.next_at where id = 1;
  end if;
end $$;
revoke all on function public.revisar_avisos() from public, anon, authenticated;
