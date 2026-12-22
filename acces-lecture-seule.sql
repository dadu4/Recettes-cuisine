-- À coller dans Supabase : menu « SQL Editor » > « New query » > coller > « Run ».
-- Sépare les accès : les comptes de la liste « editeurs » peuvent tout faire,
-- tous les autres comptes peuvent seulement voir les recettes et les photos.
--
-- La première fois, les comptes qui existent déjà (la famille) entrent dans la liste.
-- Un compte créé ensuite est donc en lecture seule. Relancer ce fichier ne change pas la liste.
-- La liste garde l'adresse e-mail : un compte supprimé puis recréé avec la même adresse retrouve ses droits.

create table if not exists public.editeurs (email text primary key);
alter table public.editeurs enable row level security;   -- aucune règle : la liste est invisible depuis l'application
revoke all on public.editeurs from anon, authenticated;

insert into public.editeurs (email)
  select lower(email) from auth.users
  where email is not null and not exists (select 1 from public.editeurs)
  on conflict do nothing;

-- Répond « oui » si la personne connectée est dans la liste.
create or replace function public.peut_modifier() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (
    select 1 from auth.users u join public.editeurs e on e.email = lower(u.email) where u.id = auth.uid()) $$;
revoke all on function public.peut_modifier() from public, anon;
grant execute on function public.peut_modifier() to authenticated;

-- Recettes
drop policy if exists "famille" on public.recettes;
drop policy if exists "lecture" on public.recettes;
drop policy if exists "ajout" on public.recettes;
drop policy if exists "modification" on public.recettes;
drop policy if exists "suppression" on public.recettes;
create policy "lecture" on public.recettes for select to authenticated using (true);
create policy "ajout" on public.recettes for insert to authenticated with check ((select public.peut_modifier()));
create policy "modification" on public.recettes for update to authenticated
  using ((select public.peut_modifier())) with check ((select public.peut_modifier()));
create policy "suppression" on public.recettes for delete to authenticated using ((select public.peut_modifier()));

-- Photos
drop policy if exists "famille photos" on storage.objects;
drop policy if exists "lecture photos" on storage.objects;
drop policy if exists "ajout photos" on storage.objects;
drop policy if exists "modification photos" on storage.objects;
drop policy if exists "suppression photos" on storage.objects;
create policy "lecture photos" on storage.objects for select to authenticated using (bucket_id = 'photos');
create policy "ajout photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (select public.peut_modifier()));
create policy "modification photos" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (select public.peut_modifier()))
  with check (bucket_id = 'photos' and (select public.peut_modifier()));
create policy "suppression photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (select public.peut_modifier()));

-- Affiche les comptes qui peuvent modifier.
select email as "peut modifier" from public.editeurs order by email;
