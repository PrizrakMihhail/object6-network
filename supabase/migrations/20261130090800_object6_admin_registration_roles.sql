begin;

create function public.object6_admin_register(
  p_token text, p_username text, p_name text, p_id_number text, p_password text, p_roles text[]
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  character_uuid uuid;
begin
  perform object6_private.require_character_admin(p_token);
  if coalesce(cardinality(p_roles), 0) = 0 then
    raise sqlstate 'PT400' using message = 'admin_invalid_roles';
  end if;

  perform public.object6_admin_register(p_token, p_username, p_name, p_id_number, p_password);

  select u."UUID" into strict character_uuid
  from public.object6_users u
  where lower(btrim(u.id_number)) = lower(btrim(p_id_number));

  -- Reuse the editor's role validation. A rejected list rolls back registration.
  perform public.object6_admin_update_identity(
    p_token, character_uuid, p_username, p_id_number, array_to_string(p_roles, ', ')
  );
end;
$$;

revoke execute on function public.object6_admin_register(text, text, text, text, text, text[])
  from public, anon, authenticated;
grant execute on function public.object6_admin_register(text, text, text, text, text, text[])
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
