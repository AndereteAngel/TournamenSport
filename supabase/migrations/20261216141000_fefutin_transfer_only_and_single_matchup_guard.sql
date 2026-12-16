-- FEFUTIN usa únicamente transferencias por alias; el proveedor externo deja de existir.
CREATE OR REPLACE FUNCTION public.begin_fefutin_payment(p_user_id uuid, p_charge_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_profile public.profiles%rowtype;
  v_payment_id uuid;
  v_external_reference text;
  v_total numeric(12,2);
  v_count integer;
  v_items jsonb;
BEGIN
  IF p_user_id IS NULL OR p_charge_ids IS NULL OR cardinality(p_charge_ids)<1 OR cardinality(p_charge_ids)>50 THEN
    RAISE EXCEPTION 'Seleccioná entre 1 y 50 fichajes pendientes';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_charge_ids) x)<>cardinality(p_charge_ids) THEN
    RAISE EXCEPTION 'La selección contiene cargos duplicados';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id=p_user_id FOR SHARE;
  IF NOT FOUND OR v_profile.role<>'referente' OR v_profile.approval_status<>'aprobado'
     OR v_profile.deactivated_at IS NOT NULL OR v_profile.club_id IS NULL THEN
    RAISE EXCEPTION 'Solo un referente activo y aprobado puede iniciar pagos de su club';
  END IF;
  PERFORM ch.id FROM public.fefutin_player_charges ch WHERE ch.id=ANY(p_charge_ids) ORDER BY ch.id FOR UPDATE;
  SELECT count(*),coalesce(sum(ch.amount),0) INTO v_count,v_total
  FROM public.fefutin_player_charges ch
  WHERE ch.id=ANY(p_charge_ids) AND ch.club_id=v_profile.club_id AND ch.status='pendiente';
  IF v_count<>cardinality(p_charge_ids) OR v_total<=0 THEN
    RAISE EXCEPTION 'Uno o más cargos ya no están pendientes o no pertenecen a tu club';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.fefutin_payment_items pi
    JOIN public.fefutin_payments pay ON pay.id=pi.payment_id
    WHERE pi.charge_id=ANY(p_charge_ids) AND pay.status='pending'
  ) THEN
    RAISE EXCEPTION 'Hay una transferencia pendiente para uno o más fichajes. Verificá ese movimiento antes de generar otro';
  END IF;
  v_payment_id:=gen_random_uuid();
  v_external_reference:='FEFUTIN-'||v_payment_id::text;
  INSERT INTO public.fefutin_payments(id,status,amount,currency,external_reference,payer_user_id,metadata)
  VALUES(v_payment_id,'pending',v_total,'ARS',v_external_reference,p_user_id,
         jsonb_build_object('flow','player_fichaje','charge_count',v_count,'payment_method','bank_transfer','alias','Fefutin2024'));
  INSERT INTO public.fefutin_payment_items(payment_id,charge_id,amount)
  SELECT v_payment_id,ch.id,ch.amount FROM public.fefutin_player_charges ch WHERE ch.id=ANY(p_charge_ids);
  SELECT jsonb_agg(jsonb_build_object(
    'title',left(ch.concept_name||' - '||trim(coalesce(rp.first_name,'')||' '||coalesce(rp.last_name,'')),250),
    'quantity',1,'unit_price',round(ch.amount,2)::text
  ) ORDER BY rp.last_name,rp.first_name)
  INTO v_items
  FROM public.fefutin_payment_items pi
  JOIN public.fefutin_player_charges ch ON ch.id=pi.charge_id
  LEFT JOIN public.fefutin_club_roster_players rp ON rp.id=ch.roster_player_id
  WHERE pi.payment_id=v_payment_id;
  RETURN jsonb_build_object('payment_id',v_payment_id,'external_reference',v_external_reference,
    'amount',round(v_total,2)::text,'currency','ARS','items',coalesce(v_items,'[]'::jsonb));
END;
$function$;

ALTER TABLE public.fefutin_payments DROP COLUMN IF EXISTS provider;

-- La validación robusta ya está en fefutin_matches_unique_category_matchup.
-- Retirar la validación redundante incorporada durante la auditoría.
DROP TRIGGER IF EXISTS trg_fefutin_prevent_duplicate_matchup ON public.fefutin_matches;
DROP FUNCTION IF EXISTS public.prevent_fefutin_duplicate_matchup_per_category();
