drop function if exists public.get_fefutin_pending_disciplinary_cases();
create function public.get_fefutin_pending_disciplinary_cases()
returns table(
 case_id uuid,player_id uuid,player_name text,club_id uuid,club_name text,
 branch_id uuid,branch_name text,category_name text,offense_type text,
 match_id uuid,match_date date,created_at timestamptz,yellow_count integer,
 card_history jsonb
)
language plpgsql security definer set search_path=''
as $$
declare v_profile public.profiles%rowtype;
begin
 select * into v_profile from public.profiles where id=auth.uid();
 if not found or v_profile.role not in('admin','directivo') or v_profile.approval_status<>'aprobado'
  or v_profile.deactivated_at is not null or public.fefutin_is_operator_session() then
  raise exception 'Solo un directivo o administrador puede revisar disciplina';
 end if;
 return query
 select c.id,c.player_id,trim(concat(fp.first_name,' ',fp.last_name)),c.club_id,cl.name,
  c.branch_id,b.name,c.category_name,c.offense_type,c.match_id,m.scheduled_date,c.created_at,
  coalesce(st.yellow_count,0),
  coalesce((
   select jsonb_agg(jsonb_build_object('card_type',e.card_type,'category_name',e.category_name,'match_date',em.scheduled_date,'match_id',e.match_id) order by em.scheduled_date,e.created_at)
   from public.fefutin_disciplinary_events e
   join public.fefutin_matches em on em.id=e.match_id
   where e.player_id=c.player_id and e.club_id=c.club_id and e.branch_id=c.branch_id
  ),'[]'::jsonb)
 from public.fefutin_player_disciplinary_cases c
 join public.fefutin_players fp on fp.id=c.player_id
 join public.fefutin_clubs cl on cl.id=c.club_id
 join public.fefutin_branches b on b.id=c.branch_id
 join public.fefutin_matches m on m.id=c.match_id
 left join public.fefutin_disciplinary_player_branch_state st on st.player_id=c.player_id and st.club_id=c.club_id and st.branch_id=c.branch_id
 where c.status='revision' order by c.created_at,c.id;
end;
$$;
revoke all on function public.get_fefutin_pending_disciplinary_cases() from public,anon;
grant execute on function public.get_fefutin_pending_disciplinary_cases() to authenticated;

create or replace function public.fefutin_apply_disciplinary_journey(p_journey_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_sanction record;
begin
 for v_sanction in
  select distinct on(s.player_id,s.club_id,s.branch_id) s.id
  from public.fefutin_player_disciplinary_sanctions s
  where s.status='activa' and s.remaining_dates>0
   and not exists(
    select 1 from public.fefutin_player_disciplinary_cases c
    join public.fefutin_matches source_match on source_match.id=c.match_id
    join public.fefutin_rounds source_round on source_round.id=source_match.round_id
    where c.id=s.case_id and source_round.turn_journey_id=p_journey_id
   )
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