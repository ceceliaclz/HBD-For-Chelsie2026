-- 我们的地图 — emergency undo of step 2. Puts the tables back to how they
-- were before (open to anyone with the public key). Step 1's functions stay.

begin;

grant select, insert, update, delete on public.couple_books, public.members, public.places
  to anon, authenticated;

drop policy if exists "anon_all_books" on public.couple_books;
create policy "anon_all_books" on public.couple_books for all using (true) with check (true);
drop policy if exists "anon_all_members" on public.members;
create policy "anon_all_members" on public.members for all using (true) with check (true);
drop policy if exists "anon_all_places" on public.places;
create policy "anon_all_places" on public.places for all using (true) with check (true);

commit;

select 'undone — the tables are open again' as result;
