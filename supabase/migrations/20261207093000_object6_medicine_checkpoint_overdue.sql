begin;

create index object6_checkpoint_log_return_lookup
  on object6_private.object6_checkpoint_log (event_id, player_id, occurred_at)
  where action = 'in';

create function public.object6_medicine_checkpoint_overdue(p_token text, p_patient_id text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_user(p_token);
  requested_id text := lower(btrim(p_patient_id));
  patient uuid;
  returned_at timestamptz;
  due_at timestamptz;
begin
  if actor is null then
    raise sqlstate 'PT401' using message = 'session_expired';
  end if;
  if not object6_private.has_medicine_staff_role(actor) then
    raise sqlstate 'PT403' using message = 'medicine_access_denied';
  end if;
  if requested_id is null or char_length(requested_id) not between 1 and 64 then
    raise sqlstate 'PT400' using message = 'invalid_patient_id';
  end if;

  begin
    select u."UUID" into strict patient
    from public.object6_users u
    where lower(btrim(u.id_number::text)) = requested_id;
  exception
    when no_data_found then
      raise sqlstate 'PT404' using message = 'patient_not_found';
    when too_many_rows then
      raise sqlstate 'PT409' using message = 'patient_id_ambiguous';
  end;

  -- The return clears the live deadline, while the audit entry keeps the deadline applied to that exit.
  select s.player_in, (l.previous_state ->> 'deadline_at')::timestamptz
  into returned_at, due_at
  from public.object6_players p
  join object6_private.object6_checkpoint_players s on s.player_id = p."UUID"
  join object6_private.object6_checkpoint_events e on e.id = s.event_id and e.active
  join object6_private.object6_checkpoint_log l on l.event_id = s.event_id and l.player_id = s.player_id
    and l.action = 'in' and l.occurred_at = s.player_in
    and (l.previous_state ->> 'player_out')::timestamptz = s.player_out
  where p.character_uuid = patient and s.deadline_at is null
    and l.response ->> 'result' in ('entry_allowed', 'entry_late')
  order by l.id desc
  limit 1;

  return jsonb_build_object(
    'returned_at', returned_at,
    'overdue_minutes', case when due_at is not null then
      greatest(0, ceil(extract(epoch from returned_at - due_at) / 60))::integer
    end
  );
end;
$$;

revoke execute on function public.object6_medicine_checkpoint_overdue(text, text)
  from public, anon, authenticated;
grant execute on function public.object6_medicine_checkpoint_overdue(text, text)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
