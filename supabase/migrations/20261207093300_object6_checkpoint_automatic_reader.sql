begin;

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
  v_direction text := p_direction;
  v_cooldown_until timestamptz;
  v_status text;
  v_result text;
begin
  if p_scan_id is null or p_direction is null or p_direction not in ('out', 'in', 'auto')
    or (p_direction = 'auto' and p_actor is not null) then
    raise sqlstate 'PT400' using message = 'checkpoint_invalid_pass';
  end if;

  -- A scan identifier can only be used once, including concurrent requests for different players.
  perform pg_advisory_xact_lock(hashtextextended('object6_checkpoint:' || p_scan_id::text, 0));
  select * into v_existing from object6_private.object6_checkpoint_log where scan_id = p_scan_id;
  if found then
    if coalesce(v_existing.previous_state ->> 'requested_direction', v_existing.action) <> p_direction or v_existing.actor_uuid is distinct from p_actor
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

  if p_direction = 'auto' then
    v_direction := case when v_state.deadline_at is null then 'out' else 'in' end;
    v_cooldown_until := greatest(v_state.player_out, v_state.player_in) + interval '1 minute';
  end if;

  if v_direction = 'out' and v_status in ('unexamined', 'unwell') then
    v_result := 'exit_denied_' || v_status;
    v_response := v_previous;
  elsif v_time < v_cooldown_until then
    v_result := 'scan_cooldown';
    v_response := v_previous || jsonb_build_object(
      'retry_after_seconds', ceil(extract(epoch from v_cooldown_until - v_time))::integer
    );
  elsif v_direction = 'out' and v_state.deadline_at is null then
    update object6_private.object6_checkpoint_players
    set player_out = v_time, deadline_at = v_time + make_interval(mins => v_state.max_time)
    where event_id = v_event.id and player_id = v_player_id
    returning * into v_state;
    v_result := 'exit_allowed';
  elsif v_direction = 'in' and v_state.deadline_at is not null then
    v_result := case when v_time <= v_state.deadline_at then 'entry_allowed' else 'entry_late' end;
    update object6_private.object6_checkpoint_players
    set player_in = v_time, deadline_at = null
    where event_id = v_event.id and player_id = v_player_id
    returning * into v_state;
  else
    v_result := case when v_direction = 'out' then 'already_outside' else 'already_inside' end;
  end if;

  v_response := coalesce(v_response, object6_private.checkpoint_state_json(v_player_id, v_state));
  -- This return is not visible to checkpoint_status until it has been added to the journal.
  if v_result = 'entry_late' then
    v_response := v_response || jsonb_build_object('status', 'unexamined');
  end if;
  v_response := v_response || jsonb_build_object('result', v_result, 'server_time', v_time);
  if p_direction = 'auto' then
    v_previous := v_previous || jsonb_build_object('requested_direction', p_direction);
  end if;
  insert into object6_private.object6_checkpoint_log
    (event_id, player_id, occurred_at, action, actor_uuid, reader_id, card_uid, scan_id, previous_state, response)
  values (v_event.id, v_player_id, v_time, v_direction, p_actor, p_reader_id, p_card_uid, p_scan_id,
    v_previous, v_response);
  return v_response;
end;
$$;

notify pgrst, 'reload schema';
commit;
