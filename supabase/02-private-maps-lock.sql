-- 我们的地图 — step 2 of 2: CLOSE the old open door.
--
-- Run this only after step 1 has been run AND the website has been updated,
-- and you have opened your map once and seen it still sync.
--
-- After this, nobody can list or read the tables directly any more. A phone
-- reaches only the map it is a member of, through the functions from step 1.
-- Pages still open on the OLD version stop syncing until they are reloaded
-- (nothing saved on the phone is lost).
--
-- To undo: run 03-private-maps-unlock.sql.

begin;

drop policy if exists "anon_all_books" on public.couple_books;
drop policy if exists "anon_all_members" on public.members;
drop policy if exists "anon_all_places" on public.places;

alter table public.couple_books enable row level security;
alter table public.members enable row level security;
alter table public.places enable row level security;

revoke all on public.couple_books, public.members, public.places, public.place_photos
  from anon, authenticated;

commit;

select 'step 2 done — maps are private' as result;
