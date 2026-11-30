begin;

create or replace function public.object6_press_publish(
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
    coalesce(nullif(btrim(u.name), ''), 'Без подписи'), reward_value
  from public.object6_users u where u."UUID" = actor
  returning id into new_id;
  if not found then
    raise sqlstate 'PT403' using message = 'press_forbidden';
  end if;
  return new_id;
end;
$$;

update public.object6_press as post
set author_name = coalesce(nullif(btrim(u.name), ''), 'Без подписи')
from public.object6_users as u
where post.author_uuid = u."UUID"
  and post.author_name is distinct from coalesce(nullif(btrim(u.name), ''), 'Без подписи');

commit;
