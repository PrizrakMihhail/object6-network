begin;

lock table public.object6_users in share row exclusive mode;

do $$
declare
  character public.object6_users;
begin
  select u.* into strict character
  from public.object6_users u
  where btrim(u.id_number) = '1984';

  if btrim(character.username) = 'Сорин Турхейм' and lower(btrim(character.name)) = 'baron' then
    if exists (
      select from public.object6_users u
      where u."UUID" <> character."UUID"
        and (lower(btrim(u.username)) = 'baron' or lower(btrim(u.id_number)) = 'baron')
    ) then
      raise exception 'Baron is already used as a login or document number by another character';
    end if;

    update public.object6_users
    set username = 'Baron', name = 'Сорин Турхейм'
    where "UUID" = character."UUID";
  elsif lower(btrim(character.username)) is distinct from 'baron'
    or btrim(character.name) is distinct from 'Сорин Турхейм' then
    raise exception 'Unexpected login and character name for document 1984';
  end if;

  -- Repair the incorrect byline without exposing anonymous publications.
  update public.object6_press p
  set author_name = 'Сорин Турхейм'
  where p.author_uuid = character."UUID"
    and not p.is_anonymous
    and lower(btrim(p.author_name)) = 'baron';
end;
$$;

commit;
