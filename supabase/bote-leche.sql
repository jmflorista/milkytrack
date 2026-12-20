-- Milky Track v65 · bote de leche (configuración y bote abierto)
-- Ejecutar una vez en Supabase → SQL Editor.
alter table public.ajustes add column if not exists bote jsonb;
