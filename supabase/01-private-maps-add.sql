-- 我们的地图 — step 1 of 2: ADD the private door.  Safe to run at any time.
--
-- Nothing that works today stops working after this script:
--   * the tables stay readable exactly as before (step 2 closes that),
--   * it adds functions through which a phone reads and writes ONLY the map
--     it is a member of (proved by the secret token the phone already holds),
--   * it lets a removed place be stored as status = 'removed',
--   * it adds a table and a storage bucket so photos can reach the other phone.
--
-- Run it in Supabase → SQL Editor.  It is idempotent: running it twice is fine.

begin;

-- A removed place stays as a tombstone, so the other phone removes it too.
alter table public.places drop constraint if exists places_status_check;
alter table public.places
  add constraint places_status_check check (status in ('visited', 'wish', 'removed'));

-- However a place is written (by a function below, or directly by an older
-- version of the page), an older copy never replaces a newer one, and a
-- removal is not undone by a copy made at the same instant.
create or replace function public.places_keep_newest() returns trigger
language plpgsql as $$
begin
  if new.updated_at < old.updated_at then
    return null;
  end if;
  if new.updated_at = old.updated_at and old.status = 'removed' and new.status <> 'removed' then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists places_keep_newest on public.places;
create trigger places_keep_newest before update on public.places
  for each row execute function public.places_keep_newest();

-- Which photos belong to which place. The image files live in Storage.
create table if not exists public.place_photos (
  id uuid primary key,
  book_id uuid not null references public.couple_books(id) on delete cascade,
  place_id uuid not null references public.places(id) on delete cascade,
  path text not null,
  removed boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists place_photos_book_idx on public.place_photos (book_id);
alter table public.place_photos enable row level security;
-- No policies on purpose: only the functions below may touch it.
revoke all on public.place_photos from anon, authenticated;

create or replace function public.map_api_version() returns integer
language sql immutable as $$ select 1 $$;

-- Internal: the caller must hold the token of a member of this map.
create or replace function public.map__member(p_book uuid, p_token text)
returns public.members
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m public.members;
begin
  select * into m from members where book_id = p_book and device_token = p_token;
  if not found or p_token is null or length(p_token) < 16 then
    raise exception 'not a member of this map' using errcode = '42501';
  end if;
  return m;
end $$;

create or replace function public.map__member_json(m public.members, p_token text)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'id', m.id, 'book_id', m.book_id, 'role', m.role, 'joined_at', m.joined_at,
    -- A phone only ever sees its own token.
    'device_token', case when m.device_token = p_token then m.device_token else '' end
  )
$$;

-- What an invite link shows: the map, and who is already there.
create or replace function public.map_open(p_code text, p_token text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b public.couple_books;
begin
  select * into b from couple_books where invite_code = upper(p_code);
  if not found then return null; end if;
  return jsonb_build_object(
    'book', to_jsonb(b),
    'members', coalesce((
      select jsonb_agg(public.map__member_json(m, p_token) order by m.joined_at)
      from members m where m.book_id = b.id
    ), '[]'::jsonb)
  );
end $$;

-- Sit down in a seat of the invited map. An empty seat is taken; an occupied
-- one is handed over (a new phone, or cleared browser data).
create or replace function public.map_claim(p_code text, p_role text, p_token text, p_member_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b public.couple_books;
  seat public.members;
  elsewhere public.members;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'a device token is required' using errcode = '22023';
  end if;
  select * into b from couple_books where invite_code = upper(p_code);
  if not found then
    raise exception 'invite not found' using errcode = 'P0002';
  end if;

  -- One at a time per map, so two phones cannot take the same seat at once.
  perform pg_advisory_xact_lock(hashtext(b.id::text));

  select * into seat from members where book_id = b.id and role = p_role;
  if found and seat.device_token = p_token then
    return public.map__member_json(seat, p_token);
  end if;
  select * into elsewhere from members
    where book_id = b.id and device_token = p_token and (seat.id is null or id <> seat.id);

  if seat.id is null then
    if elsewhere.id is not null then
      update members set role = p_role where id = elsewhere.id returning * into seat;
    else
      insert into members (id, book_id, role, device_token, joined_at)
      values (p_member_id, b.id, p_role, p_token, now())
      returning * into seat;
    end if;
    return public.map__member_json(seat, p_token);
  end if;

  if elsewhere.id is not null then
    -- One phone cannot hold both seats; free the other one first.
    update members set device_token = gen_random_uuid()::text where id = elsewhere.id;
  end if;
  update members set device_token = p_token where id = seat.id returning * into seat;
  return public.map__member_json(seat, p_token);
end $$;

-- Make sure the cloud knows this map and this phone's seat. Used on every
-- sync: it creates a map made offline, and never overwrites names.
create or replace function public.map_ensure(
  p_book_id uuid, p_code text, p_marker_pack text, p_created_at timestamptz,
  p_member_id uuid, p_role text, p_token text, p_joined_at timestamptz
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b public.couple_books;
  mine public.members;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'a device token is required' using errcode = '22023';
  end if;
  select * into b from couple_books where id = p_book_id;
  if not found then
    insert into couple_books (id, invite_code, marker_pack, created_at)
    values (p_book_id, upper(p_code), coalesce(p_marker_pack, 'stars'), coalesce(p_created_at, now()));
    insert into members (id, book_id, role, device_token, joined_at)
    values (p_member_id, p_book_id, p_role, p_token, coalesce(p_joined_at, now()));
    return;
  end if;

  select * into mine from members where id = p_member_id and book_id = p_book_id;
  if found then
    if mine.device_token = p_token then
      return;
    end if;
    -- Another device sits in this seat now. Only the invite code — the key
    -- to the map — lets this phone have it back; knowing ids is not enough.
    if upper(p_code) is distinct from b.invite_code then
      raise exception 'not a member of this map' using errcode = '42501';
    end if;
    update members set device_token = p_token where id = mine.id;
    return;
  end if;

  -- Not seated yet: only someone holding the invite code may sit down.
  if upper(p_code) is distinct from b.invite_code then
    raise exception 'not a member of this map' using errcode = '42501';
  end if;
  insert into members (id, book_id, role, device_token, joined_at)
  values (p_member_id, p_book_id, p_role, p_token, coalesce(p_joined_at, now()));
end $$;

-- Everything one phone needs about its own map, in one round trip.
create or replace function public.map_pull(p_book uuid, p_token text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.map__member(p_book, p_token);
  return jsonb_build_object(
    'book', (select to_jsonb(b) from couple_books b where b.id = p_book),
    'members', coalesce((
      select jsonb_agg(public.map__member_json(m, p_token) order by m.joined_at)
      from members m where m.book_id = p_book
    ), '[]'::jsonb),
    'places', coalesce((
      select jsonb_agg(to_jsonb(p)) from places p where p.book_id = p_book
    ), '[]'::jsonb),
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ph.id, 'place_id', ph.place_id, 'path', ph.path, 'removed', ph.removed
      ) order by ph.created_at, ph.id)
      from place_photos ph where ph.book_id = p_book
    ), '[]'::jsonb)
  );
end $$;

-- Upload changed places. The newest copy of a place wins; a place keeps the
-- id it was first given, so both phones always agree on it.
create or replace function public.map_push(p_book uuid, p_token text, p_places jsonb)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  touched integer;
begin
  perform public.map__member(p_book, p_token);
  insert into places as p (
    id, book_id, place_type, name, country_code, lat, lng, visitor,
    visited_on, status, wish_note, updated_at
  )
  select x.id, p_book, x.place_type, x.name, x.country_code, x.lat, x.lng, x.visitor,
         x.visited_on, coalesce(x.status, 'visited'), x.wish_note, x.updated_at
  from jsonb_to_recordset(p_places) as x(
    id uuid, place_type text, name text, country_code text, lat double precision,
    lng double precision, visitor text, visited_on date, status text, wish_note text,
    updated_at timestamptz
  )
  on conflict (book_id, place_type, country_code, name) do update set
    lat = excluded.lat,
    lng = excluded.lng,
    visitor = excluded.visitor,
    visited_on = excluded.visited_on,
    status = excluded.status,
    wish_note = excluded.wish_note,
    updated_at = excluded.updated_at
  where excluded.updated_at >= p.updated_at;
  get diagnostics touched = row_count;
  return touched;
end $$;

-- The two people's names and avatars (kept in the legacy marker_pack column).
create or replace function public.map_set_names(p_book uuid, p_token text, p_marker_pack text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.map__member(p_book, p_token);
  if p_marker_pack is null or length(p_marker_pack) > 600 then
    raise exception 'names are too long' using errcode = '22023';
  end if;
  update couple_books set marker_pack = p_marker_pack where id = p_book;
end $$;

create or replace function public.map_photo_add(
  p_book uuid, p_token text, p_id uuid, p_place_id uuid, p_path text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.map__member(p_book, p_token);
  if not exists (select 1 from places where id = p_place_id and book_id = p_book) then
    raise exception 'that place is not on this map' using errcode = '23503';
  end if;
  if p_path is distinct from (p_book::text || '/' || p_id::text || '.jpg') then
    raise exception 'unexpected photo path' using errcode = '22023';
  end if;
  insert into place_photos (id, book_id, place_id, path)
  values (p_id, p_book, p_place_id, p_path)
  on conflict (id) do nothing;
end $$;

create or replace function public.map_photo_remove(p_book uuid, p_token text, p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.map__member(p_book, p_token);
  -- Marked here; the page then deletes the file itself through Storage,
  -- which the rule further down allows only for photos marked this way.
  update place_photos set removed = true where id = p_id and book_id = p_book;
end $$;

-- Used by the storage rules below.
create or replace function public.map__photo_removed(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from place_photos where path = p_path and removed)
$$;

-- Uploads are only accepted into a real map's folder.
create or replace function public.map__book_exists(p_folder text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from couple_books where id::text = p_folder)
$$;

revoke all on function public.map__member(uuid, text) from public, anon, authenticated;
grant execute on function
  public.map_api_version(),
  public.map_open(text, text),
  public.map_claim(text, text, text, uuid),
  public.map_ensure(uuid, text, text, timestamptz, uuid, text, text, timestamptz),
  public.map_pull(uuid, text),
  public.map_push(uuid, text, jsonb),
  public.map_set_names(uuid, text, text),
  public.map_photo_add(uuid, text, uuid, uuid, text),
  public.map_photo_remove(uuid, text, uuid),
  public.map__book_exists(text),
  public.map__photo_removed(text),
  public.map__member_json(public.members, text)
to anon, authenticated;

-- Photos: a bucket whose files can be opened by their exact (unguessable)
-- address, cannot be listed, and only accepts small JPEGs into a map's folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('map-photos', 'map-photos', true, 1048576, array['image/jpeg'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "map photos: upload into a map folder" on storage.objects;
create policy "map photos: upload into a map folder"
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'map-photos'
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    and public.map__book_exists(split_part(name, '/', 1))
  );

-- A removed photo's file may be deleted (Storage needs to see a file to
-- delete it, hence the matching "select" rule). Nothing else can be listed.
drop policy if exists "map photos: see removed photos" on storage.objects;
create policy "map photos: see removed photos"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'map-photos' and public.map__photo_removed(name));

drop policy if exists "map photos: delete removed photos" on storage.objects;
create policy "map photos: delete removed photos"
  on storage.objects for delete to anon, authenticated
  using (bucket_id = 'map-photos' and public.map__photo_removed(name));

commit;

select 'step 1 done — the private door is open; the old one still works' as result;
