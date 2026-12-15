-- FEFUTIN: transferencias bancarias con verificación administrativa.
-- Conserva íntegros los movimientos históricos de Mercado Pago.
ALTER TABLE public.fefutin_payments
  DROP CONSTRAINT IF EXISTS fefutin_payments_provider_check;
ALTER TABLE public.fefutin_payments
  ADD CONSTRAINT fefutin_payments_provider_check
  CHECK (provider IN ('mercadopago','transfer'));

-- Crear pagos agrupados con proveedor transferencia, manteniendo validaciones
-- de referente, club, importes y cargos pendientes de la función original.
CREATE OR REPLACE FUNCTION public.begin_fefutin_payment(p_user_id uuid, p_charge_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_payment_id uuid;
  v_external_reference text;
  v_idempotency_key uuid := gen_random_uuid();
  v_total numeric(12,2);
  v_count integer;
  v_items jsonb;
begin
  if p_user_id is null or p_charge_ids is null
     or cardinality(p_charge_ids) < 1 or cardinality(p_charge_ids) > 50 then
    raise exception 'Seleccioná entre 1 y 50 fichajes pendientes';
  end if;
  if (select count(distinct x) from unnest(p_charge_ids) x) <> cardinality(p_charge_ids) then
    raise exception 'La selección contiene cargos duplicados';
  end if;
  select * into v_profile from public.profiles where id=p_user_id for share;
  if not found or v_profile.role <> 'referente'
     or v_profile.approval_status <> 'aprobado'
     or v_profile.deactivated_at is not null or v_profile.club_id is null then
    raise exception 'Solo un referente activo y aprobado puede iniciar pagos de su club';
  end if;
  perform ch.id from public.fefutin_player_charges ch
  where ch.id=any(p_charge_ids) order by ch.id for update;
  select count(*),coalesce(sum(ch.amount),0) into v_count,v_total
  from public.fefutin_player_charges ch
  where ch.id=any(p_charge_ids) and ch.club_id=v_profile.club_id and ch.status='pendiente';
  if v_count <> cardinality(p_charge_ids) or v_total <= 0 then
    raise exception 'Uno o más cargos ya no están pendientes o no pertenecen a tu club';
  end if;
  if exists (
    select 1 from public.fefutin_payment_items pi
    join public.fefutin_payments pay on pay.id=pi.payment_id
    where pi.charge_id=any(p_charge_ids) and pay.status='pending'
  ) then
    raise exception 'Hay una transferencia pendiente para uno o más fichajes. Verificá ese movimiento antes de generar otro';
  end if;
  v_payment_id:=gen_random_uuid();
  v_external_reference:='FEFUTIN-'||v_payment_id::text;
  insert into public.fefutin_payments
    (id,provider,status,amount,currency,external_reference,provider_idempotency_key,payer_user_id,metadata)
  values
    (v_payment_id,'transfer','pending',v_total,'ARS',v_external_reference,v_idempotency_key,p_user_id,
     jsonb_build_object('flow','player_fichaje','charge_count',v_count,'payment_method','bank_transfer'));
  insert into public.fefutin_payment_items(payment_id,charge_id,amount)
  select v_payment_id,ch.id,ch.amount from public.fefutin_player_charges ch where ch.id=any(p_charge_ids);
  select jsonb_agg(jsonb_build_object(
    'title',left(ch.concept_name||' - '||trim(coalesce(rp.first_name,'')||' '||coalesce(rp.last_name,'')),250),
    'quantity',1,'unit_price',round(ch.amount,2)::text
  ) order by rp.last_name,rp.first_name)
  into v_items
  from public.fefutin_payment_items pi
  join public.fefutin_player_charges ch on ch.id=pi.charge_id
  join public.fefutin_club_roster_players rp on rp.id=ch.roster_player_id
  where pi.payment_id=v_payment_id;
  return jsonb_build_object(
    'payment_id',v_payment_id,'external_reference',v_external_reference,
    'idempotency_key',v_idempotency_key,'amount',round(v_total,2)::text,
    'currency','ARS','items',coalesce(v_items,'[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.review_fefutin_transfer(
  p_payment_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_payment public.fefutin_payments%rowtype;
  v_item_count integer;
  v_updated_count integer;
begin
  select * into v_profile from public.profiles where id=auth.uid() for share;
  if not found or v_profile.role not in ('admin','directivo')
     or v_profile.approval_status <> 'aprobado' or v_profile.deactivated_at is not null then
    raise exception 'No tenés permisos para verificar transferencias';
  end if;
  if p_decision not in ('approve','reject') then
    raise exception 'Decisión inválida';
  end if;
  select * into v_payment from public.fefutin_payments
  where id=p_payment_id for update;
  if not found or v_payment.provider<>'transfer' or v_payment.status<>'pending' then
    raise exception 'La transferencia no existe o ya fue procesada';
  end if;
  select count(*) into v_item_count from public.fefutin_payment_items where payment_id=p_payment_id;
  if v_item_count=0 then raise exception 'La transferencia no contiene fichajes'; end if;
  if p_decision='approve' then
    update public.fefutin_player_charges ch
    set status='pagado',paid_at=now(),updated_at=now()
    from public.fefutin_payment_items pi
    where pi.payment_id=p_payment_id and pi.charge_id=ch.id and ch.status='pendiente';
    get diagnostics v_updated_count=row_count;
    if v_updated_count<>v_item_count then
      raise exception 'Los cargos cambiaron de estado. No se acreditó la transferencia';
    end if;
    update public.fefutin_payments
    set status='approved',paid_at=now(),updated_at=now(),
        metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object(
          'verified_by',auth.uid(),'verified_at',now(),'verification_method','admin_manual')
    where id=p_payment_id;
    return jsonb_build_object('status','approved','updated_charges',v_updated_count);
  end if;
  if length(trim(coalesce(p_rejection_reason,'')))<5 then
    raise exception 'Indicá un motivo de rechazo de al menos 5 caracteres';
  end if;
  update public.fefutin_payments
  set status='rejected',provider_status='transfer_rejected',
      provider_status_detail=left(trim(p_rejection_reason),500),updated_at=now(),
      metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object(
        'rejected_by',auth.uid(),'rejected_at',now(),'rejection_reason',left(trim(p_rejection_reason),500))
  where id=p_payment_id;
  return jsonb_build_object('status','rejected','updated_charges',0);
end;
$function$;

REVOKE ALL ON FUNCTION public.review_fefutin_transfer(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_fefutin_transfer(uuid,text,text) TO authenticated;
