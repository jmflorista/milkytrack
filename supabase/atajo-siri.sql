-- Milky Track · clave para el atajo de Siri (función apuntar-toma)
-- Ejecutar una vez en Supabase → SQL Editor.
alter table public.ajustes add column if not exists atajo_clave text;
update public.ajustes set atajo_clave = md5(random()::text || clock_timestamp()::text) where atajo_clave is null;
select id, atajo_clave from public.ajustes;
