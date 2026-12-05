-- Configuración de la medicación (v14): lista editable desde la app
alter table public.ajustes add column if not exists meds_cfg jsonb;
