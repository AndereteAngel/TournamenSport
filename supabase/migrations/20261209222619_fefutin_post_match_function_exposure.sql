-- FEFUTIN: limita la consulta de goleadores al torneo público o a gestión autorizada.
begin;
revoke all on function public.fefutin_match_sheets_are_valid(uuid) from public,anon,authenticated;
create or replace function public.get_fefutin_tournament_top_scorers(p_tournament_id uuid)
returns table(player_id uuid,jugador text,club text,categoria text,goles bigint)
language sql stable security definer set search_path=''
as $function$
  select p.player_id,
    max(trim(concat_ws(' ',nullif(trim(p.nombre),''),nullif(trim(p.apellido),''))))::text as jugador,
    max(trim(p.club))::text as club,
    max(nullif(trim(s.categoria),''))::text as categoria,
    sum(greatest(coalesce(p.goles,0),0))::bigint as goles
  from public.fefutin_match_sheet_players p
  join public.fefutin_match_sheets s on s.id=p.match_sheet_id
  join public.fefutin_matches m on m.id=s.normalized_match_id
    and m.status='finalizado' and m.referee_closed_at is not null
  join public.tournaments t on t.id=s.tournament_id
  where s.tournament_id=p_tournament_id
    and s.normalized_match_id is not null
    and lower(trim(coalesce(s.estado,''))) in ('cerrada','cerrado')
    and p.player_id is not null
    and public.fefutin_match_sheets_are_valid(m.id)
    and (t.is_public=true or public.has_fefutin_role(array['admin','directivo']))
  group by p.player_id,lower(trim(coalesce(p.club,''))),lower(trim(coalesce(s.categoria,'')))
  having sum(greatest(coalesce(p.goles,0),0))>0
  order by goles desc,jugador asc,club asc;
$function$;
revoke all on function public.get_fefutin_tournament_top_scorers(uuid) from public;
grant execute on function public.get_fefutin_tournament_top_scorers(uuid) to anon,authenticated;
revoke all on function public.prevent_closed_fefutin_match_sheet_changes() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;