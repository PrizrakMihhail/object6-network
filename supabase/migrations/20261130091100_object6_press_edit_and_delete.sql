begin;

create function object6_private.require_press_editor(p_token text, p_kind text)
returns void
language plpgsql stable set search_path = ''
as $$
declare
  actor uuid := object6_private.require_user(p_token);
begin
  if p_kind is null or p_kind not in ('article', 'announcement') then
    raise sqlstate 'PT400' using message = 'press_invalid_post';
  end if;
  if not object6_private.character_has_any_role(actor,
    case when p_kind = 'article' then array['PRESS'] else array['PRESS', 'BAR', 'CHIEF'] end) then
    raise sqlstate 'PT403' using message = 'press_forbidden';
  end if;
end;
$$;
revoke execute on function object6_private.require_press_editor(text, text) from public, anon, authenticated;

create function public.object6_press_update_post(
  p_token text, p_id uuid, p_kind text, p_revision integer, p_title text, p_body text,
  p_image_ref text, p_reward text, p_clear_image boolean, p_mime text, p_data text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  title_value text := nullif(regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  body_value text := nullif(regexp_replace(p_body, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  ref_value text := nullif(btrim(p_image_ref), '');
  reward_value text := nullif(btrim(p_reward), '');
  has_upload boolean := p_mime is not null or p_data is not null;
  change_image boolean := coalesce(p_clear_image, false) or ref_value is not null or has_upload;
  new_bytes bytea;
  updated public.object6_press;
begin
  perform object6_private.require_press_editor(p_token, p_kind);
  if p_id is null or p_revision is null or p_revision < 1
    or title_value is null or length(title_value) > 160
    or body_value is null or length(body_value) > 20000
    or length(reward_value) > 120 or (p_kind = 'article' and reward_value is not null)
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
  set title = title_value, body = body_value, reward = reward_value,
    image_ref = case when change_image then ref_value else post.image_ref end,
    image_mime = case when change_image then p_mime else post.image_mime end,
    image_bytes = case when change_image then new_bytes else post.image_bytes end,
    revision = post.revision + 1
  where post.id = p_id and post.kind = p_kind and post.revision = p_revision
  returning post.* into updated;
  if not found then
    if exists (select from public.object6_press p where p.id = p_id and p.kind = p_kind) then
      raise sqlstate 'PT409' using message = 'press_edit_conflict';
    end if;
    raise sqlstate 'PT404' using message = 'press_post_missing';
  end if;

  return jsonb_build_object(
    'id', updated.id, 'kind', updated.kind, 'title', updated.title, 'body', updated.body,
    'image_ref', updated.image_ref, 'image_mime', updated.image_mime, 'author_name', updated.author_name,
    'reward', updated.reward, 'published_at', updated.published_at, 'revision', updated.revision
  );
end;
$$;

create or replace function public.object6_press_update_article(
  p_token text, p_id uuid, p_revision integer, p_title text, p_body text,
  p_image_ref text, p_clear_image boolean, p_mime text, p_data text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  return public.object6_press_update_post(
    p_token, p_id, 'article', p_revision, p_title, p_body, p_image_ref, null, p_clear_image, p_mime, p_data
  );
exception when sqlstate 'PT404' then
  raise sqlstate 'PT404' using message = 'press_article_missing';
end;
$$;

create function public.object6_press_delete_post(p_token text, p_id uuid, p_kind text, p_revision integer)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform object6_private.require_press_editor(p_token, p_kind);
  if p_id is null or p_revision is null or p_revision < 1 then
    raise sqlstate 'PT400' using message = 'press_invalid_post';
  end if;

  delete from public.object6_press post
  where post.id = p_id and post.kind = p_kind and post.revision = p_revision;
  if not found then
    if exists (select from public.object6_press post where post.id = p_id and post.kind = p_kind) then
      raise sqlstate 'PT409' using message = 'press_edit_conflict';
    end if;
    raise sqlstate 'PT404' using message = 'press_post_missing';
  end if;
end;
$$;

revoke execute on function public.object6_press_update_post(text, uuid, text, integer, text, text, text, text, boolean, text, text),
  public.object6_press_delete_post(text, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.object6_press_update_post(text, uuid, text, integer, text, text, text, text, boolean, text, text),
  public.object6_press_delete_post(text, uuid, text, integer) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
