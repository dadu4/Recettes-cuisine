-- À coller une seule fois dans Supabase : menu « SQL Editor » > « New query » > coller > « Run ».
-- Crée le classeur des recettes et le dossier des photos, réservés à la famille connectée.
-- Exécuter ensuite acces-lecture-seule.sql pour séparer famille et lecture seule.

create table if not exists public.recettes (
  id   text primary key,
  data jsonb not null,
  maj  timestamptz not null default now()
);
alter table public.recettes enable row level security;
drop policy if exists "famille" on public.recettes;
create policy "famille" on public.recettes for all to authenticated using (true) with check (true);

-- Mise à jour en direct sur tous les appareils
alter publication supabase_realtime add table public.recettes;

-- Dossier des photos (privé)
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
  on conflict (id) do nothing;
drop policy if exists "famille photos" on storage.objects;
create policy "famille photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos') with check (bucket_id = 'photos');
