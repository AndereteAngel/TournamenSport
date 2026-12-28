create or replace function public.get_fefutin_match_disciplinary_status(p_match_id uuid)
returns table(player_id uuid,club_id uuid,remaining_dates integer)
language plpgsql security definer set search_path=''
as $$
declare v_profile public.profiles%rowtype; v_operator_club_id uuid; v_match public.fefutin_matches%rowtype; v_profile_found boolean:=false;
begin
 select * into v_profile from public.profiles where id=auth.uid();
 v_profile_found:=found;
 if public.fefutin_is_operator_session() then
  select op.club_id into v_operator_club_id from public.fefutin_active_operator_session() op;
  v_profile.role:='referente'; v_profile.club_id:=v_operator_club_id; v_profile_found:=true;
 end if;
 if not v_profile_found or v_profile.approval_status<>'aprobado' or v_profile.deactivated_at is not null
  or v_profile.role not in('arbitro','admin','directivo','referente') then
  raise exception 'No tenés permisos para consultar las sanciones de este partido';
 end if;
 select * into v_match from public.fefutin_matches where id=p_match_id;
 if not found then raise exception 'Partido inexistente'; end if;
 if v_profile.role='arbitro' and v_match.referee_id is distinct from auth.uid() then raise exception 'Este partido no está designado a tu usuario'; end if;
 if v_profile.role='referente' and not(public.fefutin_user_can_manage_club(v_match.local_club_id) or public.fefutin_user_can_manage_club(v_match.visitor_club_id)) then
  raise exception 'No podés consultar partidos de otros clubes';
 end if;
 return query
 select s.player_id,s.club_id,sum(s.remaining_dates)::integer
 from public.fefutin_player_disciplinary_sanctions s
 join public.fefutin_rounds r on r.id=v_match.round_id
 join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
 join public.fefutin_categories cat on cat.id=tc.category_id
 where s.branch_id=cat.branch_id and s.status='activa' and s.remaining_dates>0
  and s.club_id in(v_match.local_club_id,v_match.visitor_club_id)
 group by s.player_id,s.club_id;
end;
$$;

create or replace function public.fefutin_apply_disciplinary_journey(p_journey_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_sanction record;
begin
 for v_sanction in
  select distinct on(s.player_id,s.club_id,s.branch_id) s.id
  from public.fefutin_player_disciplinary_sanctions s
  where s.status='activa' and s.remaining_dates>0
   and exists(
    select 1 from public.fefutin_matches m
    join public.fefutin_rounds r on r.id=m.round_id
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_categories cat on cat.id=tc.category_id
    where r.turn_journey_id=p_journey_id and m.status='finalizado'
     and cat.branch_id=s.branch_id and (m.local_club_id=s.club_id or m.visitor_club_id=s.club_id)
   )
  order by s.player_id,s.club_id,s.branch_id,s.created_at,s.id
 loop
  insert into public.fefutin_disciplinary_sanction_journeys(sanction_id,turn_journey_id)
  values(v_sanction.id,p_journey_id) on conflict do nothing;
  if found then
   update public.fefutin_player_disciplinary_sanctions
   set remaining_dates=greatest(0,remaining_dates-1),
    status=case when remaining_dates<=1 then 'cumplida' else 'activa' end,
    completed_at=case when remaining_dates<=1 then now() else null end where id=v_sanction.id;
   update public.fefutin_player_disciplinary_cases c
   set served_dates=(select total_dates-remaining_dates from public.fefutin_player_disciplinary_sanctions s where s.case_id=c.id),
    status=case when exists(select 1 from public.fefutin_player_disciplinary_sanctions s where s.case_id=c.id and s.status='cumplida') then 'cumplido' else 'sancionado' end
   where c.id=(select case_id from public.fefutin_player_disciplinary_sanctions where id=v_sanction.id);
  end if;
 end loop;
end;
$$;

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
 select rp.id,b.name,sum(s.remaining_dates)::integer
 from public.fefutin_club_roster_players rp
 join public.fefutin_club_rosters cr on cr.id=rp.roster_id
 join public.fefutin_player_disciplinary_sanctions s on s.player_id=rp.registry_player_id and s.club_id=cr.club_id
 join public.fefutin_branches b on b.id=s.branch_id
 where rp.removed_at is null and rp.registry_player_id is not null and s.status='activa' and s.remaining_dates>0
  and ((b.name='Baby fútbol' and cr.category_label ilike 'Infantil · %') or cr.category_label ilike b.name || ' · %')
 group by rp.id,b.name order by rp.id,b.name;
end;
$$;