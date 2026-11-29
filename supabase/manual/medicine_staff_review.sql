-- Review current assignments in the SQL editor.
select u.id_number, u.username, u.role, p.role as player_role
from public.object6_users u
left join public.object6_players p on p.character_uuid = u."UUID"
where exists (
  select 1
  from unnest(string_to_array(u.role, ',')) as assigned(role_name)
  where upper(btrim(assigned.role_name)) in ('ADMIN', 'MEDIC')
)
order by u.id_number;
