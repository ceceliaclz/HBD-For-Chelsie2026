-- 我们的地图 — "一句想说的话": each of the two people can leave one line on a place.
--
-- Purely additive and safe to run at any time: two new, empty columns and
-- one new function. Nothing existing is changed; pages that do not know
-- about it keep working exactly as before. Running it twice is fine.

begin;

alter table public.places
  add column if not exists word_rabbit text,
  add column if not exists word_dog text;

-- A member writes (or clears) their own line. The other person's line and
-- everything else about the place are left untouched.
create or replace function public.map_set_word(p_book uuid, p_token text, p_place uuid, p_text text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m public.members;
  line text := nullif(left(btrim(coalesce(p_text, '')), 80), '');
begin
  m := public.map__member(p_book, p_token);
  if m.role = 'rabbit' then
    update places set word_rabbit = line where id = p_place and book_id = p_book;
  else
    update places set word_dog = line where id = p_place and book_id = p_book;
  end if;
end $$;

grant execute on function public.map_set_word(uuid, text, uuid, text) to anon, authenticated;

commit;

select 'place words added' as result;
