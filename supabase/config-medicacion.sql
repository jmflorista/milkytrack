-- v14: lista de medicación editable desde la app
alter table public.ajustes add column if not exists meds_cfg jsonb;

-- v21: la Edge Function lee los ajustes (medicación del resumen) y da de alta tomas y dosis (Atajos de iOS)
grant select on public.ajustes to service_role;
grant select, insert on public.tomas to service_role;
grant select, insert on public.meds to service_role;
