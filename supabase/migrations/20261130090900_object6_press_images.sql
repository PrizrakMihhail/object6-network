begin;

alter table public.object6_press
  add column image_mime text,
  add column image_bytes bytea,
  add constraint object6_press_uploaded_image check (
    (image_mime is null and image_bytes is null)
    or (
      image_mime is not null and image_bytes is not null and image_ref is null
      and image_mime in ('image/jpeg', 'image/png', 'image/webp')
      and octet_length(image_bytes) between 1 and 2097152
    )
  );

grant select (image_mime) on public.object6_press to anon, authenticated;

create function public.object6_press_publish_image(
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

  if nullif(btrim(p_image_ref), '') is not null or p_mime is null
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

  update public.object6_press set image_mime = p_mime, image_bytes = bytes where id = publication_id;
  return publication_id;
end;
$$;

create function public.object6_press_read_image(p_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('mime', image_mime, 'data', replace(encode(image_bytes, 'base64'), chr(10), ''))
  from public.object6_press where id = p_id and image_bytes is not null;
$$;

revoke execute on function public.object6_press_publish_image(text, text, text, text, text, text, text, text),
  public.object6_press_read_image(uuid) from public, anon, authenticated;
grant execute on function public.object6_press_publish_image(text, text, text, text, text, text, text, text),
  public.object6_press_read_image(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
