begin;

create table public.object6_players (
  "UUID" uuid primary key default gen_random_uuid(),
  email text,
  telegram text,
  role text not null default 'player' check (role in ('player', 'npc', 'gm')),
  requested_char_name text,
  requested_faction text,
  requested_character_uuid uuid references public.object6_users ("UUID") on delete set null,
  character_uuid uuid unique references public.object6_users ("UUID") on delete set null,
  reg_status text not null default 'pending',
  created_at timestamptz not null default now()
);

create unique index object6_players_email_unique
  on public.object6_players (lower(btrim(email))) where email is not null;

alter table public.object6_players enable row level security;
revoke all on public.object6_players from public, anon, authenticated;
grant select, insert, update, delete on public.object6_players to service_role;

alter table public.object6_users
  add column if not exists email text,
  add column if not exists telegram text,
  add column if not exists char_name text,
  add column if not exists faction text,
  add column if not exists reg_status text,
  add column if not exists name text,
  add column status text not null default 'active' check (status in ('active', 'inactive')),
  add column hack_difficulty integer not null default 3 check (hack_difficulty between 0 and 6),
  add column hacker_level integer not null default 0 check (hacker_level between 0 and 2),
  add column hack_attempts integer generated always as (case hacker_level when 0 then 1 else 3 end) stored,
  add column hack_attempts_used integer not null default 0 check (hack_attempts_used >= 0),
  add column hack_first_attempt_at timestamptz,
  add constraint object6_users_hack_window_check
    check ((hack_attempts_used = 0) = (hack_first_attempt_at is null));

insert into public.object6_players
  ("UUID", email, telegram, requested_char_name, requested_faction,
    requested_character_uuid, character_uuid, reg_status, created_at)
select u."UUID", u.email, u.telegram, u.char_name, u.faction,
  case when u.reg_status is not null and lower(btrim(u.reg_status)) not in ('approved', 'confirmed') then u."UUID" end,
  case when u.reg_status is null or lower(btrim(u.reg_status)) in ('approved', 'confirmed') then u."UUID" end,
  coalesce(u.reg_status, 'confirmed'), coalesce(u.created_at, now())
from public.object6_users u
where u.email is not null or u.telegram is not null or u.reg_status is not null
  or exists (select 1 from object6_private.credentials c where c.user_uuid = u."UUID");

update public.object6_users
set name = case
  when name ~ '[^[:space:]]' then btrim(name)
  when char_name ~ '[^[:space:]]' then btrim(char_name)
  when username ~ '[^[:space:]]' then btrim(username)
  else "UUID"::text
end;

alter table public.object6_users
  alter column name set not null,
  alter column name set default 'Без имени',
  add constraint object6_users_name_check check (name ~ '[^[:space:]]'),
  drop column if exists email,
  drop column if exists telegram,
  drop column if exists char_name,
  drop column if exists reg_status,
  drop column if exists hack_word_hash;

-- The credential key keeps its old value for imported accounts and points to the player.
do $$
declare existing_fk record;
begin
  for existing_fk in
    select c.conname, c.conrelid::regclass as relation
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid
    where c.contype = 'f' and c.conkey = array[a.attnum]
      and ((c.conrelid = 'object6_private.credentials'::regclass and a.attname = 'user_uuid')
        or (c.conrelid = 'public.object6_users'::regclass and a.attname = 'UUID'
          and c.confrelid = 'auth.users'::regclass))
  loop
    execute format('alter table %s drop constraint %I', existing_fk.relation, existing_fk.conname);
  end loop;
end;
$$;

alter table object6_private.credentials
  add constraint object6_credentials_player_fk
    foreign key (user_uuid) references public.object6_players ("UUID") on delete cascade;

create table object6_private.player_sessions (
  token_hash bytea primary key,
  player_uuid uuid not null references public.object6_players ("UUID") on delete cascade,
  character_uuid uuid references public.object6_users ("UUID") on delete cascade,
  expires_at timestamptz not null
);

create index object6_player_sessions_player_idx on object6_private.player_sessions (player_uuid);
create index object6_player_sessions_expires_idx on object6_private.player_sessions (expires_at);
revoke all on object6_private.player_sessions from public, anon, authenticated;

create table object6_private.player_login_limits (
  identity_hash bytea primary key,
  window_started_at timestamptz not null,
  attempts integer not null
);

create index object6_player_login_window_idx
  on object6_private.player_login_limits (window_started_at);
revoke all on object6_private.player_login_limits from public, anon, authenticated;

create function object6_private.require_player(p_token text)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare v_player uuid;
begin
  select s.player_uuid into v_player
  from object6_private.player_sessions s
  where s.token_hash = extensions.digest(p_token, 'sha256') and s.expires_at > now()
    and s.character_uuid is null;
  if v_player is null then
    raise sqlstate 'PT401' using message = 'session_expired';
  end if;
  return v_player;
end;
$$;

create or replace function object6_private.require_user(p_token text)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_character uuid;
  v_status text;
begin
  select u."UUID", u.status into v_character, v_status
  from object6_private.player_sessions s
  join public.object6_players p on p."UUID" = s.player_uuid and p.character_uuid = s.character_uuid
  join public.object6_users u on u."UUID" = s.character_uuid
  where s.token_hash = extensions.digest(p_token, 'sha256') and s.expires_at > now();
  if v_character is null then
    raise sqlstate 'PT401' using message = 'session_expired';
  end if;
  if v_status <> 'active' then
    raise sqlstate 'PT403' using message = 'character_inactive';
  end if;
  return v_character;
end;
$$;

create function object6_private.can_administer(p_character uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from public.object6_players p
    join public.object6_users u on u."UUID" = p.character_uuid
    cross join lateral unnest(string_to_array(u.role, ',')) as assigned(role_name)
    where p.character_uuid = p_character and p.role = 'gm' and u.status = 'active'
      and upper(btrim(assigned.role_name)) = 'ADMIN'
  );
$$;

create or replace function object6_private.has_medicine_staff_role(p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select object6_private.can_administer(p_user) or exists (
    select from public.object6_users u
    cross join lateral unnest(string_to_array(u.role, ',')) as assigned(role_name)
    where u."UUID" = p_user and u.status = 'active' and upper(btrim(assigned.role_name)) = 'MEDIC'
  );
$$;

create function object6_private.authenticate_player(p_player uuid, p_password text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hash text;
  v_dummy_salt constant text := '$2a$10$N9qo8uLOickgx2ZMRZoMye';
begin
  if p_password is null or octet_length(p_password) not between 1 and 72 then
    return false;
  end if;
  select c.password_hash into v_hash from object6_private.credentials c where c.user_uuid = p_player;
  return coalesce(extensions.crypt(p_password, coalesce(v_hash, v_dummy_salt)) = v_hash, false);
end;
$$;

create function object6_private.take_login_attempt(p_player uuid, p_identity text)
returns boolean
language sql security definer set search_path = ''
as $$
  insert into object6_private.player_login_limits as current_limit
    (identity_hash, window_started_at, attempts)
  values (extensions.digest(coalesce('player:' || p_player::text, 'identity:' || left(coalesce(p_identity, ''), 254)), 'sha256'),
    statement_timestamp(), 1)
  on conflict (identity_hash) do update set
    window_started_at = case
      when current_limit.window_started_at <= excluded.window_started_at - interval '1 minute'
      then excluded.window_started_at else current_limit.window_started_at end,
    attempts = case
      when current_limit.window_started_at <= excluded.window_started_at - interval '1 minute'
      then 1 else least(current_limit.attempts + 1, 6) end
  returning attempts <= 5;
$$;

create function object6_private.start_player_session(p_player uuid, p_character uuid default null)
returns text
language plpgsql security definer set search_path = ''
as $$
declare v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from object6_private.player_sessions where expires_at <= now();
  delete from object6_private.player_login_limits where window_started_at < now() - interval '1 day';
  insert into object6_private.player_sessions (token_hash, player_uuid, character_uuid, expires_at)
  values (extensions.digest(v_token, 'sha256'), p_player, p_character, now() + interval '24 hours');
  return v_token;
end;
$$;

create or replace function public.object6_profile(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_character uuid := object6_private.require_user(p_token);
  v_result jsonb;
begin
  select jsonb_build_object(
    'uuid', u."UUID", 'username', u.username, 'name', u.name, 'faction', u.faction,
    'roles', coalesce(array(select btrim(role_name) from unnest(string_to_array(u.role, ',')) as role_name), array[]::text[]),
    'id_number', u.id_number, 'hacker_level', u.hacker_level,
    'can_administer', object6_private.can_administer(u."UUID")
  ) into v_result
  from public.object6_users u where u."UUID" = v_character;
  return v_result;
end;
$$;

create or replace function public.object6_login(p_username text, p_password text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_identity text := lower(btrim(p_username));
  v_player uuid;
  v_character uuid;
  v_status text;
  v_token text;
begin
  begin
    select p."UUID", u."UUID", u.status into strict v_player, v_character, v_status
    from public.object6_users u join public.object6_players p on p.character_uuid = u."UUID"
    where lower(btrim(u.username)) = v_identity or lower(btrim(u.id_number)) = v_identity;
  exception
    when no_data_found or too_many_rows then v_player := null;
  end;
  if not object6_private.take_login_attempt(v_player, v_identity) then
    return jsonb_build_object('error', 'login_throttled');
  end if;
  if not object6_private.authenticate_player(v_player, p_password) then
    return jsonb_build_object('error', 'invalid_credentials');
  end if;
  if v_status <> 'active' then
    return jsonb_build_object('error', 'character_inactive');
  end if;
  v_token := object6_private.start_player_session(v_player, v_character);
  return jsonb_build_object('token', v_token, 'profile', public.object6_profile(v_token));
end;
$$;

create or replace function public.object6_logout(p_token text)
returns void
language sql security definer set search_path = ''
as $$
  delete from object6_private.player_sessions where token_hash = extensions.digest(p_token, 'sha256');
$$;

create function public.object6_character_register(
  p_username text, p_name text, p_id_number text, p_password text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_username text := nullif(btrim(p_username), '');
  v_name text := nullif(btrim(p_name), '');
  v_document text := nullif(btrim(p_id_number), '');
  v_character uuid;
  v_matches uuid[];
  v_player uuid;
begin
  if v_username is null or char_length(v_username) > 64
    or v_name is null or char_length(v_name) > 64 or v_name !~ '[^[:space:]]'
    or v_document is null or char_length(v_document) > 64
    or p_password is null or char_length(p_password) < 8 or octet_length(p_password) > 72 then
    raise sqlstate 'PT400' using message = 'invalid_registration';
  end if;

  lock table public.object6_users in share row exclusive mode;
  select array_agg(u."UUID") into v_matches
  from public.object6_users u where lower(btrim(u.id_number)) = lower(v_document);
  if cardinality(v_matches) > 1 then
    raise sqlstate 'PT409' using message = 'document_ambiguous';
  end if;
  v_character := v_matches[1];

  if exists (
    select from public.object6_players p
    where p.character_uuid = v_character or p.requested_character_uuid = v_character
  ) then
    raise sqlstate 'PT409' using message = 'document_registered';
  end if;
  if exists (
    select from public.object6_users u
    cross join lateral unnest(string_to_array(u.role, ',')) as assigned(role_name)
    where u."UUID" = v_character and upper(btrim(assigned.role_name)) in ('ADMIN', 'MEDIC')
  ) then
    raise sqlstate 'PT403' using message = 'activation_requires_admin';
  end if;
  if exists (
    select from public.object6_users u
    where u."UUID" is distinct from v_character and (
      lower(btrim(u.username)) in (lower(v_username), lower(v_document))
      or lower(btrim(u.id_number)) in (lower(v_username), lower(v_document))
    )
  ) then
    raise sqlstate 'PT409' using message = 'identity_taken';
  end if;

  if v_character is null then
    insert into public.object6_users ("UUID", username, name, id_number, role)
    values (gen_random_uuid(), v_username, v_name, v_document, 'CITIZEN')
    returning "UUID" into v_character;
  else
    update public.object6_users set username = v_username, name = v_name where "UUID" = v_character;
  end if;
  insert into public.object6_players (character_uuid, reg_status)
  values (v_character, 'confirmed') returning "UUID" into v_player;
  insert into object6_private.credentials (user_uuid, password_hash)
  values (v_player, extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
end;
$$;

create or replace function public.object6_register(
  p_username text, p_roles text[], p_hack_word text, p_id_number text, p_password text
)
returns void
language sql security definer set search_path = ''
as $$
  select public.object6_character_register(p_username, p_username, p_id_number, p_password);
$$;

create or replace function public.object6_player_register(
  p_email text, p_password text, p_telegram text, p_char_name text, p_faction text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_telegram text := nullif(btrim(p_telegram), '');
  v_char_name text := nullif(btrim(p_char_name), '');
  v_faction text := nullif(btrim(p_faction), '');
  v_player uuid;
  v_constraint text;
begin
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    or p_password is null or char_length(p_password) < 8 or octet_length(p_password) > 72
    or v_char_name is null or char_length(v_char_name) > 64 or v_char_name !~ '[^[:space:]]'
    or char_length(v_faction) > 64 or v_telegram !~ '^@?[A-Za-z0-9_]{5,32}$' then
    raise sqlstate 'PT400' using message = 'invalid_registration';
  end if;

  insert into public.object6_players (email, telegram, requested_char_name, requested_faction)
  values (v_email, case when v_telegram is not null then '@' || ltrim(v_telegram, '@') end, v_char_name, v_faction)
  returning "UUID" into v_player;
  insert into object6_private.credentials (user_uuid, password_hash)
  values (v_player, extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
exception when unique_violation then
  get stacked diagnostics v_constraint = constraint_name;
  if v_constraint = 'object6_players_email_unique' then
    raise sqlstate 'PT409' using message = 'email_taken';
  end if;
  raise;
end;
$$;

create or replace function public.object6_player_profile(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_player uuid := object6_private.require_player(p_token);
  v_profile jsonb;
begin
  select jsonb_build_object(
    'email', p.email, 'telegram', p.telegram, 'role', p.role, 'reg_status', p.reg_status,
    'requested_char_name', p.requested_char_name, 'requested_faction', p.requested_faction,
    'character_uuid', u."UUID", 'assigned_char_name', u.name, 'assigned_faction', u.faction,
    'char_name', coalesce(u.name, p.requested_char_name), 'faction', coalesce(u.faction, p.requested_faction)
  ) into v_profile
  from public.object6_players p left join public.object6_users u on u."UUID" = p.character_uuid
  where p."UUID" = v_player and p.email is not null;
  if v_profile is null then
    raise sqlstate 'PT401' using message = 'session_expired';
  end if;
  return v_profile;
end;
$$;

create or replace function public.object6_player_login(p_email text, p_password text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_player uuid;
  v_token text;
begin
  select p."UUID" into v_player from public.object6_players p
  where p.email is not null and lower(btrim(p.email)) = v_email;
  if not object6_private.take_login_attempt(v_player, v_email) then
    return jsonb_build_object('error', 'login_throttled');
  end if;
  if not object6_private.authenticate_player(v_player, p_password) then
    return jsonb_build_object('error', 'invalid_credentials');
  end if;
  v_token := object6_private.start_player_session(v_player);
  return jsonb_build_object('token', v_token, 'profile', public.object6_player_profile(v_token));
end;
$$;

revoke execute on function object6_private.require_player(text), object6_private.require_user(text),
  object6_private.can_administer(uuid), object6_private.has_medicine_staff_role(uuid),
  object6_private.authenticate_player(uuid, text), object6_private.take_login_attempt(uuid, text),
  object6_private.start_player_session(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function object6_private.object6_register(text, text[], text, text, text)
  from public, anon, authenticated;

revoke execute on function public.object6_profile(text), public.object6_login(text, text),
  public.object6_logout(text), public.object6_character_register(text, text, text, text),
  public.object6_register(text, text[], text, text, text), public.object6_player_register(text, text, text, text, text),
  public.object6_player_profile(text), public.object6_player_login(text, text)
  from public, anon, authenticated;
grant execute on function public.object6_profile(text), public.object6_login(text, text),
  public.object6_logout(text), public.object6_character_register(text, text, text, text),
  public.object6_register(text, text[], text, text, text), public.object6_player_register(text, text, text, text, text),
  public.object6_player_profile(text), public.object6_player_login(text, text)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
