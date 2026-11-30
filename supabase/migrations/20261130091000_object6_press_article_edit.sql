begin;

alter table public.object6_press add column revision integer not null default 1;
grant select (revision) on public.object6_press to anon, authenticated;

create function object6_private.decode_press_image(p_mime text, p_data text)
returns bytea
language plpgsql immutable set search_path = ''
as $$
declare
  bytes bytea;
begin
  if p_mime is null
    or p_mime not in ('image/jpeg', 'image/png', 'image/webp')
    or p_data is null or length(p_data) not between 4 and 2796204 then
    raise sqlstate 'PT400' using message = 'press_invalid_image';
  end if;
  begin
    bytes := decode(p_data, 'base64');
  exception when invalid_parameter_value then
    raise sqlstate 'PT400' using message = 'press_invalid_image';
  end;

  if octet_length(bytes) > 2097152 or not (
    (p_mime = 'image/jpeg' and octet_length(bytes) >= 4
      and substring(bytes from 1 for 3) = decode('ffd8ff', 'hex'))
    or (p_mime = 'image/png' and octet_length(bytes) >= 24
      and substring(bytes from 1 for 8) = decode('89504e470d0a1a0a', 'hex'))
    or (p_mime = 'image/webp' and octet_length(bytes) >= 16
      and substring(bytes from 1 for 4) = decode('52494646', 'hex')
      and substring(bytes from 9 for 4) = decode('57454250', 'hex'))
  ) then
    raise sqlstate 'PT400' using message = 'press_invalid_image';
  end if;

  return bytes;
end;
$$;
revoke execute on function object6_private.decode_press_image(text, text) from public, anon, authenticated;

create or replace function public.object6_press_publish_image(
  p_token text, p_kind text, p_title text, p_body text, p_image_ref text, p_reward text,
  p_mime text, p_data text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  publication_id uuid;
  bytes bytea;
begin
  -- Reuse the same role and content checks. Any image error rolls back the insert.
  publication_id := public.object6_press_publish(p_token, p_kind, p_title, p_body, p_image_ref, p_reward);

  if nullif(btrim(p_image_ref), '') is not null then
    raise sqlstate 'PT400' using message = 'press_invalid_image';
  end if;
  bytes := object6_private.decode_press_image(p_mime, p_data);

  update public.object6_press set image_mime = p_mime, image_bytes = bytes where id = publication_id;
  return publication_id;
end;
$$;

create function public.object6_press_update_article(
  p_token text, p_id uuid, p_revision integer, p_title text, p_body text,
  p_image_ref text, p_clear_image boolean, p_mime text, p_data text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := object6_private.require_user(p_token);
  title_value text := nullif(regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  body_value text := nullif(regexp_replace(p_body, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  ref_value text := nullif(btrim(p_image_ref), '');
  has_upload boolean := p_mime is not null or p_data is not null;
  change_image boolean := coalesce(p_clear_image, false) or ref_value is not null or has_upload;
  new_bytes bytea;
  updated public.object6_press;
begin
  if not object6_private.character_has_any_role(actor, array['PRESS']) then
    raise sqlstate 'PT403' using message = 'press_forbidden';
  end if;
  if p_id is null or p_revision is null or p_revision < 1
    or title_value is null or length(title_value) > 160
    or body_value is null or length(body_value) > 20000
    or length(ref_value) > 2048
    or (ref_value is not null and ref_value !~* '^(https://[^[:space:]/@?#]+([/?#][^[:space:]]*)?|[a-z0-9_-]{10,150})$') then
    raise sqlstate 'PT400' using message = 'press_invalid_post';
  end if;
  if has_upload then
    if ref_value is not null then
      raise sqlstate 'PT400' using message = 'press_invalid_image';
    end if;
    new_bytes := object6_private.decode_press_image(p_mime, p_data);
  end if;

  update public.object6_press as post
  set title = title_value, body = body_value,
    image_ref = case when change_image then ref_value else post.image_ref end,
    image_mime = case when change_image then p_mime else post.image_mime end,
    image_bytes = case when change_image then new_bytes else post.image_bytes end,
    revision = post.revision + 1
  where post.id = p_id and post.kind = 'article' and post.revision = p_revision
  returning post.* into updated;
  if not found then
    if exists (select from public.object6_press p where p.id = p_id and p.kind = 'article') then
      raise sqlstate 'PT409' using message = 'press_edit_conflict';
    end if;
    raise sqlstate 'PT404' using message = 'press_article_missing';
  end if;

  return jsonb_build_object(
    'id', updated.id, 'kind', updated.kind, 'title', updated.title, 'body', updated.body,
    'image_ref', updated.image_ref, 'image_mime', updated.image_mime, 'author_name', updated.author_name,
    'reward', updated.reward, 'published_at', updated.published_at, 'revision', updated.revision
  );
end;
$$;

revoke execute on function public.object6_press_update_article(text, uuid, integer, text, text, text, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.object6_press_update_article(text, uuid, integer, text, text, text, boolean, text, text)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
