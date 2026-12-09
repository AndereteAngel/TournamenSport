-- FEFUTIN: resultados, goleadores y permisos se apoyan en la misma validación oficial.
begin;
do $migration$
declare v_definition text; v_needle text; v_count integer;
begin
 select pg_get_functiondef('public.get_fefutin_turn_competition(uuid)'::regprocedure) into v_definition;
 v_definition:=replace(v_definition,E'\r\n',E'\n');
 v_needle:='''score1'', m.local_score,';
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró score1 en get_fefutin_turn_competition'; end if;
 v_definition:=replace(v_definition,v_needle,'''score1'', CASE WHEN public.fefutin_match_sheets_are_valid(m.id) THEN m.local_score ELSE NULL END,');
 v_needle:='''score2'', m.visitor_score,';
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró score2 en get_fefutin_turn_competition'; end if;
 v_definition:=replace(v_definition,v_needle,'''score2'', CASE WHEN public.fefutin_match_sheets_are_valid(m.id) THEN m.visitor_score ELSE NULL END,');
 v_needle:=$needle$'referee_closed',
                          m.status = 'finalizado'
                          OR m.referee_closed_at IS NOT NULL,$needle$;
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró referee_closed en get_fefutin_turn_competition'; end if;
 v_definition:=replace(v_definition,v_needle,'''referee_closed'', public.fefutin_match_sheets_are_valid(m.id),');
 v_needle:='''status'', m.status,';
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró status en get_fefutin_turn_competition'; end if;
 v_definition:=replace(v_definition,v_needle,'''status'', CASE WHEN public.fefutin_match_sheets_are_valid(m.id) THEN m.status WHEN m.status = ''finalizado'' THEN ''pendiente_revision'' ELSE m.status END,');
 execute v_definition;
end;
$migration$;
do $migration$
declare v_definition text; v_needle text; v_count integer;
begin
 select pg_get_functiondef('public.get_fefutin_turn_top_scorers(uuid)'::regprocedure) into v_definition;
 v_definition:=replace(v_definition,E'\r\n',E'\n');
 v_needle:='and p.player_id is not null';
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró player_id en goleadores por día'; end if;
 v_definition:=replace(v_definition,v_needle,v_needle||E'\n    and public.fefutin_match_sheets_are_valid(m.id)');
 execute v_definition;
 select pg_get_functiondef('public.get_fefutin_tournament_top_scorers(uuid)'::regprocedure) into v_definition;
 v_definition:=replace(v_definition,E'\r\n',E'\n');
 v_needle:='and m.status = ''finalizado''';
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró status en goleadores del torneo'; end if;
 v_definition:=replace(v_definition,v_needle,v_needle||E'\n    and public.fefutin_match_sheets_are_valid(m.id)');
 execute v_definition;
end;
$migration$;

drop policy if exists fefutin_match_sheets_normalized_insert on public.fefutin_match_sheets;
create policy fefutin_match_sheets_normalized_insert on public.fefutin_match_sheets
for insert to authenticated with check (
 normalized_match_id is not null and estado not in ('cerrada','cerrado')
 and exists (
  select 1 from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.id=normalized_match_id and m.status<>'finalizado' and m.referee_closed_at is null
   and tournament_id=tc.tournament_id and turn_id=tc.turn_id and tournament_category_id=tc.id
   and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid()
 )
);
drop policy if exists fefutin_match_sheets_normalized_update on public.fefutin_match_sheets;
create policy fefutin_match_sheets_normalized_update on public.fefutin_match_sheets
for update to authenticated using (
 normalized_match_id is not null and estado not in ('cerrada','cerrado')
 and exists (
  select 1 from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.id=normalized_match_id and m.status<>'finalizado' and m.referee_closed_at is null
   and tournament_id=tc.tournament_id and turn_id=tc.turn_id and tournament_category_id=tc.id
   and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid()
 )
) with check (
 normalized_match_id is not null and estado not in ('cerrada','cerrado')
 and exists (
  select 1 from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.id=normalized_match_id and m.status<>'finalizado' and m.referee_closed_at is null
   and tournament_id=tc.tournament_id and turn_id=tc.turn_id and tournament_category_id=tc.id
   and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid()
 )
);
drop policy if exists fefutin_match_sheet_players_normalized_insert on public.fefutin_match_sheet_players;
create policy fefutin_match_sheet_players_normalized_insert on public.fefutin_match_sheet_players
for insert to authenticated with check (
 exists (select 1 from public.fefutin_match_sheets s join public.fefutin_matches m on m.id=s.normalized_match_id
  where s.id=match_sheet_id and s.estado not in ('cerrada','cerrado') and m.status<>'finalizado'
   and m.referee_closed_at is null and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid())
);
drop policy if exists fefutin_match_sheet_players_normalized_update on public.fefutin_match_sheet_players;
create policy fefutin_match_sheet_players_normalized_update on public.fefutin_match_sheet_players
for update to authenticated using (
 exists (select 1 from public.fefutin_match_sheets s join public.fefutin_matches m on m.id=s.normalized_match_id
  where s.id=match_sheet_id and s.estado not in ('cerrada','cerrado') and m.status<>'finalizado'
   and m.referee_closed_at is null and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid())
) with check (
 exists (select 1 from public.fefutin_match_sheets s join public.fefutin_matches m on m.id=s.normalized_match_id
  where s.id=match_sheet_id and s.estado not in ('cerrada','cerrado') and m.status<>'finalizado'
   and m.referee_closed_at is null and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid())
);
drop policy if exists fefutin_match_sheet_players_normalized_delete on public.fefutin_match_sheet_players;
create policy fefutin_match_sheet_players_normalized_delete on public.fefutin_match_sheet_players
for delete to authenticated using (
 exists (select 1 from public.fefutin_match_sheets s join public.fefutin_matches m on m.id=s.normalized_match_id
  where s.id=match_sheet_id and s.estado not in ('cerrada','cerrado') and m.status<>'finalizado'
   and m.referee_closed_at is null and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid())
);

create or replace function public.can_read_fefutin_player_details(p_player_id uuid)
returns boolean language sql stable security definer set search_path=''
as $function$
select exists (
 select 1 from public.profiles actor
 where actor.id=auth.uid() and actor.approval_status='aprobado' and actor.deactivated_at is null
 and (
  actor.role in ('admin','directivo')
  or (actor.role='referente' and exists (
    select 1 from public.fefutin_club_roster_players rp
    join public.fefutin_club_rosters cr on cr.id=rp.roster_id
    where rp.registry_player_id=p_player_id and rp.approval_status='aprobado'
     and rp.removed_at is null and cr.club_id=actor.club_id
  ))
  or (actor.role='arbitro' and exists (
    select 1 from public.fefutin_matches m
    join public.fefutin_rounds r on r.id=m.round_id
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_categories cat on cat.id=tc.category_id
    join public.fefutin_branches b on b.id=cat.branch_id
    join public.fefutin_tournament_category_clubs tcc on tcc.tournament_category_id=tc.id and tcc.status='aprobado'
    join public.fefutin_club_rosters cr on cr.club_id=tcc.club_id
     and lower(trim(cr.category_label))=lower(trim(case when b.name='Baby fútbol'
      then 'Infantil · '||replace(cat.name,'Cat. ','') else b.name||' · '||cat.name end))
    join public.fefutin_club_roster_players rp on rp.roster_id=cr.id and rp.registry_player_id=p_player_id
     and rp.approval_status='aprobado' and rp.removed_at is null
    where m.referee_id=auth.uid()
  ))
 )
);
$function$;
revoke all on function public.can_read_fefutin_player_details(uuid) from public,anon;
grant execute on function public.can_read_fefutin_player_details(uuid) to authenticated;
drop policy if exists fefutin_players_select_match_sheet on public.fefutin_players;
create policy fefutin_players_select_match_sheet on public.fefutin_players
for select to authenticated using (public.can_read_fefutin_player_details(id));
notify pgrst,'reload schema';
commit;