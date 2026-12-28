create or replace function public.get_fefutin_player_registry_disciplinary_status()
returns table(player_entry_id uuid,branch_name text,remaining_dates integer)
language plpgsql security definer set search_path=''
as $$
declare v_profile public.profiles%rowtype;
begin
 select * into v_profile from public.profiles where id=auth.uid();
 if not found or v_profile.role not in('admin','directivo') or v_profile.approval_status<>'aprobado'
  or v_profile.deactivated_at is not null or public.fefutin_is_operator_session() then
  raise exception 'Solo un directivo o administrador puede consultar sanciones disciplinarias';
 end if;
 return query
 select rp.id,b.name,s.remaining_dates
 from public.fefutin_club_roster_players rp
 join public.fefutin_club_rosters cr on cr.id=rp.roster_id
 join public.fefutin_player_disciplinary_sanctions s on s.player_id=rp.registry_player_id and s.club_id=cr.club_id
 join public.fefutin_branches b on b.id=s.branch_id
 where rp.removed_at is null and rp.registry_player_id is not null and s.status='activa' and s.remaining_dates>0
  and ((b.name='Baby fútbol' and cr.category_label ilike 'Infantil · %') or cr.category_label ilike b.name || ' · %')
 order by rp.id,b.name;
end;
$$;
revoke all on function public.get_fefutin_player_registry_disciplinary_status() from public,anon;
grant execute on function public.get_fefutin_player_registry_disciplinary_status() to authenticated;