-- FEFUTIN: validación atómica de la planilla normalizada y cierre exclusivo del árbitro.
begin;
create or replace function public.fefutin_match_sheets_are_valid(p_match_id uuid)
returns boolean language sql stable security definer set search_path=''
as $function$
with ctx as (
 select m.id,m.status,m.referee_id,m.referee_closed_by,m.referee_closed_at,
        tc.id category_id,tc.tournament_id,tc.turn_id,cat.name category_name,b.name branch_name,
        lc.id local_id,lc.name local_name,vc.id visitor_id,vc.name visitor_name
 from public.fefutin_matches m
 join public.fefutin_rounds r on r.id=m.round_id
 join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
 join public.fefutin_categories cat on cat.id=tc.category_id
 join public.fefutin_branches b on b.id=cat.branch_id
 join public.fefutin_clubs lc on lc.id=m.local_club_id
 join public.fefutin_clubs vc on vc.id=m.visitor_club_id
 where m.id=p_match_id
),
expected_sheets as (
 select c.*,s.id sheet_id,s.lado,c.local_id expected_club_id,c.local_name expected_club_name
 from ctx c join public.fefutin_match_sheets s
 on s.normalized_match_id=c.id and s.tournament_id=c.tournament_id and s.turn_id=c.turn_id
 and s.tournament_category_id=c.category_id and s.lado='local' and s.estado in ('cerrada','cerrado')
 and lower(trim(coalesce(s.club_local,'')))=lower(trim(c.local_name))
 and lower(trim(coalesce(s.club_visitante,'')))=lower(trim(c.visitor_name))
 union all
 select c.*,s.id,s.lado,c.visitor_id,c.visitor_name
 from ctx c join public.fefutin_match_sheets s
 on s.normalized_match_id=c.id and s.tournament_id=c.tournament_id and s.turn_id=c.turn_id
 and s.tournament_category_id=c.category_id and s.lado='visitante' and s.estado in ('cerrada','cerrado')
 and lower(trim(coalesce(s.club_local,'')))=lower(trim(c.local_name))
 and lower(trim(coalesce(s.club_visitante,'')))=lower(trim(c.visitor_name))
)
select exists (
 select 1 from ctx c
 where c.status='finalizado' and c.referee_id is not null
 and c.referee_closed_at is not null and c.referee_closed_by=c.referee_id
 and (select count(*) from public.fefutin_match_sheets s where s.normalized_match_id=c.id)=2
 and (select count(*) from expected_sheets)=2
 and not exists (
   select 1 from expected_sheets es
   where not exists (select 1 from public.fefutin_match_sheet_players p where p.match_sheet_id=es.sheet_id)
 )
 and not exists (
   select 1 from expected_sheets es
   join public.fefutin_match_sheet_players p on p.match_sheet_id=es.sheet_id
   where p.player_id is null or p.goles<0 or p.tarjetas_amarillas<0 or p.tarjetas_rojas<0
   or lower(trim(coalesce(p.estado_habilitacion,'')))<>'habilitado'
   or lower(trim(coalesce(p.club,'')))<>lower(trim(es.expected_club_name))
   or not exists (
     select 1 from public.fefutin_tournament_category_clubs tcc
     join public.fefutin_club_rosters cr on cr.club_id=tcc.club_id
       and lower(trim(cr.category_label))=lower(trim(
         case when es.branch_name='Baby fútbol'
         then 'Infantil · '||replace(es.category_name,'Cat. ','')
         else es.branch_name||' · '||es.category_name end
       ))
     join public.fefutin_club_roster_players rp on rp.roster_id=cr.id
       and rp.registry_player_id=p.player_id and rp.approval_status='aprobado' and rp.removed_at is null
     join public.fefutin_players fp on fp.id=rp.registry_player_id
     where tcc.tournament_category_id=es.category_id and tcc.club_id=es.expected_club_id
       and tcc.status='aprobado' and fp.status='aprobado'
       and lower(trim(coalesce(fp.verification_status,'')))='habilitado'
       and lower(trim(coalesce(fp.carnet_status,''))) not in ('no_habilitado','rechazado')
   )
 )
 and not exists (
   select 1 from expected_sheets es
   join public.fefutin_match_sheet_players p on p.match_sheet_id=es.sheet_id
   group by es.sheet_id,p.player_id having count(*)>1
 )
);
$function$;
revoke all on function public.fefutin_match_sheets_are_valid(uuid) from public,anon;
grant execute on function public.fefutin_match_sheets_are_valid(uuid) to authenticated;
do $migration$
declare v_definition text; v_needle text; v_replacement text; v_count integer;
begin
 select pg_get_functiondef('public.referee_close_normalized_match_from_sheet(uuid)'::regprocedure) into v_definition;
 v_definition:=replace(v_definition,E'\r\n',E'\n');
 v_needle:='v_profile.role NOT IN (''arbitro'', ''admin'', ''directivo'')';
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró la validación de rol del cierre normalizado'; end if;
 v_definition:=replace(v_definition,v_needle,'v_profile.role <> ''arbitro''');
 v_needle:=$needle$  UPDATE public.fefutin_match_sheets
  SET estado = 'cerrada',
      updated_by = auth.uid(),
      updated_at = now()
  WHERE id IN (v_local_sheet.id, v_visitor_sheet.id);

  RETURN jsonb_build_object($needle$;
 v_count:=(length(v_definition)-length(replace(v_definition,v_needle,'')))/length(v_needle);
 if v_count<>1 then raise exception 'No se encontró el punto de validación final del cierre'; end if;
 v_replacement:=$replacement$  UPDATE public.fefutin_match_sheets
  SET estado = 'cerrada',
      updated_by = auth.uid(),
      updated_at = now()
  WHERE id IN (v_local_sheet.id, v_visitor_sheet.id);

  IF NOT public.fefutin_match_sheets_are_valid(p_match_id) THEN
    RAISE EXCEPTION 'La planilla no es oficial: verificá jugadores habilitados del padrón aprobado para ambos clubes.';
  END IF;

  RETURN jsonb_build_object($replacement$;
 v_definition:=replace(v_definition,v_needle,v_replacement);
 execute v_definition;
end;
$migration$;
commit;