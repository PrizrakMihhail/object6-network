begin;

create function object6_private.require_character_admin(p_token text)
returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  actor uuid := object6_private.require_user(p_token);
begin
  if not coalesce(object6_private.can_administer(actor), false) then
    raise sqlstate 'PT403' using message = 'admin_access_denied';
  end if;
  return actor;
end;
$$;

create function object6_private.admin_character_record(p_character public.object6_users)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'uuid', p_character."UUID",
    'name', p_character.name,
    'username', p_character.username,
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

create function public.object6_admin_characters(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform object6_private.require_character_admin(p_token);
  return (
    select coalesce(
      jsonb_agg(object6_private.admin_character_record(c) order by lower(c.name), c."UUID"),
      '[]'::jsonb
    )
    from public.object6_users c
  );
end;
$$;

create function public.object6_admin_update_character(
  p_token text, p_uuid uuid, p_name text, p_faction text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  updated_character public.object6_users;
  character_name text := nullif(btrim(p_name), '');
  character_faction text := nullif(btrim(p_faction), '');
begin
  perform object6_private.require_character_admin(p_token);
  if character_name is null or char_length(character_name) > 100
    or char_length(character_faction) > 100 then
    raise sqlstate 'PT400' using message = 'admin_invalid_character';
  end if;

  update public.object6_users as c
  set name = character_name, faction = character_faction
  where c."UUID" = p_uuid
  returning c.* into updated_character;

  if not found then
    raise sqlstate 'PT404' using message = 'admin_character_missing';
  end if;
  return object6_private.admin_character_record(updated_character);
end;
$$;

create function public.object6_admin_update_character_status(
  p_token text, p_uuid uuid, p_status text, p_hack_difficulty integer,
  p_hacker_level integer, p_reset_attempts boolean
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  updated_character public.object6_users;
  actor uuid := object6_private.require_character_admin(p_token);
begin
  if p_status is null or p_status not in ('active', 'inactive')
    or p_hack_difficulty is null or p_hack_difficulty not between 0 and 6
    or p_hacker_level is null or p_hacker_level not between 0 and 2 then
    raise sqlstate 'PT400' using message = 'admin_invalid_status';
  end if;
  if p_uuid = actor and p_status = 'inactive' then
    raise sqlstate 'PT409' using message = 'admin_own_character';
  end if;

  update public.object6_users as c
  set status = p_status,
      hack_difficulty = p_hack_difficulty,
      hacker_level = p_hacker_level,
      hack_attempts_used = case when p_reset_attempts then 0 else c.hack_attempts_used end,
      hack_first_attempt_at = case when p_reset_attempts then null else c.hack_first_attempt_at end
  where c."UUID" = p_uuid
  returning c.* into updated_character;

  if not found then
    raise sqlstate 'PT404' using message = 'admin_character_missing';
  end if;

  if p_reset_attempts then
    delete from object6_private.character_hack_challenges where actor_uuid = p_uuid;
  end if;
  return object6_private.admin_character_record(updated_character);
end;
$$;

create function public.object6_admin_players(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform object6_private.require_character_admin(p_token);
  return (
    select coalesce(
      jsonb_agg(jsonb_build_object(
        'uuid', p."UUID",
        'requested_character_name', p.requested_char_name,
        'requested_faction', p.requested_faction,
        'character_uuid', p.character_uuid,
        'registration_status', p.reg_status
      ) order by lower(p.requested_char_name), p."UUID"),
      '[]'::jsonb
    )
    from public.object6_players p
  );
end;
$$;

create function public.object6_admin_assign_player(
  p_token text, p_character_uuid uuid, p_player_uuid uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_character_admin(p_token);
  character_status text;
  affected_player uuid;
  previous_character uuid;
begin
  select c.status into character_status
  from public.object6_users c where c."UUID" = p_character_uuid
  for update;

  if not found then
    raise sqlstate 'PT404' using message = 'admin_character_missing';
  end if;

  if p_player_uuid is null then
    if p_character_uuid = actor then
      raise sqlstate 'PT409' using message = 'admin_own_character';
    end if;
    update public.object6_players
    set character_uuid = null, reg_status = 'pending'
    where character_uuid = p_character_uuid
    returning "UUID" into affected_player;
    delete from object6_private.player_sessions
    where player_uuid = affected_player and character_uuid is not null;
    return;
  end if;

  if character_status <> 'active' then
    raise sqlstate 'PT409' using message = 'admin_character_inactive';
  end if;

  select character_uuid into previous_character
  from public.object6_players
  where "UUID" = p_player_uuid
  for update;
  if not found then
    raise sqlstate 'PT404' using message = 'admin_player_missing';
  end if;
  if previous_character = actor and p_character_uuid <> actor then
    raise sqlstate 'PT409' using message = 'admin_own_character';
  end if;

  update public.object6_players
  set character_uuid = p_character_uuid, reg_status = 'confirmed'
  where "UUID" = p_player_uuid;
  if p_character_uuid is distinct from previous_character then
    delete from object6_private.player_sessions
    where player_uuid = p_player_uuid and character_uuid is not null;
  end if;
exception
  when unique_violation then
    raise sqlstate 'PT409' using message = 'admin_character_assigned';
end;
$$;

revoke execute on function object6_private.require_character_admin(text),
  object6_private.admin_character_record(public.object6_users)
  from public, anon, authenticated;

revoke execute on function public.object6_admin_characters(text),
  public.object6_admin_update_character(text, uuid, text, text),
  public.object6_admin_update_character_status(text, uuid, text, integer, integer, boolean),
  public.object6_admin_players(text), public.object6_admin_assign_player(text, uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.object6_admin_characters(text),
  public.object6_admin_update_character(text, uuid, text, text),
  public.object6_admin_update_character_status(text, uuid, text, integer, integer, boolean),
  public.object6_admin_players(text), public.object6_admin_assign_player(text, uuid, uuid)
  to anon, authenticated;

commit;
