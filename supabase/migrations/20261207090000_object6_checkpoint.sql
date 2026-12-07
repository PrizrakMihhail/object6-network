begin;

create table object6_private.object6_checkpoint_events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  time_zone text not null default 'Europe/Tallinn',
  active boolean not null default false
);

create unique index object6_checkpoint_one_active_event
  on object6_private.object6_checkpoint_events (active) where active;

insert into object6_private.object6_checkpoint_events (name, active)
values ('КПП Объекта №6', true);

create table object6_private.object6_checkpoint_players (
  event_id uuid not null references object6_private.object6_checkpoint_events (id),
  player_id uuid not null references public.object6_players ("UUID") on delete cascade,
  player_out timestamptz,
  player_in timestamptz,
  max_time integer not null default 15 check (max_time > 0),
  deadline_at timestamptz,
  primary key (event_id, player_id),
  check (
    (deadline_at is null and (
      (player_out is null and player_in is null)
      or (player_out is not null and player_in is not null and player_in >= player_out)
    ))
    or (deadline_at is not null and player_out is not null and deadline_at > player_out
      and (player_in is null or player_in <= player_out))
  )
);

create table object6_private.object6_checkpoint_cards (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references object6_private.object6_checkpoint_events (id),
  player_id uuid not null references public.object6_players ("UUID") on delete cascade,
  card_uid text not null check (card_uid ~ '^([0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$'),
  issued_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= issued_at)
);

create unique index object6_checkpoint_active_card_uid
  on object6_private.object6_checkpoint_cards (event_id, card_uid) where revoked_at is null;

-- Audit identifiers remain available even if the corresponding account or card is removed.
create table object6_private.object6_checkpoint_log (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references object6_private.object6_checkpoint_events (id),
  player_id uuid not null,
  occurred_at timestamptz not null,
  action text not null check (action in ('out', 'in', 'reset')),
  actor_uuid uuid,
  reader_id text,
  card_uid text,
  scan_id uuid unique,
  reason text,
  previous_state jsonb not null,
  response jsonb not null,
  check (
    (actor_uuid is not null and reader_id is null and card_uid is null)
    or (actor_uuid is null and reader_id is not null and card_uid is not null)
  ),
  check (
    (action = 'reset' and actor_uuid is not null and reason is not null and scan_id is null)
    or (action in ('out', 'in') and reason is null and scan_id is not null)
  )
);

alter table object6_private.object6_checkpoint_events enable row level security;
alter table object6_private.object6_checkpoint_players enable row level security;
alter table object6_private.object6_checkpoint_cards enable row level security;
alter table object6_private.object6_checkpoint_log enable row level security;

revoke all on object6_private.object6_checkpoint_events,
  object6_private.object6_checkpoint_players, object6_private.object6_checkpoint_cards,
  object6_private.object6_checkpoint_log from public, anon, authenticated, service_role;

create function object6_private.require_checkpoint_operator(p_token text)
returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  v_actor uuid := object6_private.require_user(p_token);
begin
  if not object6_private.can_administer(v_actor)
    and not object6_private.character_has_any_role(v_actor, array['CHECKPOINT']) then
    raise sqlstate 'PT403' using message = 'checkpoint_forbidden';
  end if;
  return v_actor;
end;
$$;

create function object6_private.checkpoint_active_event()
returns object6_private.object6_checkpoint_events
language plpgsql stable set search_path = ''
as $$
declare
  v_event object6_private.object6_checkpoint_events;
begin
  select * into v_event from object6_private.object6_checkpoint_events where active;
  if not found then
    raise sqlstate 'PT409' using message = 'checkpoint_event_unavailable';
  end if;
  return v_event;
end;
$$;

create function object6_private.checkpoint_state_json(
  p_player_id uuid, p_state object6_private.object6_checkpoint_players
)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'player_id', p_player_id,
    'player_out', (p_state).player_out,
    'player_in', (p_state).player_in,
    'max_time', coalesce((p_state).max_time, 15),
    'deadline_at', (p_state).deadline_at,
    'status', case when (p_state).deadline_at is null then 'safe' else 'outside' end
  );
$$;

create function object6_private.checkpoint_lock_player(p_event_id uuid, p_player_id uuid)
returns object6_private.object6_checkpoint_players
language plpgsql set search_path = ''
as $$
declare
  v_state object6_private.object6_checkpoint_players;
begin
  perform 1 from public.object6_players p where p."UUID" = p_player_id for share;
  if not found then
    raise sqlstate 'PT404' using message = 'checkpoint_player_not_found';
  end if;

  insert into object6_private.object6_checkpoint_players (event_id, player_id)
  values (p_event_id, p_player_id) on conflict (event_id, player_id) do nothing;

  select * into v_state from object6_private.object6_checkpoint_players
  where event_id = p_event_id and player_id = p_player_id
  for update;

  -- Keep an open departure actionable after a player or character reassignment.
  if v_state.deadline_at is null and not exists (
    select 1 from public.object6_players p where p."UUID" = p_player_id
      and lower(btrim(p.reg_status)) in ('approved', 'confirmed')
  ) then
    raise sqlstate 'PT404' using message = 'checkpoint_player_not_found';
  end if;
  return v_state;
end;
$$;

create function public.object6_checkpoint_roster(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_event object6_private.object6_checkpoint_events;
  v_players jsonb;
begin
  perform object6_private.require_checkpoint_operator(p_token);
  v_event := object6_private.checkpoint_active_event();

  select coalesce(jsonb_agg(
    object6_private.checkpoint_state_json(p."UUID", s)
      || jsonb_build_object('character_name', c.name, 'document_number', c.id_number)
    order by c.name nulls last, c.id_number nulls last, p."UUID"
  ), '[]'::jsonb) into v_players
  from public.object6_players p
  left join public.object6_users c on c."UUID" = p.character_uuid
  left join object6_private.object6_checkpoint_players s
    on s.event_id = v_event.id and s.player_id = p."UUID"
  where lower(btrim(p.reg_status)) in ('approved', 'confirmed') or s.deadline_at is not null;

  return jsonb_build_object('server_time', statement_timestamp(), 'time_zone', v_event.time_zone,
    'players', v_players);
end;
$$;

create function object6_private.checkpoint_record_pass(
  p_player_id uuid, p_direction text, p_scan_id uuid, p_actor uuid, p_card_uid text, p_reader_id text
)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_event object6_private.object6_checkpoint_events;
  v_state object6_private.object6_checkpoint_players;
  v_existing object6_private.object6_checkpoint_log;
  v_player_id uuid := p_player_id;
  v_previous jsonb;
  v_response jsonb;
  v_time timestamptz;
  v_result text;
begin
  if p_scan_id is null or p_direction is null or p_direction not in ('out', 'in') then
    raise sqlstate 'PT400' using message = 'checkpoint_invalid_pass';
  end if;

  -- A scan identifier can only be used once, including concurrent requests for different players.
  perform pg_advisory_xact_lock(hashtextextended('object6_checkpoint:' || p_scan_id::text, 0));
  select * into v_existing from object6_private.object6_checkpoint_log where scan_id = p_scan_id;
  if found then
    if v_existing.action <> p_direction or v_existing.actor_uuid is distinct from p_actor
      or v_existing.card_uid is distinct from p_card_uid or v_existing.reader_id is distinct from p_reader_id
      or (p_actor is not null and v_existing.player_id is distinct from p_player_id) then
      raise sqlstate 'PT409' using message = 'checkpoint_scan_conflict';
    end if;
    return v_existing.response;
  end if;

  select * into v_event from object6_private.object6_checkpoint_events where active for share;
  if not found then
    raise sqlstate 'PT409' using message = 'checkpoint_event_unavailable';
  end if;
  if p_card_uid is not null then
    select player_id into v_player_id from object6_private.object6_checkpoint_cards
    where event_id = v_event.id and card_uid = p_card_uid and revoked_at is null
    for share;
    if not found then
      raise sqlstate 'PT404' using message = 'checkpoint_card_unknown';
    end if;
  end if;

  v_state := object6_private.checkpoint_lock_player(v_event.id, v_player_id);
  v_previous := object6_private.checkpoint_state_json(v_player_id, v_state);
  v_time := greatest(clock_timestamp(), v_state.player_out, v_state.player_in);

  if p_direction = 'out' and v_state.deadline_at is null then
    update object6_private.object6_checkpoint_players
    set player_out = v_time, deadline_at = v_time + make_interval(mins => v_state.max_time)
    where event_id = v_event.id and player_id = v_player_id
    returning * into v_state;
    v_result := 'exit_allowed';
  elsif p_direction = 'in' and v_state.deadline_at is not null then
    v_result := case when v_time <= v_state.deadline_at then 'entry_allowed' else 'entry_late' end;
    update object6_private.object6_checkpoint_players
    set player_in = v_time, deadline_at = null
    where event_id = v_event.id and player_id = v_player_id
    returning * into v_state;
  else
    v_result := case when p_direction = 'out' then 'already_outside' else 'already_inside' end;
  end if;

  v_response := object6_private.checkpoint_state_json(v_player_id, v_state)
    || jsonb_build_object('result', v_result, 'server_time', v_time);
  insert into object6_private.object6_checkpoint_log
    (event_id, player_id, occurred_at, action, actor_uuid, reader_id, card_uid, scan_id, previous_state, response)
  values (v_event.id, v_player_id, v_time, p_direction, p_actor, p_reader_id, p_card_uid, p_scan_id,
    v_previous, v_response);
  return v_response;
end;
$$;

create function public.object6_checkpoint_pass(p_token text, p_player_id uuid, p_direction text, p_scan_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := object6_private.require_checkpoint_operator(p_token);
begin
  return object6_private.checkpoint_record_pass(p_player_id, p_direction, p_scan_id, v_actor, null, null);
end;
$$;

create function public.object6_checkpoint_pass_card(
  p_card_uid text, p_reader_id text, p_direction text, p_scan_id uuid
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_card_uid text := upper(btrim(p_card_uid));
  v_reader_id text := btrim(p_reader_id);
begin
  if v_card_uid is null or v_card_uid !~ '^([0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$'
    or v_reader_id is null or v_reader_id !~ '[^[:space:]]' or length(v_reader_id) > 80 then
    raise sqlstate 'PT400' using message = 'checkpoint_invalid_pass';
  end if;
  return object6_private.checkpoint_record_pass(null, p_direction, p_scan_id, null, v_card_uid, v_reader_id);
end;
$$;

create function public.object6_checkpoint_reset(
  p_token text, p_player_id uuid, p_reason text, p_confirm_safe boolean,
  p_expected_player_out timestamptz, p_expected_player_in timestamptz
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := object6_private.require_checkpoint_operator(p_token);
  v_event object6_private.object6_checkpoint_events;
  v_state object6_private.object6_checkpoint_players;
  v_reason text := btrim(p_reason);
  v_previous jsonb;
  v_response jsonb;
  v_time timestamptz;
begin
  if v_reason is null or v_reason !~ '[^[:space:]]' or length(v_reason) > 500 then
    raise sqlstate 'PT400' using message = 'checkpoint_invalid_reset';
  end if;
  select * into v_event from object6_private.object6_checkpoint_events where active for share;
  if not found then
    raise sqlstate 'PT409' using message = 'checkpoint_event_unavailable';
  end if;

  v_state := object6_private.checkpoint_lock_player(v_event.id, p_player_id);
  if v_state.player_out is distinct from p_expected_player_out
    or v_state.player_in is distinct from p_expected_player_in then
    raise sqlstate 'PT409' using message = 'checkpoint_state_changed';
  end if;
  if v_state.deadline_at is not null and p_confirm_safe is not true then
    raise sqlstate 'PT409' using message = 'checkpoint_reset_requires_safe';
  end if;

  v_previous := object6_private.checkpoint_state_json(p_player_id, v_state);
  v_time := clock_timestamp();
  update object6_private.object6_checkpoint_players
  set player_out = null, player_in = null, deadline_at = null
  where event_id = v_event.id and player_id = p_player_id
  returning * into v_state;

  v_response := object6_private.checkpoint_state_json(p_player_id, v_state)
    || jsonb_build_object('result', 'reset', 'server_time', v_time);
  insert into object6_private.object6_checkpoint_log
    (event_id, player_id, occurred_at, action, actor_uuid, reason, previous_state, response)
  values (v_event.id, p_player_id, v_time, 'reset', v_actor, v_reason, v_previous, v_response);
  return v_response;
end;
$$;

revoke execute on function object6_private.require_checkpoint_operator(text),
  object6_private.checkpoint_active_event(),
  object6_private.checkpoint_state_json(uuid, object6_private.object6_checkpoint_players),
  object6_private.checkpoint_lock_player(uuid, uuid),
  object6_private.checkpoint_record_pass(uuid, text, uuid, uuid, text, text)
  from public, anon, authenticated, service_role;

revoke execute on function public.object6_checkpoint_roster(text),
  public.object6_checkpoint_pass(text, uuid, text, uuid),
  public.object6_checkpoint_pass_card(text, text, text, uuid),
  public.object6_checkpoint_reset(text, uuid, text, boolean, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

grant execute on function public.object6_checkpoint_roster(text),
  public.object6_checkpoint_pass(text, uuid, text, uuid),
  public.object6_checkpoint_reset(text, uuid, text, boolean, timestamptz, timestamptz)
  to anon, authenticated;

grant execute on function public.object6_checkpoint_pass_card(text, text, text, uuid)
  to service_role;

notify pgrst, 'reload schema';
commit;
