-- Remet le mot de passe obligatoire (à utiliser seulement si sans-mot-de-passe.sql a été exécuté).
drop policy if exists "famille" on public.recettes;
create policy "famille" on public.recettes for all to authenticated using (true) with check (true);
drop policy if exists "famille photos" on storage.objects;
create policy "famille photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos') with check (bucket_id = 'photos');
