begin;

alter table object6_private.character_hack_challenges
  add column hint_position integer,
  add column hint_excluded text[] not null default '{}';

create function object6_private.character_hack_hints(p_difficulty bigint)
returns table (reveal boolean, elimination integer)
language sql immutable set search_path = ''
as $$
  select p_difficulty in (1, 2),
    case p_difficulty when 1 then 1 when 3 then 2 when 4 then 1 else 0 end;
$$;

-- A retry replaces the dump ID and gets its own unused hints.
create function object6_private.reset_character_hack_hints()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.hint_position := null;
  new.hint_excluded := '{}';
  return new;
end;
$$;

create trigger reset_character_hack_hints
  before update of id on object6_private.character_hack_challenges
  for each row when (old.id is distinct from new.id)
  execute function object6_private.reset_character_hack_hints();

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
    'hints', case when p_challenge.id is not null then jsonb_build_object(
      'reveal_available', hints.reveal,
      'elimination_limit', hints.elimination,
      'excluded', p_challenge.hint_excluded,
      'revealed', case when p_challenge.hint_position is not null then jsonb_build_object(
        'position', p_challenge.hint_position,
        'letter', substr(p_challenge.solution, p_challenge.hint_position, 1)
      ) end
    ) end,
    'word_length', case when p_challenge.id is not null then rules.word_length end,
    'lives', case when p_challenge.id is not null then rules.lives end,
    'lives_remaining', case when p_challenge.id is not null then
      greatest(0, rules.lives - jsonb_array_length(p_challenge.guesses) + p_challenge.solved::integer)
    end
  )
  from (select 1) as anchor
  left join lateral object6_private.character_hack_rules(p_difficulty) rules on true
  cross join lateral object6_private.character_hack_hints(p_difficulty) hints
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

  if p_guess is null or not (p_guess = any(challenge.candidates))
    or p_guess = any(challenge.hint_excluded) then
    raise exception 'hack_invalid_guess';
  end if;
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

create function public.object6_hack_hint(p_token text, p_challenge uuid, p_kind text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor public.object6_users;
  target public.object6_users;
  challenge object6_private.character_hack_challenges;
  effective_difficulty bigint;
  rules record;
  hints record;
  excluded text[];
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

  select * into strict rules from object6_private.character_hack_rules(effective_difficulty);
  if challenge.solved or jsonb_array_length(challenge.guesses) >= rules.lives then
    return object6_private.character_hack_result(actor, target, effective_difficulty, challenge);
  end if;

  select * into strict hints from object6_private.character_hack_hints(effective_difficulty);
  if p_kind = 'reveal' and hints.reveal then
    if challenge.hint_position is null then
      update object6_private.character_hack_challenges
        set hint_position = 1 + floor(random() * rules.word_length)::integer
        where id = p_challenge returning * into challenge;
    end if;
  elsif p_kind = 'exclude' and hints.elimination > 0 then
    if cardinality(challenge.hint_excluded) = 0 then
      select array(
        select word from unnest(challenge.candidates) as pool(word)
        where word <> challenge.solution
          and not (challenge.guesses @> jsonb_build_array(jsonb_build_object('word', word)))
        order by random() limit hints.elimination
      ) into excluded;
      if cardinality(excluded) = 0 then raise exception 'hack_hint_no_candidates'; end if;
      update object6_private.character_hack_challenges
        set hint_excluded = excluded
        where id = p_challenge returning * into challenge;
    end if;
  else
    raise exception 'hack_hint_unavailable';
  end if;

  return object6_private.character_hack_result(actor, target, effective_difficulty, challenge);
end;
$$;

revoke all on function object6_private.character_hack_hints(bigint),
  object6_private.reset_character_hack_hints(), public.object6_hack_hint(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.object6_hack_hint(text, uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
