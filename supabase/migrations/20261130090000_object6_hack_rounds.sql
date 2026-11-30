begin;

create function object6_private.character_hack_rules(p_difficulty bigint)
returns table (word_length integer, lives integer, candidate_count integer)
language sql immutable set search_path = ''
as $$
  select rules.word_length, rules.lives, rules.candidate_count
  from (values (1, 4, 3, 4), (2, 5, 3, 6), (3, 6, 4, 8), (4, 6, 3, 10), (5, 7, 4, 12))
    as rules(difficulty, word_length, lives, candidate_count)
  where p_difficulty between 1 and 6 and rules.difficulty = least(p_difficulty, 5)
$$;

create or replace function object6_private.character_hack_result(
  p_actor public.object6_users,
  p_target public.object6_users,
  p_difficulty bigint,
  p_challenge object6_private.character_hack_challenges
)
returns jsonb
language sql stable set search_path = ''
as $$
  select object6_private.character_hack_window(p_actor) || jsonb_build_object(
    'difficulty', case when p_difficulty > 6 then p_difficulty else least(greatest(p_difficulty, 0), 5) end,
    'status', case
      when p_difficulty > 6 then 'impossible'
      when p_difficulty <= 0 or p_challenge.solved then 'success'
      when p_challenge.id is null then 'exhausted'
      when jsonb_array_length(p_challenge.guesses) >= rules.lives then 'failed'
      else 'challenge'
    end,
    'dossier', case when p_difficulty <= 0 or p_challenge.solved then
      jsonb_build_object('name', p_target.name, 'faction', p_target.faction)
    end,
    'challenge_id', p_challenge.id,
    'candidates', p_challenge.candidates,
    'guesses', p_challenge.guesses,
    'word_length', case when p_challenge.id is not null then rules.word_length end,
    'lives', case when p_challenge.id is not null then rules.lives end,
    'lives_remaining', case when p_challenge.id is not null then
      greatest(0, rules.lives - jsonb_array_length(p_challenge.guesses) + p_challenge.solved::integer)
    end
  )
  from (select 1) as anchor
  left join lateral object6_private.character_hack_rules(p_difficulty) rules on true
$$;

create or replace function public.object6_hack_start(p_token text, p_target text)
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
  rules record;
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

    select * into strict rules from object6_private.character_hack_rules(effective_difficulty);

    -- Return an active or solved dump without spending another attempt.
    if (challenge.id is null or (not challenge.solved and jsonb_array_length(challenge.guesses) >= rules.lives))
        and actor.hack_attempts_used < actor.hack_attempts then
      select array(
        select word
          from unnest(array[
            'NODE', 'LINK', 'PORT', 'CORE', 'BEAM', 'DUST', 'GATE', 'PUMP', 'DATA', 'FLUX',
            'ARRAY', 'CABLE', 'CLOCK', 'DRIVE', 'FIELD', 'FLASH', 'FRAME', 'GAUGE', 'LASER', 'POWER',
            'PULSE', 'RELAY', 'SHIFT', 'VALVE',
            'BACKUP', 'BEACON', 'BUFFER', 'CIPHER', 'DECODE', 'FILTER', 'FUSION', 'JUMPER',
            'KERNEL', 'MATRIX', 'MODULE', 'OUTPUT', 'ROUTER', 'SIGNAL', 'SWITCH', 'SYSTEM',
            'ARCHIVE', 'ASSAULT', 'BARRIER', 'BATTERY', 'CHANNEL', 'COMPACT', 'CONSOLE', 'CONTROL',
            'CRYSTAL', 'DECRYPT', 'DEFENSE', 'DEPOSIT', 'DISPLAY', 'ELEMENT', 'EXTRACT', 'FACTORY',
            'GATEWAY', 'JOURNAL', 'MONITOR', 'NETWORK', 'OUTPOST', 'PACKAGE', 'PAYLOAD', 'REACTOR'
          ]) as pool(word)
          where char_length(word) = rules.word_length
          order by random()
          limit rules.candidate_count
      ) into words;

      update public.object6_users
        set hack_attempts_used = hack_attempts_used + 1,
            hack_first_attempt_at = coalesce(hack_first_attempt_at, statement_timestamp())
        where "UUID" = actor."UUID"
        returning * into actor;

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

create or replace function public.object6_hack_guess(p_token text, p_challenge uuid, p_guess text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor public.object6_users;
  target public.object6_users;
  challenge object6_private.character_hack_challenges;
  effective_difficulty bigint;
  likeness integer;
  life_limit integer;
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
  select rules.lives into strict life_limit
  from object6_private.character_hack_rules(effective_difficulty) rules;
  if challenge.solved or jsonb_array_length(challenge.guesses) >= life_limit
    or challenge.guesses @> jsonb_build_array(jsonb_build_object('word', p_guess)) then
    return object6_private.character_hack_result(actor, target, effective_difficulty, challenge);
  end if;

  select count(*) into likeness from generate_series(1, char_length(p_guess)) as letter(position)
    where substr(p_guess, letter.position, 1) = substr(challenge.solution, letter.position, 1);

  update object6_private.character_hack_challenges
    set guesses = guesses || jsonb_build_array(jsonb_build_object('word', p_guess, 'likeness', likeness)),
        solved = (p_guess = solution)
    where id = p_challenge
    returning * into challenge;

  return object6_private.character_hack_result(actor, target, effective_difficulty, challenge);
end;
$$;

revoke all on function object6_private.character_hack_rules(bigint) from public, anon, authenticated;

-- Legacy counters tracked guesses, and legacy dumps used seven-letter words at every difficulty.
delete from object6_private.character_hack_challenges where id is not null;
update public.object6_users
  set hack_attempts_used = 0, hack_first_attempt_at = null
  where hack_attempts_used <> 0 or hack_first_attempt_at is not null;

commit;
