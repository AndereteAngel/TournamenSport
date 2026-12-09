-- Elimina solo planillas de demostración de Torneo de verano; conserva fixtures y padrones.
begin;
drop trigger if exists fefutin_match_sheets_immutable_after_close on public.fefutin_match_sheets;
drop trigger if exists fefutin_match_sheet_players_immutable_after_close on public.fefutin_match_sheet_players;
with demo_matches as (
 select m.id from public.fefutin_matches m
 join public.fefutin_rounds r on r.id=m.round_id
 join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
 join public.fefutin_categories cat on cat.id=tc.category_id
 join public.tournaments t on t.id=tc.tournament_id
 join public.fefutin_clubs lc on lc.id=m.local_club_id
 join public.fefutin_clubs vc on vc.id=m.visitor_club_id
 where t.title='Torneo de verano' and cat.name='Cat. 2018'
 and ((lc.name='River Plate' and vc.name='San Telmo Celeste' and m.scheduled_date=date '2026-11-19')
   or (lc.name='River Plate' and vc.name='Racing' and m.scheduled_date=date '2026-12-03'))
),
demo_sheets as (select s.id from public.fefutin_match_sheets s join demo_matches dm on dm.id=s.normalized_match_id)
delete from public.fefutin_match_sheet_players where match_sheet_id in (select id from demo_sheets);
with demo_matches as (
 select m.id from public.fefutin_matches m
 join public.fefutin_rounds r on r.id=m.round_id
 join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
 join public.fefutin_categories cat on cat.id=tc.category_id
 join public.tournaments t on t.id=tc.tournament_id
 join public.fefutin_clubs lc on lc.id=m.local_club_id
 join public.fefutin_clubs vc on vc.id=m.visitor_club_id
 where t.title='Torneo de verano' and cat.name='Cat. 2018'
 and ((lc.name='River Plate' and vc.name='San Telmo Celeste' and m.scheduled_date=date '2026-11-19')
   or (lc.name='River Plate' and vc.name='Racing' and m.scheduled_date=date '2026-12-03'))
)
delete from public.fefutin_match_sheets s where s.normalized_match_id in (select id from demo_matches);
update public.fefutin_matches m
set status='programado',local_score=null,visitor_score=null,referee_closed_at=null,referee_closed_by=null,updated_at=now()
where m.status='finalizado' and exists (
 select 1 from public.fefutin_rounds r
 join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
 join public.fefutin_categories cat on cat.id=tc.category_id
 join public.tournaments t on t.id=tc.tournament_id
 join public.fefutin_clubs lc on lc.id=m.local_club_id
 join public.fefutin_clubs vc on vc.id=m.visitor_club_id
 where r.id=m.round_id and t.title='Torneo de verano' and cat.name='Cat. 2018'
 and lc.name='River Plate' and vc.name='San Telmo Celeste' and m.scheduled_date=date '2026-11-19'
);
create trigger fefutin_match_sheets_immutable_after_close before update or delete on public.fefutin_match_sheets
for each row execute function public.prevent_closed_fefutin_match_sheet_changes();
create trigger fefutin_match_sheet_players_immutable_after_close before insert or update or delete on public.fefutin_match_sheet_players
for each row execute function public.prevent_closed_fefutin_match_sheet_changes();
commit;