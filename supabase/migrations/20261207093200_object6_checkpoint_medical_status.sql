begin;

create function object6_private.checkpoint_status(
  p_player_id uuid, p_event_id uuid, p_deadline_at timestamptz
)
returns text
language sql stable set search_path = ''
as $$
  select case
    when p_deadline_at is not null then 'outside'
    when exists (
      select 1
      from object6_private.object6_checkpoint_log l
      where l.event_id = p_event_id and l.player_id = p_player_id
        and l.action = 'in' and l.response ->> 'result' = 'entry_late'
        and l.occurred_at > coalesce((
          select max(m.admitted_at) from public.object6_medicine m where m.patient_uuid = p.character_uuid
        ), '-infinity'::timestamptz)
    ) then 'unexamined'
    when exists (
      select 1 from public.object6_medicine m where m.patient_uuid = p.character_uuid and m.status = 'active'
    ) then 'unwell'
    else 'safe'
  end
  from public.object6_players p where p."UUID" = p_player_id;
$$;

revoke execute on function object6_private.checkpoint_status(uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;

create or replace function object6_private.checkpoint_state_json(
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
    'status', object6_private.checkpoint_status(p_player_id, (p_state).event_id, (p_state).deadline_at)
  );
$$;

create or replace function object6_private.checkpoint_record_pass(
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
  v_status text;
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
  v_status := v_previous ->> 'status';
  v_time := greatest(clock_timestamp(), v_state.player_out, v_state.player_in);

  if p_direction = 'out' and v_status in ('unexamined', 'unwell') then
    v_result := 'exit_denied_' || v_status;
    v_response := v_previous;
  elsif p_direction = 'out' and v_state.deadline_at is null then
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

  v_response := coalesce(v_response, object6_private.checkpoint_state_json(v_player_id, v_state));
  -- This return is not visible to checkpoint_status until it has been added to the journal.
  if v_result = 'entry_late' then
    v_response := v_response || jsonb_build_object('status', 'unexamined');
  end if;
  v_response := v_response || jsonb_build_object('result', v_result, 'server_time', v_time);
  insert into object6_private.object6_checkpoint_log
    (event_id, player_id, occurred_at, action, actor_uuid, reader_id, card_uid, scan_id, previous_state, response)
  values (v_event.id, v_player_id, v_time, p_direction, p_actor, p_reader_id, p_card_uid, p_scan_id,
    v_previous, v_response);
  return v_response;
end;
$$;

notify pgrst, 'reload schema';
commit;
