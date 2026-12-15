-- v59: hitos (notas con fecha) que se marcan en los gráficos por días
create table if not exists public.notas (
  id text primary key,
  d  text not null,
  t  text not null
);
alter table public.notas enable row level security;
drop policy if exists "solo usuarios con sesión" on public.notas;
create policy "solo usuarios con sesión" on public.notas
  for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.notas to authenticated;
