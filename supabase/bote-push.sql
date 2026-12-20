-- Milky Track v73 · aviso push cuando queda poca leche en el bote
-- Ejecutar una vez en Supabase → SQL Editor. No hace falta volver a desplegar ninguna función.

alter table public.ajustes add column if not exists bote jsonb;
alter table public.ajustes add column if not exists bote_aviso_for text;

-- La app guarda en ajustes.bote: push (sí/no), aviso_at (cuándo quedarán los días de aviso),
-- abierto (inicio del bote actual), aviso_dias y reserva. Aquí solo se envía, una vez por bote.
create or replace function public.revisar_bote()
returns void language plpgsql security definer set search_path = public as $$
declare
  a ajustes%rowtype; b jsonb; res int; d int; txt text;
  hora time := (now() at time zone 'Europe/Madrid')::time;
begin
  select * into a from ajustes where id = 1;
  if not found then return; end if;
  b := a.bote;
  if b is null or coalesce((b->>'push')::boolean, false) = false
     or b->>'aviso_at' is null or b->>'abierto' is null then return; end if;
  if now() < (b->>'aviso_at')::timestamptz then return; end if;
  if a.bote_aviso_for is not distinct from (b->>'abierto') then return; end if;
  if hora < time '09:00' or hora >= time '22:00' then return; end if;

  res := coalesce((b->>'reserva')::int, 0);
  d := coalesce((b->>'aviso_dias')::int, 2);
  txt := 'Queda leche en el bote para unos ' || d || case when d = 1 then ' día. ' else ' días. ' end
      || case when res > 0 then 'Tienes ' || res || case when res = 1 then ' bote' else ' botes' end || ' de reserva.'
              else 'No hay botes de reserva: toca comprar.' end;
  perform public.push_enviar('Milky Track', txt, 'bote-' || (b->>'abierto'));
  update ajustes set bote_aviso_for = b->>'abierto' where id = 1;
end $$;
revoke all on function public.revisar_bote() from public, anon, authenticated;

-- Revisión cada 15 minutos
do $$ begin perform cron.unschedule('milky-bote'); exception when others then null; end $$;
select cron.schedule('milky-bote', '*/15 * * * *', 'select public.revisar_bote()');
