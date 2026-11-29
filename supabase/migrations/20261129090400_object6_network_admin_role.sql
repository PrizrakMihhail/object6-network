begin;

create or replace function object6_private.can_administer(p_character uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select from public.object6_users u
    cross join lateral unnest(string_to_array(u.role, ',')) as assigned(role_name)
    where u."UUID" = p_character
      and u.status = 'active'
      and assigned.role_name ~* '^[[:space:]]*ADMIN[[:space:]]*$'
  );
$$;

commit;
