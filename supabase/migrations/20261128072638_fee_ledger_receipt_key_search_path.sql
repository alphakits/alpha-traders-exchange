-- Pin receipt-key helper resolution without changing its body, ownership,
-- privileges, SECURITY INVOKER behavior, or IMMUTABLE classification.
ALTER FUNCTION alpha_exchange.fee_ledger_receipt_key(jsonb)
  SET search_path = '';
