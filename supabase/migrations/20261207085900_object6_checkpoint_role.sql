begin;

alter table public.object6_users
  drop constraint if exists object6_users_role_check,
  add constraint object6_users_role_check check (
    role is not null
    and regexp_split_to_array(
      regexp_replace(upper(role), '^[[:space:]]+|[[:space:]]+$', '', 'g'),
      '[[:space:]]*,[[:space:]]*'
    ) <@ array['ADMIN', 'MEDIC', 'CITIZEN', 'HACKER', 'SCIENTIST', 'ENGINEER',
               'LAB1', 'LAB2', 'PRESS', 'BAR', 'CHIEF', 'CHECKPOINT']::text[]
  ) not valid;

create or replace function public.object6_admin_update_identity(
  p_token text, p_uuid uuid, p_username text, p_id_number text, p_role text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_character_admin(p_token);
  updated public.object6_users;
  username_value text := nullif(btrim(p_username), '');
  document_value text := nullif(btrim(p_id_number), '');
  role_values text[];
begin
  if username_value is null or length(username_value) > 64
    or document_value is null or length(document_value) > 64
    or p_role is null or length(p_role) > 200 then
    raise sqlstate 'PT400' using message = 'admin_invalid_identity';
  end if;

  select array_agg(distinct upper(btrim(value)) order by upper(btrim(value))) into role_values
  from unnest(string_to_array(p_role, ',')) as roles(value)
  where btrim(value) <> '';
  if role_values is null or exists (
    select from unnest(role_values) as roles(value)
    where value not in ('ADMIN', 'MEDIC', 'CITIZEN', 'HACKER', 'SCIENTIST', 'ENGINEER',
                        'LAB1', 'LAB2', 'PRESS', 'BAR', 'CHIEF', 'CHECKPOINT')
  ) then
    raise sqlstate 'PT400' using message = 'admin_invalid_roles';
  end if;
  if p_uuid = actor and not ('ADMIN' = any(role_values)) then
    raise sqlstate 'PT409' using message = 'admin_own_character';
  end if;

  lock table public.object6_users in share row exclusive mode;
  if exists (
    select from public.object6_users u where u."UUID" <> p_uuid
      and (lower(btrim(u.username)) in (lower(username_value), lower(document_value))
        or lower(btrim(u.id_number)) in (lower(username_value), lower(document_value)))
  ) then
    raise sqlstate 'PT409' using message = 'identity_taken';
  end if;
  update public.object6_users u
  set username = username_value, id_number = document_value, role = array_to_string(role_values, ', ')
  where u."UUID" = p_uuid returning u.* into updated;
  if not found then
    raise sqlstate 'PT404' using message = 'admin_character_missing';
  end if;
  return object6_private.admin_character_record(updated);
end;
$$;

commit;
