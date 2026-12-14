-- Ouvre les recettes et les photos sans mot de passe (choix de David, 14.12.2026).
-- Pour revenir en arrière : remplacer « anon, authenticated » par « authenticated ».
drop policy if exists "famille" on public.recettes;
create policy "famille" on public.recettes for all to anon, authenticated using (true) with check (true);
drop policy if exists "famille photos" on storage.objects;
create policy "famille photos" on storage.objects for all to anon, authenticated
  using (bucket_id = 'photos') with check (bucket_id = 'photos');
