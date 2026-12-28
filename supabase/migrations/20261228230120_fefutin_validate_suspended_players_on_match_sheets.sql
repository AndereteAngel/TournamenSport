do $outer$
declare v_def text;
begin
 v_def:=pg_get_functiondef('public.fefutin_match_sheets_are_valid(uuid)'::regprocedure);
 v_def:=replace(
  v_def,
  $search$or lower(trim(coalesce(p.estado_habilitacion,'')))<>'habilitado'$search$,
  $replacement$or (
    lower(trim(coalesce(p.estado_habilitacion,'')))<>'habilitado'
    and not (
      lower(trim(coalesce(p.estado_habilitacion,'')))='suspendido'
      and coalesce(p.goles,0)=0
      and coalesce(p.tarjetas_amarillas,0)=0
      and coalesce(p.tarjetas_rojas,0)=0
      and exists (
       select 1 from public.fefutin_player_disciplinary_sanctions ds
       where ds.player_id=p.player_id and ds.club_id=es.expected_club_id
        and ds.branch_id=es.branch_id and ds.status='activa' and ds.remaining_dates>0
      )
    )
  )$replacement$
 );
 execute v_def;
end;
$outer$;