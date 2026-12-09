-- ============================================================================
-- SUPER GABI — SCHEMA POSTGRESQL / SUPABASE (CONTROLE DE FIADO)
-- Banco seguro com validação de CPF, RLS, histórico imutável e RPCs atômicas
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. FUNÇÃO DE VALIDAÇÃO DE CPF (MÓDULO 11 OFICIAL)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_valid_cpf(p_cpf text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits text;
  v_sum1 integer := 0;
  v_sum2 integer := 0;
  v_check1 integer;
  v_check2 integer;
  i integer;
BEGIN
  IF p_cpf IS NULL THEN
    RETURN false;
  END IF;

  v_digits := regexp_replace(p_cpf, '\D', '', 'g');

  IF length(v_digits) <> 11 THEN
    RETURN false;
  END IF;

  IF v_digits ~ '^(\d)\1{10}$' THEN
    RETURN false;
  END IF;

  FOR i IN 1..9 LOOP
    v_sum1 := v_sum1 + substring(v_digits FROM i FOR 1)::integer * (11 - i);
  END LOOP;

  v_check1 := (v_sum1 * 10) % 11;
  IF v_check1 = 10 THEN
    v_check1 := 0;
  END IF;

  IF v_check1 <> substring(v_digits FROM 10 FOR 1)::integer THEN
    RETURN false;
  END IF;

  FOR i IN 1..10 LOOP
    v_sum2 := v_sum2 + substring(v_digits FROM i FOR 1)::integer * (12 - i);
  END LOOP;

  v_check2 := (v_sum2 * 10) % 11;
  IF v_check2 = 10 THEN
    v_check2 := 0;
  END IF;

  IF v_check2 <> substring(v_digits FROM 11 FOR 1)::integer THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

-- ============================================================================
-- 2. TABELAS PRINCIPAIS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 3),
  cpf text NOT NULL UNIQUE CHECK (cpf ~ '^\d{11}$' AND public.is_valid_cpf(cpf)),
  phone text NULL CHECK (phone IS NULL OR phone ~ '^\d{10,11}$'),
  balance_cents bigint NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  last_purchase_at timestamptz NULL,
  last_payment_at timestamptz NULL,
  last_movement_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id)
);

CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('FIADO', 'PAGAMENTO')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  balance_before_cents bigint NOT NULL CHECK (balance_before_cents >= 0),
  balance_after_cents bigint NOT NULL CHECK (balance_after_cents >= 0),
  description text NULL,
  is_settlement boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id)
);

CREATE INDEX IF NOT EXISTS customers_balance_idx ON public.customers (balance_cents);
CREATE INDEX IF NOT EXISTS customers_full_name_idx ON public.customers (full_name);
CREATE INDEX IF NOT EXISTS transactions_customer_created_idx ON public.transactions (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS transactions_created_idx ON public.transactions (created_at DESC);

-- ============================================================================
-- 3. PROTEÇÃO CONTRA EXCLUSÃO E ADULTERAÇÃO DO HISTÓRICO FINANCEIRO
-- ============================================================================

CREATE OR REPLACE FUNCTION public.block_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'O histórico financeiro não pode ser alterado ou excluído.';
END;
$$;

DROP TRIGGER IF EXISTS trg_transactions_immutable ON public.transactions;
CREATE TRIGGER trg_transactions_immutable
  BEFORE UPDATE OR DELETE ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.block_ledger_mutation();

CREATE OR REPLACE FUNCTION public.block_customer_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Cadastros de clientes não podem ser excluídos para preservar o histórico.';
END;
$$;

DROP TRIGGER IF EXISTS trg_customers_no_delete ON public.customers;
CREATE TRIGGER trg_customers_no_delete
  BEFORE DELETE ON public.customers
  FOR EACH ROW
  EXECUTE FUNCTION public.block_customer_delete();

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS) E PERMISSÕES
-- ============================================================================

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.customers FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.transactions FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.customers TO authenticated;
GRANT SELECT ON public.transactions TO authenticated;

DROP POLICY IF EXISTS customers_select_authenticated ON public.customers;
CREATE POLICY customers_select_authenticated
  ON public.customers
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS transactions_select_authenticated ON public.transactions;
CREATE POLICY transactions_select_authenticated
  ON public.transactions
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL);

-- ============================================================================
-- 5. FUNÇÕES FINANCEIRAS ATÔMICAS (RPC)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_customer(
  p_full_name text,
  p_cpf text,
  p_phone text DEFAULT NULL
)
RETURNS public.customers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_name text;
  v_cpf text;
  v_phone text;
  v_existing_name text;
  v_created public.customers;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Acesso negado. Faça login como funcionário.';
  END IF;

  v_name := trim(coalesce(p_full_name, ''));
  IF char_length(v_name) < 3 THEN
    RAISE EXCEPTION 'Nome completo obrigatório (mínimo 3 caracteres).';
  END IF;

  v_cpf := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  IF NOT public.is_valid_cpf(v_cpf) THEN
    RAISE EXCEPTION 'CPF inválido. Verifique os 11 dígitos informados.';
  END IF;

  SELECT full_name INTO v_existing_name
  FROM public.customers
  WHERE cpf = v_cpf;

  IF FOUND THEN
    RAISE EXCEPTION 'CPF já cadastrado no sistema para o cliente: %.', v_existing_name;
  END IF;

  v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '');
  IF v_phone IS NOT NULL AND v_phone !~ '^\d{10,11}$' THEN
    RAISE EXCEPTION 'Telefone inválido. Deixe em branco (opcional) ou informe DDD + número.';
  END IF;

  INSERT INTO public.customers (
    full_name,
    cpf,
    phone,
    balance_cents,
    created_at,
    created_by
  )
  VALUES (
    v_name,
    v_cpf,
    v_phone,
    0,
    now(),
    v_user_id
  )
  RETURNING * INTO v_created;

  RETURN v_created;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_fiado(
  p_customer_id uuid,
  p_amount_cents bigint,
  p_description text DEFAULT NULL
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_customer public.customers;
  v_new_balance bigint;
  v_now timestamptz := now();
  v_desc text;
  v_tx public.transactions;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Acesso negado. Faça login como funcionário.';
  END IF;

  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'O valor do fiado deve ser maior que zero.';
  END IF;

  SELECT * INTO v_customer
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente não encontrado.';
  END IF;

  v_new_balance := v_customer.balance_cents + p_amount_cents;
  v_desc := nullif(trim(coalesce(p_description, '')), '');

  UPDATE public.customers
  SET
    balance_cents = v_new_balance,
    last_purchase_at = v_now,
    last_movement_at = v_now
  WHERE id = p_customer_id;

  INSERT INTO public.transactions (
    customer_id,
    type,
    amount_cents,
    balance_before_cents,
    balance_after_cents,
    description,
    is_settlement,
    created_at,
    created_by
  )
  VALUES (
    p_customer_id,
    'FIADO',
    p_amount_cents,
    v_customer.balance_cents,
    v_new_balance,
    v_desc,
    false,
    v_now,
    v_user_id
  )
  RETURNING * INTO v_tx;

  RETURN v_tx;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_payment(
  p_customer_id uuid,
  p_amount_cents bigint,
  p_description text DEFAULT NULL
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_customer public.customers;
  v_new_balance bigint;
  v_is_settlement boolean;
  v_now timestamptz := now();
  v_desc text;
  v_tx public.transactions;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Acesso negado. Faça login como funcionário.';
  END IF;

  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'O valor do pagamento deve ser maior que zero.';
  END IF;

  SELECT * INTO v_customer
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente não encontrado.';
  END IF;

  IF v_customer.balance_cents <= 0 THEN
    RAISE EXCEPTION 'Este cliente não possui dívida em aberto.';
  END IF;

  IF p_amount_cents > v_customer.balance_cents THEN
    RAISE EXCEPTION 'O pagamento informado excede a dívida atual do cliente.';
  END IF;

  v_new_balance := v_customer.balance_cents - p_amount_cents;
  v_is_settlement := (v_new_balance = 0);
  v_desc := coalesce(
    nullif(trim(coalesce(p_description, '')), ''),
    CASE
      WHEN v_is_settlement THEN 'Quitação integral da dívida'
      ELSE 'Pagamento parcial'
    END
  );

  UPDATE public.customers
  SET
    balance_cents = v_new_balance,
    last_payment_at = v_now,
    last_movement_at = v_now
  WHERE id = p_customer_id;

  INSERT INTO public.transactions (
    customer_id,
    type,
    amount_cents,
    balance_before_cents,
    balance_after_cents,
    description,
    is_settlement,
    created_at,
    created_by
  )
  VALUES (
    p_customer_id,
    'PAGAMENTO',
    p_amount_cents,
    v_customer.balance_cents,
    v_new_balance,
    v_desc,
    v_is_settlement,
    v_now,
    v_user_id
  )
  RETURNING * INTO v_tx;

  RETURN v_tx;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_debt(
  p_customer_id uuid,
  p_description text DEFAULT 'Quitação integral da dívida'
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_customer public.customers;
  v_now timestamptz := now();
  v_desc text;
  v_tx public.transactions;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Acesso negado. Faça login como funcionário.';
  END IF;

  SELECT * INTO v_customer
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente não encontrado.';
  END IF;

  IF v_customer.balance_cents <= 0 THEN
    RAISE EXCEPTION 'Esta conta já está quitada.';
  END IF;

  v_desc := coalesce(
    nullif(trim(coalesce(p_description, '')), ''),
    'Quitação integral da dívida'
  );

  UPDATE public.customers
  SET
    balance_cents = 0,
    last_payment_at = v_now,
    last_movement_at = v_now
  WHERE id = p_customer_id;

  INSERT INTO public.transactions (
    customer_id,
    type,
    amount_cents,
    balance_before_cents,
    balance_after_cents,
    description,
    is_settlement,
    created_at,
    created_by
  )
  VALUES (
    p_customer_id,
    'PAGAMENTO',
    v_customer.balance_cents,
    v_customer.balance_cents,
    0,
    v_desc,
    true,
    v_now,
    v_user_id
  )
  RETURNING * INTO v_tx;

  RETURN v_tx;
END;
$$;

REVOKE ALL ON FUNCTION public.create_customer(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_fiado(uuid, bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.register_payment(uuid, bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.settle_debt(uuid, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_customer(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_fiado(uuid, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_payment(uuid, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_debt(uuid, text) TO authenticated;

-- ============================================================================
-- 6. REALTIME SUPABASE
-- ============================================================================

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.customers;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.transactions;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
