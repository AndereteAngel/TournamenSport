-- FEFUTIN: sedes por jornada y sede única por día de competencia.
alter table public.fefutin_tournament_turns
  add column if not exists single_venue boolean not null default false,
  add column if not exists venue_address text;

alter table public.fefutin_turn_journeys
  add column if not exists venue_address text;

create or replace function public.fefutin_apply_single_venue_to_journey()
returns trigger language plpgsql set search_path = '' as $$
declare v_single boolean; v_address text;
begin
  select tt.single_venue, tt.venue_address into v_single, v_address
  from public.fefutin_tournament_turns tt where tt.id = new.turn_id;
  if coalesce(v_single,false) or new.venue_address is null then
    new.venue_address := v_address;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_fefutin_single_venue_journey on public.fefutin_turn_journeys;
create trigger trg_fefutin_single_venue_journey
before insert or update of turn_id on public.fefutin_turn_journeys
for each row execute function public.fefutin_apply_single_venue_to_journey();

create or replace function public.fefutin_inherit_journey_venue_to_match()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.venue_address is null then
    select j.venue_address into new.venue_address
    from public.fefutin_rounds r
    join public.fefutin_turn_journeys j on j.id = r.turn_journey_id
    where r.id = new.round_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_fefutin_match_journey_venue on public.fefutin_matches;
create trigger trg_fefutin_match_journey_venue
before insert or update of round_id on public.fefutin_matches
for each row execute function public.fefutin_inherit_journey_venue_to_match();

create or replace function public.configure_fefutin_turn_venues(
  p_turn_id uuid, p_single_venue boolean, p_venue_address text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_profile public.profiles%rowtype; v_turn public.fefutin_tournament_turns%rowtype; v_address text;
begin
  if public.fefutin_is_operator_session() then raise exception 'Salí del modo referente para usar permisos de directivo.'; end if;
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'Solo Admin o Directivo puede configurar las sedes'; end if;
  v_address := nullif(trim(coalesce(p_venue_address,'')), '');
  if v_address is null then raise exception 'Ingresá la sede de juego'; end if;
  select * into v_turn from public.fefutin_tournament_turns where id=p_turn_id for update;
  if not found then raise exception 'No se encontró el día de competencia'; end if;
  if v_turn.fixture_state not in ('inscripcion','borrador','publicado') then raise exception 'No se pueden modificar las sedes en este estado'; end if;
  update public.fefutin_tournament_turns
  set single_venue=coalesce(p_single_venue,false), venue_address=v_address, updated_at=now()
  where id=p_turn_id;
  update public.fefutin_turn_journeys
  set venue_address=case when coalesce(p_single_venue,false) then v_address else coalesce(venue_address,v_address) end, updated_at=now()
  where turn_id=p_turn_id;
  update public.fefutin_matches m set venue_address=j.venue_address, updated_at=now()
  from public.fefutin_rounds r
  join public.fefutin_turn_journeys j on j.id=r.turn_journey_id
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.round_id=r.id and tc.turn_id=p_turn_id;
  return jsonb_build_object('turn_id',p_turn_id,'single_venue',coalesce(p_single_venue,false),'venue_address',v_address);
end;
$$;
revoke all on function public.configure_fefutin_turn_venues(uuid,boolean,text) from public;
grant execute on function public.configure_fefutin_turn_venues(uuid,boolean,text) to authenticated;

create or replace function public.set_fefutin_draft_journey_venue(p_turn_journey_id uuid,p_venue_address text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_profile public.profiles%rowtype; v_journey public.fefutin_turn_journeys%rowtype; v_count integer; v_address text;
begin
  if public.fefutin_is_operator_session() then raise exception 'Salí del modo referente para usar permisos de directivo.'; end if;
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar las sedes'; end if;
  v_address := nullif(trim(coalesce(p_venue_address,'')), '');
  if v_address is null then raise exception 'Ingresá la sede de la jornada'; end if;
  select * into v_journey from public.fefutin_turn_journeys where id=p_turn_journey_id for update;
  if not found or v_journey.status <> 'borrador' then raise exception 'La jornada ya no está en edición'; end if;
  if exists(select 1 from public.fefutin_tournament_turns tt where tt.id=v_journey.turn_id and tt.single_venue) then
    raise exception 'Este día tiene sede única. Modificá la sede general del día de competencia.';
  end if;
  update public.fefutin_turn_journeys set venue_address=v_address,updated_at=now() where id=p_turn_journey_id;
  update public.fefutin_matches m set venue_address=v_address,updated_at=now()
  from public.fefutin_rounds r where r.turn_journey_id=p_turn_journey_id and m.round_id=r.id;
  select count(*)::integer into v_count from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id where r.turn_journey_id=p_turn_journey_id;
  return v_count;
end;
$$;
revoke all on function public.set_fefutin_draft_journey_venue(uuid,text) from public;
grant execute on function public.set_fefutin_draft_journey_venue(uuid,text) to authenticated;

do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.get_fefutin_turn_competition(uuid)'::regprocedure);
  if position('''venue_address'', (select tj.venue_address' in v_def) = 0 then
    v_def := replace(v_def, '''scheduled_date'', r.scheduled_date,',
      '''scheduled_date'', r.scheduled_date, ''venue_address'', (select tj.venue_address from public.fefutin_turn_journeys tj where tj.id = r.turn_journey_id),');
    v_def := replace(v_def, '''fixture_days_between'', v_turn.fixture_days_between,',
      '''fixture_days_between'', v_turn.fixture_days_between, ''single_venue'', v_turn.single_venue, ''venue_address'', v_turn.venue_address,');
    execute v_def;
  end if;
end;
$$;
