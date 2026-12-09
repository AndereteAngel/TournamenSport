-- FEFUTIN: el vínculo de planilla debe coincidir con el torneo, día y categoría del partido.
begin;
drop policy if exists fefutin_match_sheets_normalized_insert on public.fefutin_match_sheets;
create policy fefutin_match_sheets_normalized_insert on public.fefutin_match_sheets for insert to authenticated
with check (
 normalized_match_id is not null and estado not in ('cerrada','cerrado')
 and exists (
  select 1 from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.id=fefutin_match_sheets.normalized_match_id
   and m.status<>'finalizado' and m.referee_closed_at is null
   and fefutin_match_sheets.tournament_id=tc.tournament_id
   and fefutin_match_sheets.turn_id=tc.turn_id
   and fefutin_match_sheets.tournament_category_id=tc.id
   and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid()
 )
);
drop policy if exists fefutin_match_sheets_normalized_update on public.fefutin_match_sheets;
create policy fefutin_match_sheets_normalized_update on public.fefutin_match_sheets for update to authenticated
using (
 normalized_match_id is not null and estado not in ('cerrada','cerrado')
 and exists (
  select 1 from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.id=fefutin_match_sheets.normalized_match_id
   and m.status<>'finalizado' and m.referee_closed_at is null
   and fefutin_match_sheets.tournament_id=tc.tournament_id
   and fefutin_match_sheets.turn_id=tc.turn_id
   and fefutin_match_sheets.tournament_category_id=tc.id
   and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid()
 )
)
with check (
 normalized_match_id is not null and estado not in ('cerrada','cerrado')
 and exists (
  select 1 from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.id=fefutin_match_sheets.normalized_match_id
   and m.status<>'finalizado' and m.referee_closed_at is null
   and fefutin_match_sheets.tournament_id=tc.tournament_id
   and fefutin_match_sheets.turn_id=tc.turn_id
   and fefutin_match_sheets.tournament_category_id=tc.id
   and public.has_fefutin_role(array['arbitro']) and m.referee_id=auth.uid()
 )
);
commit;