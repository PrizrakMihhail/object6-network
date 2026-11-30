begin;

alter table public.object6_press
  add column photo_caption text check (char_length(photo_caption) <= 240),
  add column is_anonymous boolean not null default false,
  add constraint object6_press_anonymous_byline check (
    not is_anonymous or author_name = case when kind = 'announcement' then 'Аноним' else '' end
  );
grant select (photo_caption) on public.object6_press to anon, authenticated;

create function object6_private.clear_unused_press_caption()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.image_ref is null and new.image_mime is null then
    new.photo_caption := null;
  end if;
  return new;
end;
$$;
revoke execute on function object6_private.clear_unused_press_caption() from public, anon, authenticated;
create trigger object6_press_caption_requires_photo
before insert or update of image_ref, image_mime, photo_caption on public.object6_press
for each row execute function object6_private.clear_unused_press_caption();

create function public.object6_press_publish_with_caption(
  p_token text, p_kind text, p_title text, p_body text, p_image_ref text, p_reward text,
  p_mime text, p_data text, p_photo_caption text, p_anonymous boolean
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  publication_id uuid;
  anonymous boolean := coalesce(p_anonymous, false);
  caption_value text := nullif(btrim(p_photo_caption), '');
begin
  if char_length(caption_value) > 240 then
    raise sqlstate 'PT400' using message = 'press_invalid_caption';
  end if;
  if p_mime is not null or p_data is not null then
    publication_id := public.object6_press_publish_image(
      p_token, p_kind, p_title, p_body, p_image_ref, p_reward, p_mime, p_data
    );
  else
    publication_id := public.object6_press_publish(p_token, p_kind, p_title, p_body, p_image_ref, p_reward);
  end if;

  update public.object6_press post
  set photo_caption = caption_value,
    is_anonymous = anonymous,
    author_name = case
      when not anonymous then post.author_name
      when post.kind = 'announcement' then 'Аноним'
      else ''
    end
  where post.id = publication_id;
  return publication_id;
end;
$$;

create function public.object6_press_update_with_caption(
  p_token text, p_id uuid, p_kind text, p_revision integer, p_title text, p_body text,
  p_image_ref text, p_reward text, p_clear_image boolean, p_mime text, p_data text, p_photo_caption text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  updated jsonb;
  caption_value text := nullif(btrim(p_photo_caption), '');
  saved_caption text;
begin
  if char_length(caption_value) > 240 then
    raise sqlstate 'PT400' using message = 'press_invalid_caption';
  end if;
  updated := public.object6_press_update_post(
    p_token, p_id, p_kind, p_revision, p_title, p_body, p_image_ref, p_reward, p_clear_image, p_mime, p_data
  );
  update public.object6_press set photo_caption = caption_value where id = p_id
  returning photo_caption into saved_caption;
  return updated || jsonb_build_object('photo_caption', saved_caption);
end;
$$;

revoke execute on function public.object6_press_publish_with_caption(text, text, text, text, text, text, text, text, text, boolean),
  public.object6_press_update_with_caption(text, uuid, text, integer, text, text, text, text, boolean, text, text, text)
  from public, anon, authenticated;
grant execute on function public.object6_press_publish_with_caption(text, text, text, text, text, text, text, text, text, boolean),
  public.object6_press_update_with_caption(text, uuid, text, integer, text, text, text, text, boolean, text, text, text)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
