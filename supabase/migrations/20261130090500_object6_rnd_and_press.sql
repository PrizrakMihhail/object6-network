begin;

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
    select from unnest(role_values) as roles(value) where value not in ('ADMIN', 'MEDIC', 'CITIZEN', 'HACKER', 'SCIENTIST', 'ENGINEER', 'LAB1', 'LAB2', 'PRESS', 'BAR', 'CHIEF')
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

create function object6_private.character_has_any_role(p_character uuid, p_roles text[])
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.object6_users u
    cross join lateral unnest(string_to_array(u.role, ',')) as assigned(role_name)
    where u."UUID" = p_character and upper(btrim(assigned.role_name)) = any(p_roles)
  );
$$;
revoke execute on function object6_private.character_has_any_role(uuid, text[]) from public;

create function public.object6_rnd_update_system_status(
  p_token text, p_slug text, p_status text, p_condition text, p_description text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_user(p_token);
  new_status text := nullif(btrim(p_status), '');
  new_description text := coalesce(btrim(p_description), '');
  new_condition public.object6_structures.condition%type;
  automatic boolean := p_slug = 'electric-power' and p_condition = 'auto';
begin
  if not object6_private.character_has_any_role(actor, array['ENGINEER']) then
    raise sqlstate 'PT403' using message = 'rnd_forbidden';
  end if;
  if p_slug is null or p_condition is null
    or (not automatic and (p_condition not in ('ok', 'warn', 'critical') or new_status is null))
    or length(new_status) > 120 or length(new_description) > 1000 then
    raise sqlstate 'PT400' using message = 'admin_invalid_system_status';
  end if;

  if not automatic then new_condition := p_condition; end if;
  update public.object6_structures
  set status = case when automatic then status else new_status end,
    condition = case when automatic then condition else new_condition end,
    description = case when automatic then description else new_description end,
    manual_override = p_slug = 'electric-power' and not automatic,
    updated_at = now()
  where slug = p_slug and kind in ('system', 'structure');
  if not found then
    raise sqlstate 'PT404' using message = 'rnd_system_not_found';
  end if;
end;
$$;

revoke execute on function public.object6_admin_system_statuses(text),
  public.object6_admin_update_system_status(text, text, text, text, text),
  public.object6_rnd_update_system_status(text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.object6_rnd_update_system_status(text, text, text, text, text)
  to anon, authenticated;

create table public.object6_press (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('article', 'announcement')),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  body text not null check (char_length(btrim(body)) between 1 and 20000),
  image_ref text check (char_length(image_ref) <= 2048),
  author_uuid uuid references public.object6_users ("UUID") on delete set null,
  author_name text not null,
  reward text check (kind = 'announcement' and char_length(btrim(reward)) between 1 and 120 or reward is null),
  published_at timestamptz not null default now()
);
create index object6_press_feed_idx on public.object6_press (kind, published_at desc, id desc);
alter table public.object6_press enable row level security;
revoke all on public.object6_press from public, anon, authenticated;
grant select (id, kind, title, body, image_ref, author_name, reward, published_at)
  on public.object6_press to anon, authenticated;
create policy object6_press_public_read on public.object6_press for select to anon, authenticated using (true);

create function public.object6_press_publish(
  p_token text, p_kind text, p_title text, p_body text, p_image_ref text, p_reward text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_user(p_token);
  title_value text := nullif(btrim(p_title), '');
  body_value text := nullif(regexp_replace(p_body, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  image_value text := nullif(btrim(p_image_ref), '');
  reward_value text := nullif(btrim(p_reward), '');
  new_id uuid;
begin
  if p_kind is null or p_kind not in ('article', 'announcement')
    or title_value is null or length(title_value) > 160
    or body_value is null or length(body_value) > 20000
    or length(image_value) > 2048
    or (image_value is not null and image_value !~* '^(https://[^[:space:]/@?#]+([/?#][^[:space:]]*)?|[a-z0-9_-]{10,150})$')
    or length(reward_value) > 120 or (p_kind = 'article' and reward_value is not null) then
    raise sqlstate 'PT400' using message = 'press_invalid_post';
  end if;

  if not object6_private.character_has_any_role(actor,
    case when p_kind = 'article' then array['PRESS'] else array['PRESS', 'BAR', 'CHIEF'] end) then
    raise sqlstate 'PT403' using message = 'press_forbidden';
  end if;

  insert into public.object6_press (kind, title, body, image_ref, author_uuid, author_name, reward)
  select p_kind, title_value, body_value, image_value, u."UUID",
    coalesce(nullif(btrim(u.name), ''), u.username, 'Без подписи'), reward_value
  from public.object6_users u where u."UUID" = actor
  returning id into new_id;
  if not found then
    raise sqlstate 'PT403' using message = 'press_forbidden';
  end if;
  return new_id;
end;
$$;

revoke execute on function public.object6_press_publish(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.object6_press_publish(text, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;



