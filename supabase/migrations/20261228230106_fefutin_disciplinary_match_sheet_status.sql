create or replace function public.get_fefutin_match_disciplinary_status(p_match_id uuid)
returns table(player_id uuid,club_id uuid,remaining_dates integer)
language plpgsql security definer set search_path=''
as $$
declare v_profile public.profiles%rowtype; v_match public.fefutin_matches%rowtype;
begin
 select * into v_profile from public.profiles where id=auth.uid();
 if not found or v_profile.approval_status<>'aprobado' or v_profile.deactivated_at is not null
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
 select s.player_id,s.club_id,s.remaining_dates
 from public.fefutin_player_disciplinary_sanctions s
 join public.fefutin_rounds r on r.id=v_match.round_id
 join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
 join public.fefutin_categories cat on cat.id=tc.category_id
 where s.branch_id=cat.branch_id and s.status='activa' and s.remaining_dates>0
  and s.club_id in(v_match.local_club_id,v_match.visitor_club_id);
end;
$$;
do $$
declare v_def text;
begin
 v_def:=pg_get_functiondef('public.fefutin_match_sheets_are_valid(uuid)'::regprocedure);
 v_def:=replace(v_def,
  'tc.id category_id,tc.tournament_id,tc.turn_id,cat.name category_name,b.name branch_name,',
  'tc.id category_id,tc.tournament_id,tc.turn_id,cat.branch_id,cat.name category_name,b.name branch_name,');
 execute v_def;
end;
$$;
revoke all on function public.get_fefutin_match_disciplinary_status(uuid) from public,anon;
grant execute on function public.get_fefutin_match_disciplinary_status(uuid) to authenticated;