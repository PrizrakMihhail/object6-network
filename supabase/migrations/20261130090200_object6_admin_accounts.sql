begin;

revoke execute on function public.object6_character_register(text, text, text, text),
  public.object6_register(text, text[], text, text, text) from public, anon, authenticated;

create or replace function object6_private.admin_character_record(p_character public.object6_users)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'uuid', p_character."UUID",
    'name', p_character.name,
    'username', p_character.username,
    'id_number', p_character.id_number,
    'faction', p_character.faction,
    'roles', p_character.role,
    'status', p_character.status,
    'hack_difficulty', p_character.hack_difficulty,
    'hacker_level', p_character.hacker_level,
    'hack_attempts', p_character.hack_attempts,
    'hack_attempts_used', p_character.hack_attempts_used,
    'hack_first_attempt_at', p_character.hack_first_attempt_at
  );
$$;

create function public.object6_admin_register(
  p_token text, p_username text, p_name text, p_id_number text, p_password text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_username text := nullif(btrim(p_username), '');
  v_name text := nullif(btrim(p_name), '');
  v_document text := nullif(btrim(p_id_number), '');
  v_character uuid;
  v_matches uuid[];
  v_player uuid;
begin
  perform object6_private.require_character_admin(p_token);
  if v_username is null or char_length(v_username) > 64
    or v_name is null or char_length(v_name) > 64 or v_name !~ '[^[:space:]]'
    or v_document is null or char_length(v_document) > 64
    or p_password is null or char_length(p_password) < 8 or octet_length(p_password) > 72 then
    raise sqlstate 'PT400' using message = 'invalid_registration';
  end if;

  lock table public.object6_users in share row exclusive mode;
  select array_agg(u."UUID") into v_matches
  from public.object6_users u where lower(btrim(u.id_number)) = lower(v_document);
  if cardinality(v_matches) > 1 then
    raise sqlstate 'PT409' using message = 'document_ambiguous';
  end if;
  v_character := v_matches[1];

  if exists (
    select from public.object6_players p
    where p.character_uuid = v_character or p.requested_character_uuid = v_character
  ) then
    raise sqlstate 'PT409' using message = 'document_registered';
  end if;
  if exists (
    select from public.object6_users u
    where u."UUID" is distinct from v_character and (
      lower(btrim(u.username)) in (lower(v_username), lower(v_document))
      or lower(btrim(u.id_number)) in (lower(v_username), lower(v_document))
    )
  ) then
    raise sqlstate 'PT409' using message = 'identity_taken';
  end if;

  if v_character is null then
    insert into public.object6_users ("UUID", username, name, id_number, role)
    values (gen_random_uuid(), v_username, v_name, v_document, 'CITIZEN')
    returning "UUID" into v_character;
  else
    update public.object6_users set username = v_username, name = v_name where "UUID" = v_character;
  end if;
  insert into public.object6_players (character_uuid, reg_status)
  values (v_character, 'confirmed') returning "UUID" into v_player;
  insert into object6_private.credentials (user_uuid, password_hash)
  values (v_player, extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
end;
$$;

create function public.object6_admin_update_identity(
  p_token text, p_uuid uuid, p_username text, p_id_number text, p_role text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_character_admin(p_token);
  updated public.object6_users;
  username_value text := nullif(btrim(p_username), '');
  document_value text := nullif(btrim(p_id_number), '');
  role_values text[];
begin
  if username_value is null or length(username_value) > 64
    or document_value is null or length(document_value) > 64
    or p_role is null or length(p_role) > 200 then
    raise sqlstate 'PT400' using message = 'admin_invalid_identity';
  end if;

  select array_agg(distinct upper(btrim(value)) order by upper(btrim(value))) into role_values
  from unnest(string_to_array(p_role, ',')) as roles(value)
  where btrim(value) <> '';
  if role_values is null or exists (
    select from unnest(role_values) as roles(value) where value !~ '^[A-Z][A-Z0-9_-]*$'
  ) then
    raise sqlstate 'PT400' using message = 'admin_invalid_identity';
  end if;
  if p_uuid = actor and not ('ADMIN' = any(role_values)) then
    raise sqlstate 'PT409' using message = 'admin_own_character';
  end if;

  lock table public.object6_users in share row exclusive mode;
  if exists (
    select from public.object6_users u where u."UUID" <> p_uuid
      and (lower(btrim(u.username)) in (lower(username_value), lower(document_value))
        or lower(btrim(u.id_number)) in (lower(username_value), lower(document_value)))
  ) then
    raise sqlstate 'PT409' using message = 'identity_taken';
  end if;
  update public.object6_users u
  set username = username_value, id_number = document_value, role = array_to_string(role_values, ', ')
  where u."UUID" = p_uuid returning u.* into updated;
  if not found then
    raise sqlstate 'PT404' using message = 'admin_character_missing';
  end if;
  return object6_private.admin_character_record(updated);
end;
$$;

create function public.object6_admin_reset_password(p_token text, p_uuid uuid, p_password text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_character_admin(p_token);
  player uuid;
begin
  if p_password is null or char_length(p_password) < 8 or octet_length(p_password) > 72 then
    raise sqlstate 'PT400' using message = 'admin_invalid_password';
  end if;

  select p."UUID" into player
  from public.object6_players p where p.character_uuid = p_uuid for update;
  if not found then
    raise sqlstate 'PT404' using message = 'admin_no_linked_player';
  end if;

  insert into object6_private.credentials (user_uuid, password_hash)
  values (player, extensions.crypt(p_password, extensions.gen_salt('bf', 10)))
  on conflict (user_uuid) do update set password_hash = excluded.password_hash;

  delete from object6_private.player_sessions s where s.player_uuid = player;
  return actor = p_uuid;
end;
$$;

revoke execute on function public.object6_admin_register(text, text, text, text, text),
  public.object6_admin_update_identity(text, uuid, text, text, text),
  public.object6_admin_reset_password(text, uuid, text) from public;
grant execute on function public.object6_admin_register(text, text, text, text, text),
  public.object6_admin_update_identity(text, uuid, text, text, text),
  public.object6_admin_reset_password(text, uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
