-- Milky Track: permite guardar en la cuenta si la medicación se muestra en Registro.
-- Ejecútalo una vez en Supabase > SQL Editor.
alter table public.ajustes add column if not exists meds_registro boolean not null default true;
