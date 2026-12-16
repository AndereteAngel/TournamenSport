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
DECLARE
  v_profile public.profiles%rowtype;
  v_payment public.fefutin_payments%rowtype;
  v_item_count integer;
  v_updated_count integer;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id=auth.uid() FOR SHARE;
  IF NOT FOUND OR v_profile.role NOT IN ('admin','directivo')
     OR v_profile.approval_status<>'aprobado' OR v_profile.deactivated_at IS NOT NULL THEN
    RAISE EXCEPTION 'No tenés permisos para verificar transferencias';
  END IF;
  IF p_decision NOT IN ('approve','reject') THEN RAISE EXCEPTION 'Decisión inválida'; END IF;
  SELECT * INTO v_payment FROM public.fefutin_payments WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.status<>'pending' THEN
    RAISE EXCEPTION 'La transferencia no existe o ya fue procesada';
  END IF;
  SELECT count(*) INTO v_item_count FROM public.fefutin_payment_items WHERE payment_id=p_payment_id;
  IF v_item_count=0 THEN RAISE EXCEPTION 'La transferencia no contiene fichajes'; END IF;
  IF p_decision='approve' THEN
    UPDATE public.fefutin_player_charges ch
    SET status='pagado',paid_at=now(),updated_at=now()
    FROM public.fefutin_payment_items pi
    WHERE pi.payment_id=p_payment_id AND pi.charge_id=ch.id AND ch.status='pendiente';
    GET DIAGNOSTICS v_updated_count=ROW_COUNT;
    IF v_updated_count<>v_item_count THEN
      RAISE EXCEPTION 'Los cargos cambiaron de estado. No se acreditó la transferencia';
    END IF;
    UPDATE public.fefutin_payments
    SET status='approved',paid_at=now(),updated_at=now(),
        metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object(
          'verified_by',auth.uid(),'verified_at',now(),'verification_method','admin_manual'
        )
    WHERE id=p_payment_id;
    RETURN jsonb_build_object('status','approved','updated_charges',v_updated_count);
  END IF;
  IF length(trim(coalesce(p_rejection_reason,'')))<5 THEN
    RAISE EXCEPTION 'Indicá un motivo de rechazo de al menos 5 caracteres';
  END IF;
  UPDATE public.fefutin_payments
  SET status='rejected',updated_at=now(),
      metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object(
        'rejected_by',auth.uid(),'rejected_at',now(),
        'rejection_reason',left(trim(p_rejection_reason),500)
      )
  WHERE id=p_payment_id;
  RETURN jsonb_build_object('status','rejected','updated_charges',0);
END;
$function$;
