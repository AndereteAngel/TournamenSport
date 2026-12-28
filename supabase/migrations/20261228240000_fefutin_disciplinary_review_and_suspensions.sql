
create table if not exists public.fefutin_disciplinary_player_branch_state (
  player_id uuid not null references public.fefutin_players(id) on delete cascade,
  club_id uuid not null references public.fefutin_clubs(id) on delete cascade,
  branch_id uuid not null references public.fefutin_branches(id) on delete cascade,
  yellow_count integer not null default 0 check (yellow_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (player_id, club_id, branch_id)
);
create table if not exists public.fefutin_disciplinary_events (
  id uuid primary key default gen_random_uuid(),
  match_sheet_player_id uuid not null references public.fefutin_match_sheet_players(id) on delete cascade,
  player_id uuid not null references public.fefutin_players(id),
  club_id uuid not null references public.fefutin_clubs(id),
  branch_id uuid not null references public.fefutin_branches(id),
  match_id uuid not null references public.fefutin_matches(id),
  category_name text not null,
  card_type text not null check (card_type in ('amarilla','roja')),
  event_number integer not null default 1,
  created_at timestamptz not null default now(),
  unique (match_sheet_player_id,card_type,event_number)
);
create table if not exists public.fefutin_player_disciplinary_cases (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.fefutin_players(id),
  club_id uuid not null references public.fefutin_clubs(id),
  branch_id uuid not null references public.fefutin_branches(id),
  source_event_id uuid not null unique references public.fefutin_disciplinary_events(id),
  match_id uuid not null references public.fefutin_matches(id),
  category_name text not null,
  offense_type text not null check (offense_type in ('roja','tres_amarillas')),
  status text not null default 'revision' check (status in ('revision','sancionado','cumplido','anulado')),
  imposed_dates integer,
  served_dates integer not null default 0,
  decision_reason text,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.fefutin_player_disciplinary_sanctions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null unique references public.fefutin_player_disciplinary_cases(id),
  player_id uuid not null references public.fefutin_players(id),
  club_id uuid not null references public.fefutin_clubs(id),
  branch_id uuid not null references public.fefutin_branches(id),
  total_dates integer not null check (total_dates > 0),
  remaining_dates integer not null check (remaining_dates >= 0),
  status text not null default 'activa' check (status in ('activa','cumplida')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create table if not exists public.fefutin_disciplinary_sanction_journeys (
  sanction_id uuid not null references public.fefutin_player_disciplinary_sanctions(id) on delete cascade,
  turn_journey_id uuid not null references public.fefutin_turn_journeys(id),
  served_at timestamptz not null default now(),
  primary key (sanction_id,turn_journey_id)
);
alter table public.fefutin_disciplinary_player_branch_state enable row level security;
alter table public.fefutin_disciplinary_events enable row level security;
alter table public.fefutin_player_disciplinary_cases enable row level security;
alter table public.fefutin_player_disciplinary_sanctions enable row level security;
alter table public.fefutin_disciplinary_sanction_journeys enable row level security;
revoke all on public.fefutin_disciplinary_player_branch_state,public.fefutin_disciplinary_events,public.fefutin_player_disciplinary_cases,public.fefutin_player_disciplinary_sanctions,public.fefutin_disciplinary_sanction_journeys from anon,authenticated;

create or replace function public.fefutin_process_match_discipline()
returns trigger language plpgsql security definer set search_path=''
as $$
declare
 v_branch_id uuid; v_category_name text; v_club_id uuid;
 v_sheet record; v_player record; v_event_id uuid; v_yellows integer; v_i integer;
begin
 if new.status is distinct from old.status or new.referee_closed_at is distinct from old.referee_closed_at then
  if new.status<>'finalizado' or new.referee_closed_at is null then return new; end if;
  select cat.branch_id,cat.name into v_branch_id,v_category_name
  from public.fefutin_rounds r
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  join public.fefutin_categories cat on cat.id=tc.category_id
  where r.id=new.round_id;
  if v_branch_id is null then return new; end if;
  for v_sheet in select s.id,s.lado from public.fefutin_match_sheets s where s.normalized_match_id=new.id loop
   v_club_id:=case when v_sheet.lado='local' then new.local_club_id else new.visitor_club_id end;
   for v_player in
    select p.id sheet_player_id,p.player_id,greatest(0,coalesce(p.tarjetas_amarillas,0)) yellows,greatest(0,coalesce(p.tarjetas_rojas,0)) reds
    from public.fefutin_match_sheet_players p where p.match_sheet_id=v_sheet.id and p.player_id is not null
   loop
    for v_i in 1..v_player.yellows loop
     v_event_id:=null;
     insert into public.fefutin_disciplinary_events(match_sheet_player_id,player_id,club_id,branch_id,match_id,category_name,card_type,event_number)
     values(v_player.sheet_player_id,v_player.player_id,v_club_id,v_branch_id,new.id,v_category_name,'amarilla',v_i)
     on conflict(match_sheet_player_id,card_type,event_number) do nothing returning id into v_event_id;
     if v_event_id is not null then
      insert into public.fefutin_disciplinary_player_branch_state(player_id,club_id,branch_id,yellow_count)
      values(v_player.player_id,v_club_id,v_branch_id,1)
      on conflict(player_id,club_id,branch_id)
      do update set yellow_count=public.fefutin_disciplinary_player_branch_state.yellow_count+1,updated_at=now()
      returning yellow_count into v_yellows;
      if v_yellows>=3 and not exists(
       select 1 from public.fefutin_player_disciplinary_cases c
       where c.player_id=v_player.player_id and c.club_id=v_club_id and c.branch_id=v_branch_id
        and c.offense_type='tres_amarillas' and c.status='revision'
      ) then
       insert into public.fefutin_player_disciplinary_cases(player_id,club_id,branch_id,source_event_id,match_id,category_name,offense_type)
       values(v_player.player_id,v_club_id,v_branch_id,v_event_id,new.id,v_category_name,'tres_amarillas')
       on conflict(source_event_id) do nothing;
      end if;
     end if;
    end loop;
    for v_i in 1..v_player.reds loop
     v_event_id:=null;
     insert into public.fefutin_disciplinary_events(match_sheet_player_id,player_id,club_id,branch_id,match_id,category_name,card_type,event_number)
     values(v_player.sheet_player_id,v_player.player_id,v_club_id,v_branch_id,new.id,v_category_name,'roja',v_i)
     on conflict(match_sheet_player_id,card_type,event_number) do nothing returning id into v_event_id;
     if v_event_id is not null then
      insert into public.fefutin_player_disciplinary_cases(player_id,club_id,branch_id,source_event_id,match_id,category_name,offense_type)
      values(v_player.player_id,v_club_id,v_branch_id,v_event_id,new.id,v_category_name,'roja')
      on conflict(source_event_id) do nothing;
     end if;
    end loop;
   end loop;
  end loop;
 end if;
 return new;
end;
$$;
drop trigger if exists fefutin_process_match_discipline on public.fefutin_matches;
create trigger fefutin_process_match_discipline after update of status,referee_closed_at on public.fefutin_matches for each row execute function public.fefutin_process_match_discipline();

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
    completed_at=case when remaining_dates<=1 then now() else null end
   where id=v_sanction.id;
   update public.fefutin_player_disciplinary_cases c
   set served_dates=(select total_dates-remaining_dates from public.fefutin_player_disciplinary_sanctions s where s.case_id=c.id),
    status=case when exists(select 1 from public.fefutin_player_disciplinary_sanctions s where s.case_id=c.id and s.status='cumplida') then 'cumplido' else 'sancionado' end
   where c.id=(select case_id from public.fefutin_player_disciplinary_sanctions where id=v_sanction.id);
  end if;
 end loop;
end;
$$;
create or replace function public.fefutin_process_disciplinary_journey()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.status='finalizada' and old.status is distinct from 'finalizada' then
  perform public.fefutin_apply_disciplinary_journey(new.id);
 end if;
 return new;
end;
$$;
drop trigger if exists fefutin_process_disciplinary_journey on public.fefutin_turn_journeys;
create trigger fefutin_process_disciplinary_journey after update of status on public.fefutin_turn_journeys for each row execute function public.fefutin_process_disciplinary_journey();

create or replace function public.get_fefutin_pending_disciplinary_cases()
returns table(case_id uuid,player_id uuid,player_name text,club_id uuid,club_name text,branch_id uuid,branch_name text,category_name text,offense_type text,match_id uuid,match_date date,created_at timestamptz,yellow_count integer)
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
 select c.id,c.player_id,trim(concat(fp.first_name,' ',fp.last_name)),c.club_id,cl.name,c.branch_id,b.name,c.category_name,c.offense_type,c.match_id,m.scheduled_date,c.created_at,coalesce(st.yellow_count,0)
 from public.fefutin_player_disciplinary_cases c
 join public.fefutin_players fp on fp.id=c.player_id
 join public.fefutin_clubs cl on cl.id=c.club_id
 join public.fefutin_branches b on b.id=c.branch_id
 join public.fefutin_matches m on m.id=c.match_id
 left join public.fefutin_disciplinary_player_branch_state st on st.player_id=c.player_id and st.club_id=c.club_id and st.branch_id=c.branch_id
 where c.status='revision' order by c.created_at,c.id;
end;
$$;
create or replace function public.decide_fefutin_disciplinary_case(p_case_id uuid,p_suspension_dates integer,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_profile public.profiles%rowtype; v_case public.fefutin_player_disciplinary_cases%rowtype; v_sanction_id uuid;
begin
 select * into v_profile from public.profiles where id=auth.uid();
 if not found or v_profile.role not in('admin','directivo') or v_profile.approval_status<>'aprobado'
  or v_profile.deactivated_at is not null or public.fefutin_is_operator_session() then
  raise exception 'Solo un directivo o administrador puede dictar sanciones';
 end if;
 if p_suspension_dates is null or p_suspension_dates<1 or p_suspension_dates>99 then
  raise exception 'La cantidad de jornadas debe estar entre 1 y 99';
 end if;
 select * into v_case from public.fefutin_player_disciplinary_cases where id=p_case_id for update;
 if not found or v_case.status<>'revision' then raise exception 'El caso ya fue dictaminado o no existe'; end if;
 insert into public.fefutin_player_disciplinary_sanctions(case_id,player_id,club_id,branch_id,total_dates,remaining_dates)
 values(v_case.id,v_case.player_id,v_case.club_id,v_case.branch_id,p_suspension_dates,p_suspension_dates)
 returning id into v_sanction_id;
 update public.fefutin_player_disciplinary_cases
 set status='sancionado',imposed_dates=p_suspension_dates,decision_reason=nullif(trim(coalesce(p_reason,'')),''),
  decided_by=auth.uid(),decided_at=now() where id=v_case.id;
 if v_case.offense_type='tres_amarillas' then
  update public.fefutin_disciplinary_player_branch_state set yellow_count=0,updated_at=now()
  where player_id=v_case.player_id and club_id=v_case.club_id and branch_id=v_case.branch_id;
 end if;
 return jsonb_build_object('case_id',v_case.id,'sanction_id',v_sanction_id,'suspension_dates',p_suspension_dates,'status','sancionado');
end;
$$;
revoke all on function public.get_fefutin_pending_disciplinary_cases() from public,anon;
revoke all on function public.decide_fefutin_disciplinary_case(uuid,integer,text) from public,anon;
grant execute on function public.get_fefutin_pending_disciplinary_cases() to authenticated;
grant execute on function public.decide_fefutin_disciplinary_case(uuid,integer,text) to authenticated;
