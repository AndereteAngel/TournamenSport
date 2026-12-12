revoke all on function public.prepare_fefutin_turn_fixture(uuid,text,date,integer) from anon;
revoke all on function public.add_fefutin_draft_journey(uuid,date) from anon;
revoke all on function public.add_fefutin_draft_match(uuid,uuid,uuid) from anon;
revoke all on function public.update_fefutin_draft_match(uuid,uuid,uuid,integer) from anon;
revoke all on function public.delete_fefutin_draft_match(uuid) from anon;
revoke all on function public.set_fefutin_draft_journey_date(uuid,date) from anon;
revoke all on function public.publish_fefutin_turn_fixture(uuid) from anon;

update public.fefutin_tournament_turns tt
set fixture_state='publicado', updated_at=now()
where tt.fixture_state='inscripcion'
  and (
    tt.status in ('en_curso','finalizada')
    or exists (
      select 1 from public.fefutin_turn_journeys tj where tj.turn_id=tt.id
    )
  );
