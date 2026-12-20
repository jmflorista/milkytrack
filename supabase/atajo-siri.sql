-- Milky Track · clave para el atajo de Siri (función apuntar-toma)
-- Ejecutar una vez en Supabase → SQL Editor.
alter table public.ajustes add column if not exists atajo_clave text not null default replace(gen_random_uuid()::text, '-', '');
