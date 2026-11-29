begin;

create table object6_private.character_hack_challenges (
  id uuid primary key default gen_random_uuid(),
  actor_uuid uuid not null references public.object6_users ("UUID") on delete cascade,
  target_uuid uuid not null references public.object6_users ("UUID") on delete cascade,
  difficulty integer not null check (difficulty between 1 and 6),
  candidates text[] not null,
  solution text not null,
  guesses jsonb not null default '[]',
  solved boolean not null default false,
  unique (actor_uuid, target_uuid)
);

create index character_hack_challenges_target_idx
  on object6_private.character_hack_challenges (target_uuid);

revoke all on object6_private.character_hack_challenges from public, anon, authenticated;

create function object6_private.refresh_character_hacks(p_character uuid)
returns public.object6_users
language plpgsql set search_path = ''
as $$
declare
  actor public.object6_users;
begin
  select u.* into strict actor
    from public.object6_users u
    where u."UUID" = p_character
    for no key update;

  if actor.hack_first_attempt_at + interval '1 hour' <= statement_timestamp() then
    update public.object6_users
      set hack_attempts_used = 0, hack_first_attempt_at = null
      where "UUID" = p_character
      returning * into actor;
    delete from object6_private.character_hack_challenges where actor_uuid = p_character;
  end if;
  return actor;
end;
$$;

create function object6_private.character_hack_window(p_actor public.object6_users)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'hacker_level', p_actor.hacker_level,
    'attempts', p_actor.hack_attempts,
    'remaining', greatest(0, p_actor.hack_attempts - p_actor.hack_attempts_used),
    'resets_at', p_actor.hack_first_attempt_at + interval '1 hour'
  )
$$;

create function object6_private.character_hack_difficulty(p_actor public.object6_users, p_target public.object6_users)
returns bigint
language sql immutable set search_path = ''
as $$
  select p_target.hack_difficulty::bigint + 1 - p_actor.hacker_level
$$;

create function object6_private.character_hack_result(
  p_actor public.object6_users,
  p_target public.object6_users,
  p_difficulty bigint,
  p_challenge object6_private.character_hack_challenges
)
returns jsonb
language sql stable set search_path = ''
as $$
  select object6_private.character_hack_window(p_actor) || jsonb_build_object(
    'difficulty', greatest(p_difficulty, 0),
    'status', case
      when p_difficulty > 6 then 'impossible'
      when p_difficulty <= 0 or p_challenge.solved then 'success'
      when p_actor.hack_attempts_used >= p_actor.hack_attempts then 'exhausted'
      else 'challenge'
    end,
    'dossier', case when p_difficulty <= 0 or p_challenge.solved then
      jsonb_build_object('name', p_target.name, 'faction', p_target.faction)
    end,
    'challenge_id', p_challenge.id,
    'candidates', p_challenge.candidates,
    'guesses', p_challenge.guesses
  )
$$;

create function public.object6_hack_status(p_token text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor public.object6_users;
begin
  actor := object6_private.refresh_character_hacks(object6_private.require_user(p_token));
  return object6_private.character_hack_window(actor);
end;
$$;

create function public.object6_hack_start(p_token text, p_target text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor public.object6_users;
  target public.object6_users;
  challenge object6_private.character_hack_challenges;
  handle text := btrim(p_target);
  effective_difficulty bigint;
  matches uuid[];
  words text[];
begin
  actor := object6_private.refresh_character_hacks(object6_private.require_user(p_token));
  if handle is null or char_length(handle) not between 1 and 120 then
    raise exception 'hack_target_not_found';
  end if;

  select array_agg(candidate."UUID") into matches
    from (
      select u."UUID"
        from public.object6_users u
        where u.status = 'active' and (
          lower(btrim(u.username)) = lower(handle) or lower(btrim(u.id_number)) = lower(handle)
        )
        limit 2
    ) candidate;

  if matches is null then
    select array_agg(candidate."UUID") into matches
      from (
        select u."UUID"
          from public.object6_users u
          where u.status = 'active' and lower(btrim(u.name)) = lower(handle)
          limit 2
      ) candidate;
  end if;

  if matches is null then raise exception 'hack_target_not_found'; end if;
  if cardinality(matches) > 1 then raise exception 'hack_target_ambiguous'; end if;
  if matches[1] = actor."UUID" then raise exception 'hack_self_target'; end if;

  select u.* into target from public.object6_users u where u."UUID" = matches[1] and u.status = 'active';
  if not found then raise exception 'hack_target_not_found'; end if;
  effective_difficulty := object6_private.character_hack_difficulty(actor, target);

  if effective_difficulty between 1 and 6 then
    select c.* into challenge from object6_private.character_hack_challenges c
      where c.actor_uuid = actor."UUID" and c.target_uuid = target."UUID"
        and c.difficulty = effective_difficulty;

    if not found and actor.hack_attempts_used < actor.hack_attempts then
      select array(
        select word
          from unnest(array[
            'ARCHIVE', 'ASSAULT', 'BARRIER', 'BATTERY', 'CHANNEL', 'COMPACT', 'CONSOLE', 'CONTROL',
            'CRYSTAL', 'DECRYPT', 'DEFENSE', 'DEPOSIT', 'DISPLAY', 'ELEMENT', 'EXTRACT', 'FACTORY',
            'GATEWAY', 'HANGARS', 'JOURNAL', 'MONITOR', 'NETWORK', 'OUTPOST', 'PACKAGE',
            'PAYLOAD', 'REACTOR', 'RECEIVE', 'RECORDS', 'RELEASE', 'SCANNER', 'SENSORS', 'SERVICE',
            'STATION', 'STORAGE', 'SUPPORT', 'SURFACE', 'TRACKER', 'TRANSIT', 'UPGRADE'
          ]) as pool(word)
          order by random()
          limit 2 + 2 * effective_difficulty
      ) into words;

      insert into object6_private.character_hack_challenges (actor_uuid, target_uuid, difficulty, candidates, solution)
        values (actor."UUID", target."UUID", effective_difficulty, words, words[1 + floor(random() * cardinality(words))::integer])
        on conflict (actor_uuid, target_uuid) do update
          set id = gen_random_uuid(), difficulty = excluded.difficulty, candidates = excluded.candidates,
              solution = excluded.solution, guesses = '[]', solved = false
        returning * into challenge;
    end if;
  end if;

  return object6_private.character_hack_result(actor, target, effective_difficulty, challenge);
end;
$$;

create function public.object6_hack_guess(p_token text, p_challenge uuid, p_guess text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor public.object6_users;
  target public.object6_users;
  challenge object6_private.character_hack_challenges;
  effective_difficulty bigint;
  likeness integer;
begin
  actor := object6_private.refresh_character_hacks(object6_private.require_user(p_token));

  select c.* into challenge from object6_private.character_hack_challenges c
    where c.id = p_challenge and c.actor_uuid = actor."UUID";
  if not found then return object6_private.character_hack_window(actor) || '{"status":"stale"}'::jsonb; end if;

  select u.* into target from public.object6_users u where u."UUID" = challenge.target_uuid and u.status = 'active';
  if not found then return object6_private.character_hack_window(actor) || '{"status":"stale"}'::jsonb; end if;
  effective_difficulty := object6_private.character_hack_difficulty(actor, target);
  if effective_difficulty <> challenge.difficulty then
    return object6_private.character_hack_window(actor) || '{"status":"stale"}'::jsonb;
  end if;

  if p_guess is null or not (p_guess = any(challenge.candidates)) then raise exception 'hack_invalid_guess'; end if;
  if challenge.solved or actor.hack_attempts_used >= actor.hack_attempts
    or challenge.guesses @> jsonb_build_array(jsonb_build_object('word', p_guess)) then
    return object6_private.character_hack_result(actor, target, effective_difficulty, challenge);
  end if;

  select count(*) into likeness from generate_series(1, char_length(p_guess)) as letter(position)
    where substr(p_guess, letter.position, 1) = substr(challenge.solution, letter.position, 1);

  update public.object6_users
    set hack_attempts_used = hack_attempts_used + 1,
        hack_first_attempt_at = coalesce(hack_first_attempt_at, statement_timestamp())
    where "UUID" = actor."UUID"
    returning * into actor;

  update object6_private.character_hack_challenges
    set guesses = guesses || jsonb_build_array(jsonb_build_object('word', p_guess, 'likeness', likeness)),
        solved = (p_guess = solution)
    where id = p_challenge
    returning * into challenge;

  return object6_private.character_hack_result(actor, target, effective_difficulty, challenge);
end;
$$;

revoke all on function object6_private.refresh_character_hacks(uuid),
  object6_private.character_hack_window(public.object6_users),
  object6_private.character_hack_difficulty(public.object6_users, public.object6_users),
  object6_private.character_hack_result(public.object6_users, public.object6_users, bigint, object6_private.character_hack_challenges)
  from public, anon, authenticated;
revoke all on function public.object6_hack_status(text), public.object6_hack_start(text, text),
  public.object6_hack_guess(text, uuid, text) from public, anon, authenticated;
grant execute on function public.object6_hack_status(text), public.object6_hack_start(text, text),
  public.object6_hack_guess(text, uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
