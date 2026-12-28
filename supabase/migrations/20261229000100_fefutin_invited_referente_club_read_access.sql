
create or replace function public.get_fefutin_payment_charge_overview()
returns table(
  id uuid, club_id uuid, amount numeric, currency text, status text,
  created_at timestamptz, paid_at timestamptz, concept_name text,
  player_first_name text, player_last_name text, player_approval_status text,
  category_label text, club_name text
)
language plpgsql security definer set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_operator_mode boolean := public.fefutin_is_operator_session();
  v_operator_club_id uuid;
begin
  if v_operator_mode then
    select op.club_id into v_operator_club_id from public.fefutin_active_operator_session() op;
    if v_operator_club_id is null then raise exception 'La sesión de referente del club no es válida o venció'; end if;
  else
    select p.* into v_profile from public.profiles p where p.id = auth.uid();
    if not found or v_profile.role not in ('admin','directivo','referente')
       or v_profile.approval_status <> 'aprobado' or v_profile.deactivated_at is not null then
      raise exception 'No tenés permisos para consultar los pagos FEFUTIN';
    end if;
  end if;

  return query
  select ch.id, ch.club_id, ch.amount, ch.currency, ch.status, ch.created_at, ch.paid_at,
         ch.concept_name,
         coalesce(rp.first_name, split_part(ch.player_name_snapshot, ', ', 2)),
         coalesce(rp.last_name, split_part(ch.player_name_snapshot, ', ', 1)),
         rp.approval_status, coalesce(cr.category_label, ch.category_label_snapshot),
         coalesce(c.name, ch.club_name_snapshot)
  from public.fefutin_player_charges ch
  left join public.fefutin_club_roster_players rp on rp.id = ch.roster_player_id
  left join public.fefutin_club_rosters cr on cr.id = rp.roster_id
  left join public.fefutin_clubs c on c.id = ch.club_id
  where (
    (v_operator_mode and ch.club_id = v_operator_club_id)
    or (not v_operator_mode and (
      v_profile.role in ('admin','directivo')
      or (v_profile.role = 'referente' and public.fefutin_user_can_manage_club(ch.club_id))
    ))
  )
  and (rp.id is null or (rp.approval_status <> 'rechazado' and rp.removed_at is null))
  order by ch.created_at desc;
end;
$function$;

create or replace function public.get_fefutin_player_dni_documents(p_player_entry_id uuid)
returns table(dni_front_path text, dni_back_path text)
language plpgsql security definer set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_front text;
  v_back text;
  v_operator_mode boolean := public.fefutin_is_operator_session();
  v_operator_club_id uuid;
begin
  if v_operator_mode then
    select op.club_id into v_operator_club_id from public.fefutin_active_operator_session() op;
    if v_operator_club_id is null then raise exception 'La sesión de referente del club no es válida o venció'; end if;
  else
    select p.* into v_profile from public.profiles p where p.id = auth.uid();
    if not found or v_profile.approval_status <> 'aprobado' or v_profile.deactivated_at is not null then
      raise exception 'Tu usuario no está habilitado para consultar documentos de identidad';
    end if;
    if v_profile.role not in ('admin', 'directivo', 'referente') then
      raise exception 'No tenés permisos para consultar documentos de identidad';
    end if;
  end if;

  select rp.dni_front_path, rp.dni_back_path into v_front, v_back
  from public.fefutin_club_roster_players rp
  join public.fefutin_club_rosters cr on cr.id = rp.roster_id
  join public.fefutin_clubs c on c.id = cr.club_id
  where rp.id = p_player_entry_id and rp.removed_at is null and c.is_active = true
    and (
      (v_operator_mode and c.id = v_operator_club_id
        and exists (select 1 from public.fefutin_active_operator_for_club(c.id)))
      or (not v_operator_mode and (
        v_profile.role in ('admin', 'directivo')
        or (v_profile.role = 'referente' and public.fefutin_user_can_manage_club(c.id))
      ))
    );
  if not found then raise exception 'No tenés autorización para consultar el DNI de este jugador'; end if;
  return query select v_front, v_back;
end;
$function$;

create or replace function private.can_read_fefutin_player_dni(p_object_name text)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select case when public.fefutin_is_operator_session() then exists (
    select 1 from public.fefutin_club_roster_players rp
    join public.fefutin_club_rosters cr on cr.id = rp.roster_id
    join public.fefutin_clubs c on c.id = cr.club_id
    where c.is_active = true and rp.removed_at is null
      and (rp.dni_front_path = p_object_name or rp.dni_back_path = p_object_name)
      and exists (select 1 from public.fefutin_active_operator_for_club(c.id))
  ) else exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.approval_status = 'aprobado' and p.deactivated_at is null
      and (p.role in ('admin', 'directivo') or (
        p.role = 'referente' and exists (
          select 1 from public.fefutin_club_roster_players rp
          join public.fefutin_club_rosters cr on cr.id = rp.roster_id
          join public.fefutin_clubs c on c.id = cr.club_id
          where public.fefutin_user_can_manage_club(c.id) and c.is_active = true
            and rp.removed_at is null
            and (rp.dni_front_path = p_object_name or rp.dni_back_path = p_object_name)
        )
      ))
  ) end;
$function$;

create or replace function private.can_read_fefutin_player_photo(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select case when public.fefutin_is_operator_session() then exists (
    select 1 from public.fefutin_club_roster_players rp
    join public.fefutin_club_rosters cr on cr.id = rp.roster_id
    join public.fefutin_clubs c on c.id = cr.club_id
    where c.is_active = true and rp.removed_at is null and rp.photo_path = p_path
      and exists (select 1 from public.fefutin_active_operator_for_club(c.id))
  ) else exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.approval_status = 'aprobado' and p.deactivated_at is null
      and (p.role in ('admin', 'directivo') or (
        p.role = 'referente' and exists (
          select 1 from public.fefutin_club_roster_players rp
          join public.fefutin_club_rosters cr on cr.id = rp.roster_id
          join public.fefutin_clubs c on c.id = cr.club_id
          where public.fefutin_user_can_manage_club(c.id) and c.is_active = true
            and rp.removed_at is null and rp.photo_path = p_path
        )
      ))
  ) end;
$function$;

create or replace function private.can_read_fefutin_club_document(p_path text)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1 from public.fefutin_club_documents d
    where d.file_path = p_path
      and exists (select 1 from public.fefutin_active_operator_for_club(d.club_id))
  );
$function$;

drop policy if exists fefutin_club_documents_read_authorized on storage.objects;
create policy fefutin_club_documents_read_authorized on storage.objects
for select to authenticated using (
  bucket_id = 'fefutin-club-documents'
  and case when public.fefutin_is_operator_session()
    then private.can_read_fefutin_club_document(name)
    else (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.profiles p where p.id = auth.uid()
          and p.role in ('admin','directivo') and p.approval_status = 'aprobado'
          and p.deactivated_at is null
      )
  end
);

drop policy if exists fefutin_payment_items_read on public.fefutin_payment_items;
create policy fefutin_payment_items_read on public.fefutin_payment_items
for select to authenticated using (
  exists (
    select 1 from public.fefutin_player_charges ch
    where ch.id = fefutin_payment_items.charge_id
      and case when public.fefutin_is_operator_session()
        then exists (select 1 from public.fefutin_active_operator_for_club(ch.club_id))
        else exists (
          select 1 from public.profiles p where p.id = auth.uid()
            and p.approval_status = 'aprobado' and p.deactivated_at is null
            and (p.role in ('admin','directivo')
              or (p.role = 'referente' and public.fefutin_user_can_manage_club(ch.club_id)))
        )
      end
  )
);

drop policy if exists fefutin_payments_read on public.fefutin_payments;
create policy fefutin_payments_read on public.fefutin_payments
for select to authenticated using (
  case when public.fefutin_is_operator_session() then
    exists (
      select 1 from public.fefutin_payment_items pi
      join public.fefutin_player_charges ch on ch.id = pi.charge_id
      where pi.payment_id = fefutin_payments.id
        and exists (select 1 from public.fefutin_active_operator_for_club(ch.club_id))
    )
    and not exists (
      select 1 from public.fefutin_payment_items pi
      join public.fefutin_player_charges ch on ch.id = pi.charge_id
      where pi.payment_id = fefutin_payments.id
        and not exists (select 1 from public.fefutin_active_operator_for_club(ch.club_id))
    )
  else exists (
    select 1 from public.fefutin_payment_items pi
    join public.fefutin_player_charges ch on ch.id = pi.charge_id
    join public.profiles p on p.id = auth.uid()
    where pi.payment_id = fefutin_payments.id and p.approval_status = 'aprobado'
      and p.deactivated_at is null
      and (p.role in ('admin','directivo')
        or (p.role = 'referente' and public.fefutin_user_can_manage_club(ch.club_id)))
  ) end
);
