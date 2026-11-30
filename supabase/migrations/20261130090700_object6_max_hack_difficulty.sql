begin;

alter table public.object6_users
  drop constraint if exists object6_users_hack_difficulty_check,
  add constraint object6_users_hack_difficulty_check check (hack_difficulty between 0 and 10);

create or replace function object6_private.character_hack_difficulty(
  p_actor public.object6_users, p_target public.object6_users
)
returns bigint
language sql immutable set search_path = ''
as $$
  select case when p_target.hack_difficulty = 10 then 10
    else p_target.hack_difficulty::bigint + 1 - p_actor.hacker_level
  end
$$;

create or replace function public.object6_admin_update_character_status(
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
    or p_hack_difficulty is null or p_hack_difficulty not between 0 and 10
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

commit;
