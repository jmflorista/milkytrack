-- Milky Track · hora del resumen diario configurable (hora de Madrid)
-- Ejecutar una vez en Supabase → SQL Editor.

alter table public.ajustes add column if not exists resumen_hora time not null default '09:30';

create or replace function public.revisar_avisos()
returns void language plpgsql security definer set search_path = public as $$
declare
  a ajustes%rowtype; mins int; rmin int; hmin int;
  hoy date := (now() at time zone 'Europe/Madrid')::date;
  hora time := (now() at time zone 'Europe/Madrid')::time;
begin
  select * into a from ajustes where id = 1;
  if not found then return; end if;

  -- Resumen diario: a la hora elegida, con margen de 2,5 h por si falla una revisión
  rmin := extract(hour from a.resumen_hora)::int * 60 + extract(minute from a.resumen_hora)::int;
  hmin := extract(hour from hora)::int * 60 + extract(minute from hora)::int;
  if a.resumen and hmin >= rmin and hmin < rmin + 150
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
end $$;
revoke all on function public.revisar_avisos() from public, anon, authenticated;
