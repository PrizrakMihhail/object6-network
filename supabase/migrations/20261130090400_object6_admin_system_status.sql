begin;

alter table public.object6_structures
  add column if not exists manual_override boolean not null default false;

revoke update on public.object6_structures from public, anon, authenticated;
revoke update (status, condition, description, manual_override)
  on public.object6_structures from public, anon, authenticated;

insert into public.object6_structures (slug, name, kind, status, condition, description)
values
  ('plaza-bar', 'Бар', 'structure', 'Почти не пострадал', 'ok', ''),
  ('plaza-casino', 'Казино', 'structure', 'Интерьер повреждён', 'warn', 'Стены целы. Интерьер пострадал от взрыва и пожара.'),
  ('plaza-baron', 'Покои Барона', 'structure', 'Интерьер повреждён критически', 'critical', 'Стены целы. Интерьер критически пострадал от взрыва и пожара.'),
  ('plaza-fourth', 'База Четвёртой Передачи', 'structure', 'Интерьер повреждён', 'warn', 'Стены целы. Интерьер пострадал от взрыва, пожар не начался.')
on conflict (slug) do nothing;

create function public.object6_admin_system_statuses(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform object6_private.require_character_admin(p_token);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', s.slug, 'name', s.name, 'kind', s.kind, 'status', s.status,
      'condition', s.condition, 'description', s.description,
      'manual_override', s.manual_override
    ) order by s.name, s.slug), '[]'::jsonb)
    from public.object6_structures s where s.kind in ('system', 'structure')
  );
end;
$$;

create function public.object6_admin_update_system_status(
  p_token text, p_slug text, p_status text, p_condition text, p_description text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  new_status text := nullif(btrim(p_status), '');
  new_description text := coalesce(btrim(p_description), '');
  automatic boolean := p_slug = 'electric-power' and p_condition = 'auto';
begin
  perform object6_private.require_character_admin(p_token);
  if p_slug is null or p_condition is null
    or (not automatic and (p_condition not in ('ok', 'warn', 'critical') or new_status is null))
    or length(new_status) > 120 or length(new_description) > 1000 then
    raise sqlstate 'PT400' using message = 'admin_invalid_system_status';
  end if;

  update public.object6_structures
  set status = case when automatic then status else new_status end,
    condition = case when automatic then condition else p_condition end,
    description = case when automatic then description else new_description end,
    manual_override = p_slug = 'electric-power' and not automatic,
    updated_at = now()
  where slug = p_slug and kind in ('system', 'structure');

  if not found then
    raise sqlstate 'PT404' using message = 'admin_system_not_found';
  end if;
end;
$$;

revoke execute on function public.object6_admin_system_statuses(text),
  public.object6_admin_update_system_status(text, text, text, text, text) from public;
grant execute on function public.object6_admin_system_statuses(text),
  public.object6_admin_update_system_status(text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
