begin;

create or replace function public.object6_inbox(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  recipient uuid := object6_private.require_user(p_token);
  messages jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'uuid', m."UUID", 'sender', coalesce(nullif(btrim(u.name), ''), u.username, m."from"::text, 'Гость'),
    'title', m.title, 'sent', m.sent, 'unread', m.unread = 'Yes'
  ) order by m.sent desc nulls last, m."UUID" desc), '[]'::jsonb)
  into messages
  from public.object6_messages m
  left join public.object6_users u on u."UUID" = m."from"
  where m."to" = recipient and not m.deleted_from_inbox;
  return messages;
end;
$$;

create or replace function public.object6_message_notifications(p_token text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  recipient uuid := object6_private.require_user(p_token);
  notifications jsonb;
begin
  if exists (
    select 1 from public.object6_users u
    where u."UUID" = recipient
      and u.hack_first_attempt_at <= statement_timestamp() - interval '1 hour'
  ) then
    perform object6_private.refresh_character_hacks(recipient);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'uuid', m."UUID", 'sender', coalesce(nullif(btrim(u.name), ''), u.username, m."from"::text, 'Гость'),
    'title', left(m.title, 120), 'preview', left(m.message, 180), 'sent', m.sent
  ) order by m.sent desc nulls last, m."UUID" desc), '[]'::jsonb)
  into notifications
  from public.object6_messages m
  left join public.object6_users u on u."UUID" = m."from"
  where m."to" = recipient and m.unread = 'Yes' and not m.deleted_from_inbox;
  return notifications;
end;
$$;

create or replace function public.object6_read_message(p_token text, p_uuid uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  recipient uuid := object6_private.require_user(p_token);
  message jsonb;
begin
  select jsonb_build_object(
    'uuid', m."UUID", 'sender', coalesce(nullif(btrim(u.name), ''), u.username, m."from"::text, 'Гость'),
    'sender_username', u.username, 'sender_is_guest', m."from" is null,
    'title', m.title, 'sent', m.sent, 'message', m.message
  ) into message
  from public.object6_messages m
  left join public.object6_users u on u."UUID" = m."from"
  where m."UUID" = p_uuid and m."to" = recipient and not m.deleted_from_inbox;

  if not found then
    raise sqlstate 'PT404' using message = 'message_not_found';
  end if;

  update public.object6_messages set unread = 'No'
  where "UUID" = p_uuid and "to" = recipient and unread = 'Yes' and not deleted_from_inbox;
  return message;
end;
$$;

create or replace function public.object6_sent_messages(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  sender uuid := object6_private.require_user(p_token);
  messages jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'uuid', m."UUID", 'recipient', coalesce(nullif(btrim(u.name), ''), u.username, m."to"::text),
    'title', m.title, 'message', m.message, 'sent', m.sent
  ) order by m.sent desc nulls last, m."UUID" desc), '[]'::jsonb)
  into messages
  from public.object6_messages m
  left join public.object6_users u on u."UUID" = m."to"
  where m."from" = sender and not m.deleted_from_sent;
  return messages;
end;
$$;

create or replace view object6_private.medicine_case_details as
  select m.uuid, m.patient_uuid, coalesce(nullif(btrim(patient.name), ''), patient.username)::text as patient_name,
    patient.id_number::text as patient_id, m.diagnosis_slug, d.name as diagnosis_name,
    m.severity, m.overdue_minutes, m.complications, m.notes, m.admitted_at,
    coalesce(nullif(btrim(staff.name), ''), staff.username)::text as admitted_by_name, m.status
  from public.object6_medicine m
  join public.object6_users patient on patient."UUID" = m.patient_uuid
  join public.object6_users staff on staff."UUID" = m.admitted_by
  join public.object6_diseases d on d.slug = m.diagnosis_slug;

notify pgrst, 'reload schema';
commit;
