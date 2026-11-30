begin;

-- Match object6_admin_update_identity, including the R&D and press roles.
-- Apply the replacement check to all new writes while preserving historical rows.
alter table public.object6_users
  drop constraint if exists object6_users_role_check,
  add constraint object6_users_role_check check (
    role is not null
    and regexp_split_to_array(
      regexp_replace(upper(role), '^[[:space:]]+|[[:space:]]+$', '', 'g'),
      '[[:space:]]*,[[:space:]]*'
    ) <@ array['ADMIN', 'MEDIC', 'CITIZEN', 'HACKER', 'SCIENTIST', 'ENGINEER',
               'LAB1', 'LAB2', 'PRESS', 'BAR', 'CHIEF']::text[]
  ) not valid;

commit;
