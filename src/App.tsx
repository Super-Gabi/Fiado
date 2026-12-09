import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpDown,
  ArrowUpRight,
  Banknote,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Phone,
  PlusCircle,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  UserPlus,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';

// ============================================================================
// CONFIGURAÇÃO SUPABASE (APENAS CHAVE PÚBLICA ANON VIA VARIÁVEL DE AMBIENTE)
// ============================================================================

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

const supabase: SupabaseClient | null =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
      })
    : null;

// ============================================================================
// TIPAGENS
// ============================================================================

type NavView = 'dashboard' | 'clientes' | 'devedores' | 'cadastro';
type CustomerFilter = 'todos' | 'devendo' | 'quitados';
type DebtorSort = 'maior_divida' | 'menor_divida' | 'nome' | 'ultima_movimentacao';
type TransactionType = 'FIADO' | 'PAGAMENTO';

interface Customer {
  id: string;
  full_name: string;
  cpf: string;
  phone: string | null;
  balance_cents: number;
  last_purchase_at: string | null;
  last_payment_at: string | null;
  last_movement_at: string | null;
  created_at: string;
}

interface Transaction {
  id: string;
  customer_id: string;
  type: TransactionType;
  amount_cents: number;
  balance_before_cents: number;
  balance_after_cents: number;
  description: string | null;
  is_settlement: boolean;
  created_at: string;
}

interface TransactionWithCustomer extends Transaction {
  customers?: {
    full_name: string;
    cpf: string;
  } | null;
}

interface ToastMessage {
  id: number;
  type: 'success' | 'error';
  text: string;
}

// ============================================================================
// UTILITÁRIOS DE FORMATAÇÃO, CPF E HORÁRIO DE BRASÍLIA
// ============================================================================

const BRASILIA_TZ = 'America/Sao_Paulo';

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

function maskCPF(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function formatCPF(cpfDigits: string): string {
  const d = onlyDigits(cpfDigits);
  if (d.length !== 11) return cpfDigits;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function isValidCPF(value: string): boolean {
  const digits = onlyDigits(value);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let check1 = (sum * 10) % 11;
  if (check1 === 10) check1 = 0;
  if (check1 !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  let check2 = (sum * 10) % 11;
  if (check2 === 10) check2 = 0;
  if (check2 !== Number(digits[10])) return false;

  return true;
}

function maskPhone(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function formatPhone(phoneDigits: string | null): string {
  if (!phoneDigits) return 'Não informado';
  const d = onlyDigits(phoneDigits);
  if (d.length === 0) return 'Não informado';
  return maskPhone(d);
}

function formatCentsToBRL(cents: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format((cents || 0) / 100);
}

function parseMoneyToCents(raw: string): number {
  const cleaned = raw.trim().replace(/[^\d.,]/g, '');
  if (!cleaned) return 0;

  let normalized = cleaned;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts[1] && parts[1].length === 3)) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed * 100);
}

function formatBrasiliaDate(iso: string | Date | null): string {
  if (!iso) return '—';
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: BRASILIA_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function formatBrasiliaTime(iso: string | Date | null): string {
  if (!iso) return '—';
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: BRASILIA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

function formatBrasiliaDateTime(iso: string | Date | null): string {
  if (!iso) return '—';
  return `${formatBrasiliaDate(iso)} às ${formatBrasiliaTime(iso)}`;
}

function getBrasiliaDateKey(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BRASILIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function matchesCustomerSearch(customer: Customer, query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  const qNorm = normalizeSearch(q);
  const qDigits = onlyDigits(q);

  if (normalizeSearch(customer.full_name).includes(qNorm)) return true;
  if (qDigits.length > 0 && customer.cpf.includes(qDigits)) return true;
  if (qDigits.length > 0 && customer.phone && customer.phone.includes(qDigits)) return true;
  return false;
}

// ============================================================================
// COMPONENTE PRINCIPAL
// ============================================================================

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Navegação principal
  const [activeView, setActiveView] = useState<NavView>('dashboard');

  // Dados principais
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [recentTransactions, setRecentTransactions] = useState<TransactionWithCustomer[]>([]);
  const [todayReceivedCents, setTodayReceivedCents] = useState<number>(0);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);

  // Pesquisa e filtros (Clientes)
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const [customerFilter, setCustomerFilter] = useState<CustomerFilter>('todos');

  // Pesquisa e ordenação (Fiados em aberto)
  const [debtorSearch, setDebtorSearch] = useState<string>('');
  const [debtorSort, setDebtorSort] = useState<DebtorSort>('maior_divida');

  // Cadastro de cliente
  const [regName, setRegName] = useState<string>('');
  const [regCpf, setRegCpf] = useState<string>('');
  const [regPhone, setRegPhone] = useState<string>('');
  const [regError, setRegError] = useState<string | null>(null);
  const [regSubmitting, setRegSubmitting] = useState<boolean>(false);
  const [nowClock, setNowClock] = useState<Date>(() => new Date());

  // Modais operacionais
  const [fiadoModalOpen, setFiadoModalOpen] = useState<boolean>(false);
  const [fiadoCustomer, setFiadoCustomer] = useState<Customer | null>(null);
  const [fiadoCustomerQuery, setFiadoCustomerQuery] = useState<string>('');
  const [fiadoAmountRaw, setFiadoAmountRaw] = useState<string>('');
  const [fiadoDescription, setFiadoDescription] = useState<string>('');
  const [fiadoSubmitting, setFiadoSubmitting] = useState<boolean>(false);

  const [paymentModalCustomer, setPaymentModalCustomer] = useState<Customer | null>(null);
  const [paymentAmountRaw, setPaymentAmountRaw] = useState<string>('');
  const [paymentDescription, setPaymentDescription] = useState<string>('');
  const [paymentSubmitting, setPaymentSubmitting] = useState<boolean>(false);

  const [settleModalCustomer, setSettleModalCustomer] = useState<Customer | null>(null);
  const [settleSubmitting, setSettleSubmitting] = useState<boolean>(false);

  const [historyCustomer, setHistoryCustomer] = useState<Customer | null>(null);
  const [historyItems, setHistoryItems] = useState<Transaction[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);

  // Notificações Toast
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Relógio automático de Brasília para exibição no cadastro
  useEffect(() => {
    const timer = setInterval(() => {
      setNowClock(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Controle de sessão Supabase
  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }

    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session ?? null);
      setAuthLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  // Carregamento completo dos dados do banco
  const loadAllData = useCallback(async () => {
    if (!supabase || !session) return;
    setDataLoading(true);
    try {
      const [customersRes, recentTxRes, paymentsCheckRes] = await Promise.all([
        supabase
          .from('customers')
          .select(
            'id, full_name, cpf, phone, balance_cents, last_purchase_at, last_payment_at, last_movement_at, created_at'
          )
          .order('created_at', { ascending: false }),
        supabase
          .from('transactions')
          .select(
            'id, customer_id, type, amount_cents, balance_before_cents, balance_after_cents, description, is_settlement, created_at, customers(full_name, cpf)'
          )
          .order('created_at', { ascending: false })
          .limit(12),
        supabase
          .from('transactions')
          .select('amount_cents, created_at')
          .eq('type', 'PAGAMENTO')
          .gte('created_at', new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()),
      ]);

      if (customersRes.error) throw customersRes.error;
      if (recentTxRes.error) throw recentTxRes.error;
      if (paymentsCheckRes.error) throw paymentsCheckRes.error;

      const loadedCustomers = (customersRes.data ?? []) as Customer[];
      setCustomers(loadedCustomers);

      const loadedTx = (recentTxRes.data ?? []) as unknown as TransactionWithCustomer[];
      setRecentTransactions(loadedTx);

      // Soma exata do recebido hoje no horário de Brasília
      const todayKey = getBrasiliaDateKey(new Date());
      const todaySum = (paymentsCheckRes.data ?? []).reduce((acc, row) => {
        if (getBrasiliaDateKey(row.created_at) === todayKey) {
          return acc + Number(row.amount_cents || 0);
        }
        return acc;
      }, 0);
      setTodayReceivedCents(todaySum);
      setLastSyncAt(new Date());

      // Atualiza o cliente aberto no modal de histórico, se houver
      setHistoryCustomer((prev) => {
        if (!prev) return null;
        return loadedCustomers.find((c) => c.id === prev.id) ?? prev;
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao carregar dados do Supabase.';
      showToast('error', message);
    } finally {
      setDataLoading(false);
    }
  }, [session, showToast]);

  useEffect(() => {
    if (session) {
      loadAllData();
    } else {
      setCustomers([]);
      setRecentTransactions([]);
      setTodayReceivedCents(0);
    }
  }, [session, loadAllData]);

  // Atualização automática em tempo real (Realtime Supabase)
  useEffect(() => {
    if (!supabase || !session) return;

    const channel = supabase
      .channel('super-gabi-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'customers' },
        () => {
          loadAllData();
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'transactions' },
        () => {
          loadAllData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session, loadAllData]);

  // Fechar modais com ESC
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFiadoModalOpen(false);
        setPaymentModalCustomer(null);
        setSettleModalCustomer(null);
        setHistoryCustomer(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ==========================================================================
  // MÉTRICAS DO DASHBOARD E LISTAS DERIVADAS
  // ==========================================================================

  const metrics = useMemo(() => {
    const totalCustomers = customers.length;
    const debtors = customers.filter((c) => c.balance_cents > 0);
    const totalDebtors = debtors.length;
    const totalOpenCents = debtors.reduce((acc, c) => acc + c.balance_cents, 0);
    return {
      totalCustomers,
      totalDebtors,
      totalOpenCents,
      todayReceivedCents,
    };
  }, [customers, todayReceivedCents]);

  const recentRegisteredCustomers = useMemo(() => {
    return [...customers]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 6);
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    return customers
      .filter((c) => {
        if (customerFilter === 'devendo' && c.balance_cents <= 0) return false;
        if (customerFilter === 'quitados' && c.balance_cents > 0) return false;
        return matchesCustomerSearch(c, customerSearch);
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'pt-BR'));
  }, [customers, customerFilter, customerSearch]);

  const filteredDebtors = useMemo(() => {
    const list = customers
      .filter((c) => c.balance_cents > 0)
      .filter((c) => matchesCustomerSearch(c, debtorSearch));

    return [...list].sort((a, b) => {
      if (debtorSort === 'maior_divida') return b.balance_cents - a.balance_cents;
      if (debtorSort === 'menor_divida') return a.balance_cents - b.balance_cents;
      if (debtorSort === 'nome') return a.full_name.localeCompare(b.full_name, 'pt-BR');
      const timeA = a.last_movement_at ? new Date(a.last_movement_at).getTime() : 0;
      const timeB = b.last_movement_at ? new Date(b.last_movement_at).getTime() : 0;
      return timeB - timeA;
    });
  }, [customers, debtorSearch, debtorSort]);

  const fiadoCustomerSuggestions = useMemo(() => {
    const list = customers.filter((c) => matchesCustomerSearch(c, fiadoCustomerQuery));
    return list.sort((a, b) => a.full_name.localeCompare(b.full_name, 'pt-BR')).slice(0, 12);
  }, [customers, fiadoCustomerQuery]);

  // ==========================================================================
  // AÇÕES DO SISTEMA
  // ==========================================================================

  const openHistoryModal = useCallback(
    async (customer: Customer) => {
      if (!supabase) return;
      setHistoryCustomer(customer);
      setHistoryItems([]);
      setHistoryLoading(true);
      try {
        const { data, error } = await supabase
          .from('transactions')
          .select(
            'id, customer_id, type, amount_cents, balance_before_cents, balance_after_cents, description, is_settlement, created_at'
          )
          .eq('customer_id', customer.id)
          .order('created_at', { ascending: false });

        if (error) throw error;
        setHistoryItems((data ?? []) as Transaction[]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao carregar histórico.';
        showToast('error', msg);
      } finally {
        setHistoryLoading(false);
      }
    },
    [showToast]
  );

  const openFiadoModal = useCallback((preselected?: Customer | null) => {
    setFiadoCustomer(preselected ?? null);
    setFiadoCustomerQuery('');
    setFiadoAmountRaw('');
    setFiadoDescription('');
    setFiadoModalOpen(true);
  }, []);

  const openPaymentModal = useCallback((customer: Customer) => {
    setPaymentModalCustomer(customer);
    setPaymentAmountRaw('');
    setPaymentDescription('');
  }, []);

  const handleRegisterCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setRegError(null);

    const trimmedName = regName.trim();
    const cpfDigits = onlyDigits(regCpf);
    const phoneDigits = onlyDigits(regPhone);

    if (trimmedName.length < 3) {
      setRegError('Informe o nome completo do cliente (mínimo 3 caracteres).');
      return;
    }

    if (!isValidCPF(cpfDigits)) {
      setRegError('CPF inválido. Verifique os 11 dígitos informados.');
      return;
    }

    const duplicate = customers.find((c) => c.cpf === cpfDigits);
    if (duplicate) {
      setRegError(`CPF já cadastrado para o cliente: ${duplicate.full_name}.`);
      return;
    }

    if (phoneDigits.length > 0 && (phoneDigits.length < 10 || phoneDigits.length > 11)) {
      setRegError('Telefone inválido. Deixe em branco (opcional) ou informe DDD + número.');
      return;
    }

    setRegSubmitting(true);
    try {
      const { error } = await supabase.rpc('create_customer', {
        p_full_name: trimmedName,
        p_cpf: cpfDigits,
        p_phone: phoneDigits.length > 0 ? phoneDigits : null,
      });

      if (error) {
        if (error.message.toLowerCase().includes('cpf') && error.message.toLowerCase().includes('cadastrado')) {
          setRegError('Este CPF já está cadastrado no sistema.');
          return;
        }
        throw error;
      }

      showToast('success', `Cliente "${trimmedName}" cadastrado com sucesso.`);
      setRegName('');
      setRegCpf('');
      setRegPhone('');
      await loadAllData();
      setActiveView('clientes');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível cadastrar o cliente.';
      setRegError(msg);
      showToast('error', msg);
    } finally {
      setRegSubmitting(false);
    }
  };

  const handleAddFiado = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;

    if (!fiadoCustomer) {
      showToast('error', 'Selecione um cliente para lançar o fiado.');
      return;
    }

    const amountCents = parseMoneyToCents(fiadoAmountRaw);
    if (amountCents <= 0) {
      showToast('error', 'Informe um valor de compra válido maior que R$ 0,00.');
      return;
    }

    setFiadoSubmitting(true);
    try {
      const { error } = await supabase.rpc('add_fiado', {
        p_customer_id: fiadoCustomer.id,
        p_amount_cents: amountCents,
        p_description: fiadoDescription.trim() || null,
      });

      if (error) throw error;

      const updatedBalance = fiadoCustomer.balance_cents + amountCents;
      showToast(
        'success',
        `Fiado de ${formatCentsToBRL(amountCents)} lançado para ${fiadoCustomer.full_name}. Novo saldo: ${formatCentsToBRL(updatedBalance)}.`
      );
      const targetHistoryId = historyCustomer?.id;
      setFiadoModalOpen(false);
      await loadAllData();

      if (targetHistoryId && targetHistoryId === fiadoCustomer.id) {
        const refreshed = customers.find((c) => c.id === targetHistoryId) ?? fiadoCustomer;
        await openHistoryModal({ ...refreshed, balance_cents: updatedBalance });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao registrar fiado.';
      showToast('error', msg);
    } finally {
      setFiadoSubmitting(false);
    }
  };

  const handleRegisterPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !paymentModalCustomer) return;

    const amountCents = parseMoneyToCents(paymentAmountRaw);
    if (amountCents <= 0) {
      showToast('error', 'Informe um valor de pagamento válido maior que R$ 0,00.');
      return;
    }

    if (amountCents > paymentModalCustomer.balance_cents) {
      showToast(
        'error',
        `O pagamento não pode ser maior que a dívida atual (${formatCentsToBRL(paymentModalCustomer.balance_cents)}).`
      );
      return;
    }

    setPaymentSubmitting(true);
    try {
      const { error } = await supabase.rpc('register_payment', {
        p_customer_id: paymentModalCustomer.id,
        p_amount_cents: amountCents,
        p_description: paymentDescription.trim() || null,
      });

      if (error) throw error;

      const remaining = paymentModalCustomer.balance_cents - amountCents;
      showToast(
        'success',
        remaining === 0
          ? `Pagamento integral recebido! Conta de ${paymentModalCustomer.full_name} QUITADA.`
          : `Pagamento de ${formatCentsToBRL(amountCents)} registrado. Saldo restante: ${formatCentsToBRL(remaining)}.`
      );

      const targetCustomer = paymentModalCustomer;
      const targetHistoryId = historyCustomer?.id;
      setPaymentModalCustomer(null);
      await loadAllData();

      if (targetHistoryId && targetHistoryId === targetCustomer.id) {
        await openHistoryModal({ ...targetCustomer, balance_cents: remaining });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao registrar pagamento.';
      showToast('error', msg);
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const handleConfirmSettleDebt = async () => {
    if (!supabase || !settleModalCustomer) return;
    setSettleSubmitting(true);
    try {
      const { error } = await supabase.rpc('settle_debt', {
        p_customer_id: settleModalCustomer.id,
        p_description: 'Quitação integral da dívida',
      });

      if (error) throw error;

      showToast(
        'success',
        `Dívida de ${settleModalCustomer.full_name} quitada com sucesso! Situação atual: QUITADO.`
      );
      const targetCustomer = settleModalCustomer;
      const targetHistoryId = historyCustomer?.id;
      setSettleModalCustomer(null);
      await loadAllData();

      if (targetHistoryId && targetHistoryId === targetCustomer.id) {
        await openHistoryModal({ ...targetCustomer, balance_cents: 0 });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao quitar dívida.';
      showToast('error', msg);
    } finally {
      setSettleSubmitting(false);
    }
  };

  const handleLogout = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setActiveView('dashboard');
  };

  // ==========================================================================
  // RENDER: AMBIENTE SEM VARIÁVEIS DE CONFIGURAÇÃO
  // ==========================================================================

  if (!supabase) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <div className="brand-lockup">
            <div className="brand-mark">SG</div>
            <div>
              <h1>Super Gabi</h1>
              <p>Controle Profissional de Fiado</p>
            </div>
          </div>
          <div className="alert-box alert-error">
            <AlertCircle size={20} />
            <div>
              <strong>Configuração do Supabase pendente</strong>
              <p>
                Defina as variáveis de ambiente públicas <code>VITE_SUPABASE_URL</code> e{' '}
                <code>VITE_SUPABASE_ANON_KEY</code> para conectar o sistema ao banco de dados.
                Nunca utilize chaves secretas (<code>service_role</code>) no frontend.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // RENDER: CARREGAMENTO INICIAL
  // ==========================================================================

  if (authLoading) {
    return (
      <div className="auth-shell">
        <div className="loading-panel">
          <div className="spinner" />
          <span>Carregando Super Gabi...</span>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // RENDER: TELA DE LOGIN DE FUNCIONÁRIOS
  // ==========================================================================

  if (!session) {
    return <LoginScreen supabase={supabase} onNotify={showToast} toasts={toasts} onDismissToast={dismissToast} />;
  }

  // ==========================================================================
  // RENDER: SISTEMA PRINCIPAL
  // ==========================================================================

  const fiadoParsedCents = parseMoneyToCents(fiadoAmountRaw);
  const paymentParsedCents = parseMoneyToCents(paymentAmountRaw);

  const historySummary = historyItems.reduce(
    (acc, item) => {
      if (item.type === 'FIADO') acc.totalFiado += item.amount_cents;
      else acc.totalPaid += item.amount_cents;
      return acc;
    },
    { totalFiado: 0, totalPaid: 0 }
  );

  return (
    <div className="app-shell">
      {/* Overlay mobile */}
      {mobileMenuOpen && (
        <div className="sidebar-backdrop" onClick={() => setMobileMenuOpen(false)} />
      )}

      {/* Barra lateral */}
      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <div className="brand-lockup">
            <div className="brand-mark">SG</div>
            <div>
              <span className="brand-title">Super Gabi</span>
              <span className="brand-sub">Controle de Fiado</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn mobile-only"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Fechar menu"
          >
            <X size={20} />
          </button>
        </div>

        <div className="sidebar-cta">
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={() => {
              setMobileMenuOpen(false);
              openFiadoModal(null);
            }}
          >
            <PlusCircle size={18} />
            <span>Adicionar fiado</span>
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Navegação principal">
          <button
            type="button"
            className={`nav-item ${activeView === 'dashboard' ? 'active' : ''}`}
            onClick={() => {
              setActiveView('dashboard');
              setMobileMenuOpen(false);
            }}
          >
            <LayoutDashboard size={18} />
            <span>Dashboard</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeView === 'clientes' ? 'active' : ''}`}
            onClick={() => {
              setActiveView('clientes');
              setMobileMenuOpen(false);
            }}
          >
            <Users size={18} />
            <span>Clientes e Pesquisa</span>
            <span className="nav-badge">{customers.length}</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeView === 'devedores' ? 'active' : ''}`}
            onClick={() => {
              setActiveView('devedores');
              setMobileMenuOpen(false);
            }}
          >
            <AlertCircle size={18} />
            <span>Fiados em aberto</span>
            <span className="nav-badge badge-danger">{metrics.totalDebtors}</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeView === 'cadastro' ? 'active' : ''}`}
            onClick={() => {
              setActiveView('cadastro');
              setMobileMenuOpen(false);
            }}
          >
            <UserPlus size={18} />
            <span>Cadastrar cliente</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="user-box">
            <div className="user-avatar">
              {(session.user.email?.[0] ?? 'F').toUpperCase()}
            </div>
            <div className="user-meta">
              <span className="user-role">Funcionário conectado</span>
              <span className="user-email" title={session.user.email ?? ''}>
                {session.user.email}
              </span>
            </div>
          </div>
          <button type="button" className="btn btn-outline btn-full" onClick={handleLogout}>
            <LogOut size={16} />
            <span>Sair do sistema</span>
          </button>
        </div>
      </aside>

      {/* Conteúdo principal */}
      <div className="main-wrapper">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu"
            >
              <Menu size={22} />
            </button>
            <div>
              <h2 className="page-title">
                {activeView === 'dashboard' && 'Visão Geral — Fiado'}
                {activeView === 'clientes' && 'Clientes e Pesquisa Rápida'}
                {activeView === 'devedores' && 'Fiados em Aberto'}
                {activeView === 'cadastro' && 'Cadastro de Cliente'}
              </h2>
              <p className="page-subtitle">
                Mercado Super Gabi • Horário de Brasília:{' '}
                {formatBrasiliaDate(nowClock)} — {formatBrasiliaTime(nowClock)}
              </p>
            </div>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={loadAllData}
              disabled={dataLoading}
              title={
                lastSyncAt
                  ? `Última atualização: ${formatBrasiliaTime(lastSyncAt)}`
                  : 'Atualizar dados'
              }
            >
              <RefreshCw size={16} className={dataLoading ? 'spin' : ''} />
              <span className="hide-sm">Atualizar</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary hide-sm"
              onClick={() => setActiveView('cadastro')}
            >
              <UserPlus size={16} />
              <span>Novo cliente</span>
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openFiadoModal(null)}
            >
              <PlusCircle size={16} />
              <span>Adicionar fiado</span>
            </button>
          </div>
        </header>

        <main className="main-content">
          {/* ================================================================
              1. DASHBOARD
             ================================================================ */}
          {activeView === 'dashboard' && (
            <div className="stack-lg">
              <section className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-top">
                    <span className="kpi-label">Clientes cadastrados</span>
                    <div className="kpi-icon neutral">
                      <Users size={18} />
                    </div>
                  </div>
                  <strong className="kpi-value">{metrics.totalCustomers}</strong>
                  <span className="kpi-foot">Cadastros permanentes no sistema</span>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span className="kpi-label">Clientes devendo</span>
                    <div className="kpi-icon danger">
                      <AlertCircle size={18} />
                    </div>
                  </div>
                  <strong className="kpi-value text-danger">{metrics.totalDebtors}</strong>
                  <span className="kpi-foot">Contas com saldo em aberto</span>
                </div>

                <div className="kpi-card kpi-highlight">
                  <div className="kpi-top">
                    <span className="kpi-label">Valor total em aberto</span>
                    <div className="kpi-icon red-solid">
                      <Wallet size={18} />
                    </div>
                  </div>
                  <strong className="kpi-value">{formatCentsToBRL(metrics.totalOpenCents)}</strong>
                  <span className="kpi-foot">Total a receber de fiados</span>
                </div>

                <div className="kpi-card">
                  <div className="kpi-top">
                    <span className="kpi-label">Total recebido no dia</span>
                    <div className="kpi-icon success">
                      <Banknote size={18} />
                    </div>
                  </div>
                  <strong className="kpi-value text-success">
                    {formatCentsToBRL(metrics.todayReceivedCents)}
                  </strong>
                  <span className="kpi-foot">Pagamentos e quitações de hoje</span>
                </div>
              </section>

              <section className="dashboard-grid">
                {/* Últimas movimentações */}
                <div className="panel">
                  <div className="panel-header">
                    <div>
                      <h3>Últimas movimentações</h3>
                      <p>Compras fiadas e pagamentos registrados recentemente</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setActiveView('clientes')}
                    >
                      Ver clientes
                    </button>
                  </div>

                  {recentTransactions.length === 0 ? (
                    <div className="empty-state">
                      <Receipt size={28} />
                      <p>Nenhuma movimentação financeira registrada até o momento.</p>
                    </div>
                  ) : (
                    <div className="table-scroll">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Cliente</th>
                            <th>Tipo</th>
                            <th>Data / Hora</th>
                            <th className="text-right">Valor</th>
                            <th className="text-right">Saldo após</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recentTransactions.map((tx) => (
                            <tr key={tx.id}>
                              <td>
                                <div className="cell-primary">
                                  {tx.customers?.full_name ?? 'Cliente'}
                                </div>
                                <div className="cell-secondary">
                                  {tx.description ||
                                    (tx.type === 'FIADO' ? 'Compra fiada' : 'Pagamento')}
                                </div>
                              </td>
                              <td>
                                {tx.type === 'FIADO' ? (
                                  <span className="badge badge-danger-soft">
                                    <ArrowUpRight size={13} />
                                    Fiado
                                  </span>
                                ) : (
                                  <span className="badge badge-success-soft">
                                    <ArrowDownLeft size={13} />
                                    Pagamento
                                  </span>
                                )}
                              </td>
                              <td>
                                <div className="cell-primary">
                                  {formatBrasiliaDate(tx.created_at)}
                                </div>
                                <div className="cell-secondary">
                                  {formatBrasiliaTime(tx.created_at)}
                                </div>
                              </td>
                              <td
                                className={`text-right font-mono ${
                                  tx.type === 'FIADO' ? 'text-danger' : 'text-success'
                                }`}
                              >
                                {tx.type === 'FIADO' ? '+' : '-'}{' '}
                                {formatCentsToBRL(tx.amount_cents)}
                              </td>
                              <td className="text-right font-mono">
                                {formatCentsToBRL(tx.balance_after_cents)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Clientes recentemente cadastrados */}
                <div className="panel">
                  <div className="panel-header">
                    <div>
                      <h3>Clientes recentes</h3>
                      <p>Últimos cadastros realizados no caixa</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setActiveView('cadastro')}
                    >
                      Cadastrar
                    </button>
                  </div>

                  {recentRegisteredCustomers.length === 0 ? (
                    <div className="empty-state">
                      <UserPlus size={28} />
                      <p>Nenhum cliente cadastrado ainda.</p>
                    </div>
                  ) : (
                    <div className="recent-list">
                      {recentRegisteredCustomers.map((customer) => (
                        <div key={customer.id} className="recent-item">
                          <div className="recent-item-main">
                            <strong>{customer.full_name}</strong>
                            <span>
                              CPF: {formatCPF(customer.cpf)} •{' '}
                              {formatBrasiliaDate(customer.created_at)} às{' '}
                              {formatBrasiliaTime(customer.created_at)}
                            </span>
                          </div>
                          <div className="recent-item-right">
                            <span
                              className={`status-pill ${
                                customer.balance_cents > 0 ? 'status-debt' : 'status-paid'
                              }`}
                            >
                              {customer.balance_cents > 0
                                ? formatCentsToBRL(customer.balance_cents)
                                : 'QUITADO'}
                            </span>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs"
                              onClick={() => openHistoryModal(customer)}
                            >
                              Histórico
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* ================================================================
              2. CLIENTES E PESQUISA INSTANTÂNEA
             ================================================================ */}
          {activeView === 'clientes' && (
            <div className="stack-md">
              <div className="panel toolbar-panel">
                <div className="search-box">
                  <Search size={18} className="search-icon" />
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="Pesquisar rápido por nome completo, parte do nome, CPF ou telefone..."
                    autoFocus
                  />
                  {customerSearch && (
                    <button
                      type="button"
                      className="clear-input"
                      onClick={() => setCustomerSearch('')}
                      aria-label="Limpar pesquisa"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>

                <div className="filter-group" role="group" aria-label="Filtrar clientes">
                  <button
                    type="button"
                    className={`filter-btn ${customerFilter === 'todos' ? 'active' : ''}`}
                    onClick={() => setCustomerFilter('todos')}
                  >
                    Todos ({customers.length})
                  </button>
                  <button
                    type="button"
                    className={`filter-btn ${customerFilter === 'devendo' ? 'active' : ''}`}
                    onClick={() => setCustomerFilter('devendo')}
                  >
                    Devendo ({metrics.totalDebtors})
                  </button>
                  <button
                    type="button"
                    className={`filter-btn ${customerFilter === 'quitados' ? 'active' : ''}`}
                    onClick={() => setCustomerFilter('quitados')}
                  >
                    Quitados ({customers.length - metrics.totalDebtors})
                  </button>
                </div>
              </div>

              <div className="panel">
                {filteredCustomers.length === 0 ? (
                  <div className="empty-state">
                    <Users size={30} />
                    <p>
                      {customers.length === 0
                        ? 'Nenhum cliente cadastrado até o momento.'
                        : 'Nenhum cliente encontrado para o filtro ou pesquisa informada.'}
                    </p>
                    {customers.length === 0 && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => setActiveView('cadastro')}
                      >
                        <UserPlus size={16} />
                        <span>Cadastrar primeiro cliente</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Cliente</th>
                          <th>CPF / Telefone</th>
                          <th>Cadastro (Brasília)</th>
                          <th>Situação</th>
                          <th className="text-right">Saldo devedor</th>
                          <th className="text-right">Ações no caixa</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredCustomers.map((customer) => {
                          const hasDebt = customer.balance_cents > 0;
                          return (
                            <tr key={customer.id}>
                              <td>
                                <div className="cell-primary">{customer.full_name}</div>
                              </td>
                              <td>
                                <div className="cell-primary font-mono">
                                  {formatCPF(customer.cpf)}
                                </div>
                                <div className="cell-secondary">
                                  {formatPhone(customer.phone)}
                                </div>
                              </td>
                              <td>
                                <div className="cell-primary">
                                  {formatBrasiliaDate(customer.created_at)}
                                </div>
                                <div className="cell-secondary">
                                  {formatBrasiliaTime(customer.created_at)}
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`status-pill ${
                                    hasDebt ? 'status-debt' : 'status-paid'
                                  }`}
                                >
                                  {hasDebt ? 'DEVENDO' : 'QUITADO'}
                                </span>
                              </td>
                              <td
                                className={`text-right font-mono bold ${
                                  hasDebt ? 'text-danger' : 'text-success'
                                }`}
                              >
                                {formatCentsToBRL(customer.balance_cents)}
                              </td>
                              <td>
                                <div className="row-actions">
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-xs"
                                    onClick={() => openFiadoModal(customer)}
                                  >
                                    <PlusCircle size={14} />
                                    <span>Adicionar fiado</span>
                                  </button>

                                  {hasDebt && (
                                    <>
                                      <button
                                        type="button"
                                        className="btn btn-secondary btn-xs"
                                        onClick={() => openPaymentModal(customer)}
                                      >
                                        <Banknote size={14} />
                                        <span>Registrar pagamento</span>
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-success btn-xs"
                                        onClick={() => setSettleModalCustomer(customer)}
                                      >
                                        <Check size={14} />
                                        <span>Quitar dívida</span>
                                      </button>
                                    </>
                                  )}

                                  <button
                                    type="button"
                                    className="btn btn-outline btn-xs"
                                    onClick={() => openHistoryModal(customer)}
                                  >
                                    <History size={14} />
                                    <span>Histórico</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================
              3. FIADOS EM ABERTO (APENAS DEVEDORES)
             ================================================================ */}
          {activeView === 'devedores' && (
            <div className="stack-md">
              <div className="panel toolbar-panel">
                <div className="search-box">
                  <Search size={18} className="search-icon" />
                  <input
                    type="text"
                    value={debtorSearch}
                    onChange={(e) => setDebtorSearch(e.target.value)}
                    placeholder="Pesquisar devedor por nome, CPF ou telefone..."
                  />
                  {debtorSearch && (
                    <button
                      type="button"
                      className="clear-input"
                      onClick={() => setDebtorSearch('')}
                      aria-label="Limpar pesquisa"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>

                <div className="sort-control">
                  <ArrowUpDown size={16} />
                  <label htmlFor="debtor-sort">Ordenar:</label>
                  <select
                    id="debtor-sort"
                    value={debtorSort}
                    onChange={(e) => setDebtorSort(e.target.value as DebtorSort)}
                  >
                    <option value="maior_divida">Maior dívida</option>
                    <option value="menor_divida">Menor dívida</option>
                    <option value="nome">Nome (A–Z)</option>
                    <option value="ultima_movimentacao">Última movimentação</option>
                  </select>
                </div>
              </div>

              <div className="summary-strip">
                <span>
                  Devedores listados: <strong>{filteredDebtors.length}</strong>
                </span>
                <span>
                  Total em aberto nesta lista:{' '}
                  <strong className="text-danger">
                    {formatCentsToBRL(
                      filteredDebtors.reduce((acc, c) => acc + c.balance_cents, 0)
                    )}
                  </strong>
                </span>
              </div>

              <div className="panel">
                {filteredDebtors.length === 0 ? (
                  <div className="empty-state">
                    <CheckCircle2 size={32} className="text-success" />
                    <p>
                      {metrics.totalDebtors === 0
                        ? 'Nenhum cliente com fiado em aberto no momento.'
                        : 'Nenhum devedor encontrado para a busca digitada.'}
                    </p>
                  </div>
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Nome</th>
                          <th>CPF</th>
                          <th>Última compra</th>
                          <th>Último pagamento</th>
                          <th>Situação</th>
                          <th className="text-right">Total devido</th>
                          <th className="text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredDebtors.map((customer) => (
                          <tr key={customer.id}>
                            <td>
                              <div className="cell-primary">{customer.full_name}</div>
                              {customer.phone && (
                                <div className="cell-secondary">
                                  {formatPhone(customer.phone)}
                                </div>
                              )}
                            </td>
                            <td className="font-mono">{formatCPF(customer.cpf)}</td>
                            <td>
                              {customer.last_purchase_at ? (
                                <>
                                  <div className="cell-primary">
                                    {formatBrasiliaDate(customer.last_purchase_at)}
                                  </div>
                                  <div className="cell-secondary">
                                    {formatBrasiliaTime(customer.last_purchase_at)}
                                  </div>
                                </>
                              ) : (
                                <span className="cell-secondary">—</span>
                              )}
                            </td>
                            <td>
                              {customer.last_payment_at ? (
                                <>
                                  <div className="cell-primary">
                                    {formatBrasiliaDate(customer.last_payment_at)}
                                  </div>
                                  <div className="cell-secondary">
                                    {formatBrasiliaTime(customer.last_payment_at)}
                                  </div>
                                </>
                              ) : (
                                <span className="cell-secondary">Sem pagamento</span>
                              )}
                            </td>
                            <td>
                              <span className="status-pill status-debt">DEVENDO</span>
                            </td>
                            <td className="text-right font-mono bold text-danger">
                              {formatCentsToBRL(customer.balance_cents)}
                            </td>
                            <td>
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="btn btn-primary btn-xs"
                                  onClick={() => openFiadoModal(customer)}
                                >
                                  <PlusCircle size={14} />
                                  <span>Adicionar fiado</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-xs"
                                  onClick={() => openPaymentModal(customer)}
                                >
                                  <Banknote size={14} />
                                  <span>Registrar pagamento</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-success btn-xs"
                                  onClick={() => setSettleModalCustomer(customer)}
                                >
                                  <Check size={14} />
                                  <span>Quitar dívida</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline btn-xs"
                                  onClick={() => openHistoryModal(customer)}
                                >
                                  <History size={14} />
                                  <span>Histórico</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================
              4. CADASTRO DE CLIENTES
             ================================================================ */}
          {activeView === 'cadastro' && (
            <div className="form-page-container">
              <div className="panel form-panel">
                <div className="panel-header">
                  <div>
                    <h3>Novo Cadastro de Cliente</h3>
                    <p>
                      Preencha os dados abaixo. CPF é obrigatório e único. Telefone é opcional.
                    </p>
                  </div>
                </div>

                {regError && (
                  <div className="alert-box alert-error">
                    <XCircle size={18} />
                    <span>{regError}</span>
                  </div>
                )}

                <form onSubmit={handleRegisterCustomer} className="form-stack">
                  <div className="form-field">
                    <label htmlFor="reg-name">
                      Nome completo <span className="required">*</span>
                    </label>
                    <input
                      id="reg-name"
                      type="text"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="Ex.: Maria Aparecida da Silva"
                      required
                      maxLength={120}
                    />
                  </div>

                  <div className="form-row-2">
                    <div className="form-field">
                      <label htmlFor="reg-cpf">
                        CPF <span className="required">*</span>
                      </label>
                      <input
                        id="reg-cpf"
                        type="text"
                        inputMode="numeric"
                        value={regCpf}
                        onChange={(e) => setRegCpf(maskCPF(e.target.value))}
                        placeholder="000.000.000-00"
                        required
                        maxLength={14}
                      />
                      {onlyDigits(regCpf).length === 11 && (
                        <span
                          className={`field-hint ${
                            isValidCPF(regCpf) ? 'hint-ok' : 'hint-error'
                          }`}
                        >
                          {isValidCPF(regCpf)
                            ? 'CPF válido'
                            : 'CPF inválido — confira os números'}
                        </span>
                      )}
                    </div>

                    <div className="form-field">
                      <label htmlFor="reg-phone">
                        Telefone <span className="optional">(opcional)</span>
                      </label>
                      <div className="input-with-icon">
                        <Phone size={16} />
                        <input
                          id="reg-phone"
                          type="text"
                          inputMode="numeric"
                          value={regPhone}
                          onChange={(e) => setRegPhone(maskPhone(e.target.value))}
                          placeholder="(00) 00000-0000"
                          maxLength={15}
                        />
                      </div>
                      <span className="field-hint">Não obrigatório para concluir o cadastro.</span>
                    </div>
                  </div>

                  <div className="auto-timestamp-box">
                    <Clock size={18} />
                    <div>
                      <strong>Data e hora de cadastro automáticas (Horário de Brasília)</strong>
                      <div className="timestamp-values">
                        <span>Data: {formatBrasiliaDate(nowClock)}</span>
                        <span>Hora: {formatBrasiliaTime(nowClock)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="form-actions">
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => {
                        setRegName('');
                        setRegCpf('');
                        setRegPhone('');
                        setRegError(null);
                      }}
                    >
                      Limpar campos
                    </button>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={regSubmitting}
                    >
                      <UserPlus size={17} />
                      <span>{regSubmitting ? 'Salvando...' : 'Cadastrar cliente'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ====================================================================
          MODAL: ADICIONAR FIADO
         ==================================================================== */}
      {fiadoModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => !fiadoSubmitting && setFiadoModalOpen(false)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Adicionar fiado</h3>
                <p>Lançamento de compra na conta do cliente</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFiadoModalOpen(false)}
                aria-label="Fechar modal"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleAddFiado} className="modal-body form-stack">
              {!fiadoCustomer ? (
                <div className="form-field">
                  <label htmlFor="fiado-search">1. Pesquisar e selecionar cliente</label>
                  <div className="search-box compact">
                    <Search size={16} className="search-icon" />
                    <input
                      id="fiado-search"
                      type="text"
                      value={fiadoCustomerQuery}
                      onChange={(e) => setFiadoCustomerQuery(e.target.value)}
                      placeholder="Digite nome, CPF ou telefone do cliente..."
                      autoFocus
                    />
                  </div>

                  <div className="picker-list">
                    {fiadoCustomerSuggestions.length === 0 ? (
                      <div className="picker-empty">
                        Nenhum cliente encontrado. Cadastre o cliente antes de lançar fiado.
                      </div>
                    ) : (
                      fiadoCustomerSuggestions.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className="picker-item"
                          onClick={() => setFiadoCustomer(c)}
                        >
                          <div>
                            <strong>{c.full_name}</strong>
                            <span>CPF: {formatCPF(c.cpf)}</span>
                          </div>
                          <span
                            className={`font-mono ${
                              c.balance_cents > 0 ? 'text-danger' : 'text-success'
                            }`}
                          >
                            {formatCentsToBRL(c.balance_cents)}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="selected-customer-card">
                    <div>
                      <span className="eyebrow">Cliente selecionado</span>
                      <strong>{fiadoCustomer.full_name}</strong>
                      <span>
                        CPF: {formatCPF(fiadoCustomer.cpf)}
                        {fiadoCustomer.phone ? ` • ${formatPhone(fiadoCustomer.phone)}` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-outline btn-xs"
                      onClick={() => setFiadoCustomer(null)}
                    >
                      Trocar cliente
                    </button>
                  </div>

                  <div className="form-field">
                    <label htmlFor="fiado-amount">
                      Valor da compra (R$) <span className="required">*</span>
                    </label>
                    <input
                      id="fiado-amount"
                      type="text"
                      inputMode="decimal"
                      value={fiadoAmountRaw}
                      onChange={(e) => setFiadoAmountRaw(e.target.value)}
                      placeholder="Ex.: 20,00"
                      autoFocus
                      required
                    />
                  </div>

                  <div className="form-field">
                    <label htmlFor="fiado-desc">
                      Descrição <span className="optional">(opcional)</span>
                    </label>
                    <input
                      id="fiado-desc"
                      type="text"
                      value={fiadoDescription}
                      onChange={(e) => setFiadoDescription(e.target.value)}
                      placeholder="Ex.: Compras de mercearia, açougue, etc."
                      maxLength={160}
                    />
                  </div>

                  <div className="calc-summary">
                    <div className="calc-row">
                      <span>Dívida anterior:</span>
                      <strong className="font-mono">
                        {formatCentsToBRL(fiadoCustomer.balance_cents)}
                      </strong>
                    </div>
                    <div className="calc-row">
                      <span>Nova compra:</span>
                      <strong className="font-mono text-danger">
                        + {formatCentsToBRL(fiadoParsedCents)}
                      </strong>
                    </div>
                    <div className="calc-divider" />
                    <div className="calc-row total">
                      <span>Novo saldo devedor:</span>
                      <strong className="font-mono">
                        {formatCentsToBRL(fiadoCustomer.balance_cents + fiadoParsedCents)}
                      </strong>
                    </div>
                  </div>
                </>
              )}

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setFiadoModalOpen(false)}
                  disabled={fiadoSubmitting}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!fiadoCustomer || fiadoParsedCents <= 0 || fiadoSubmitting}
                >
                  <PlusCircle size={16} />
                  <span>{fiadoSubmitting ? 'Salvando...' : 'Salvar fiado'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ====================================================================
          MODAL: REGISTRAR PAGAMENTO PARCIAL
         ==================================================================== */}
      {paymentModalCustomer && (
        <div
          className="modal-backdrop"
          onClick={() => !paymentSubmitting && setPaymentModalCustomer(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Registrar pagamento</h3>
                <p>Abatimento parcial ou pagamento de valor recebido</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPaymentModalCustomer(null)}
                aria-label="Fechar modal"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleRegisterPayment} className="modal-body form-stack">
              <div className="selected-customer-card">
                <div>
                  <span className="eyebrow">Cliente</span>
                  <strong>{paymentModalCustomer.full_name}</strong>
                  <span>CPF: {formatCPF(paymentModalCustomer.cpf)}</span>
                </div>
                <div className="debt-tag">
                  <span>Dívida atual</span>
                  <strong>{formatCentsToBRL(paymentModalCustomer.balance_cents)}</strong>
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="payment-amount">
                  Valor recebido (R$) <span className="required">*</span>
                </label>
                <input
                  id="payment-amount"
                  type="text"
                  inputMode="decimal"
                  value={paymentAmountRaw}
                  onChange={(e) => setPaymentAmountRaw(e.target.value)}
                  placeholder="Ex.: 40,00"
                  autoFocus
                  required
                />
                {paymentParsedCents > paymentModalCustomer.balance_cents && (
                  <span className="field-hint hint-error">
                    O valor digitado excede a dívida atual de{' '}
                    {formatCentsToBRL(paymentModalCustomer.balance_cents)}.
                  </span>
                )}
              </div>

              <div className="form-field">
                <label htmlFor="payment-desc">
                  Observação <span className="optional">(opcional)</span>
                </label>
                <input
                  id="payment-desc"
                  type="text"
                  value={paymentDescription}
                  onChange={(e) => setPaymentDescription(e.target.value)}
                  placeholder="Ex.: Pagamento em dinheiro / PIX no caixa"
                  maxLength={160}
                />
              </div>

              <div className="calc-summary">
                <div className="calc-row">
                  <span>Dívida atual:</span>
                  <strong className="font-mono">
                    {formatCentsToBRL(paymentModalCustomer.balance_cents)}
                  </strong>
                </div>
                <div className="calc-row">
                  <span>Pagamento recebido:</span>
                  <strong className="font-mono text-success">
                    - {formatCentsToBRL(paymentParsedCents)}
                  </strong>
                </div>
                <div className="calc-divider" />
                <div className="calc-row total">
                  <span>Saldo restante:</span>
                  <strong className="font-mono">
                    {formatCentsToBRL(
                      Math.max(0, paymentModalCustomer.balance_cents - paymentParsedCents)
                    )}
                  </strong>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setPaymentModalCustomer(null)}
                  disabled={paymentSubmitting}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={
                    paymentSubmitting ||
                    paymentParsedCents <= 0 ||
                    paymentParsedCents > paymentModalCustomer.balance_cents
                  }
                >
                  <Banknote size={16} />
                  <span>{paymentSubmitting ? 'Registrando...' : 'Confirmar pagamento'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ====================================================================
          MODAL: QUITAR DÍVIDA
         ==================================================================== */}
      {settleModalCustomer && (
        <div
          className="modal-backdrop"
          onClick={() => !settleSubmitting && setSettleModalCustomer(null)}
        >
          <div className="modal-card modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Quitar dívida</h3>
                <p>Confirmação de pagamento integral</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSettleModalCustomer(null)}
                aria-label="Fechar modal"
              >
                <X size={20} />
              </button>
            </div>

            <div className="modal-body form-stack">
              <div className="selected-customer-card">
                <div>
                  <span className="eyebrow">Cliente</span>
                  <strong>{settleModalCustomer.full_name}</strong>
                  <span>CPF: {formatCPF(settleModalCustomer.cpf)}</span>
                </div>
              </div>

              <div className="settle-amount-box">
                <span>Valor total a receber para quitação</span>
                <strong>{formatCentsToBRL(settleModalCustomer.balance_cents)}</strong>
              </div>

              <p className="confirm-text">
                Ao confirmar, o saldo será atualizado para <strong>R$ 0,00</strong>, o cliente
                será removido da lista de devedores com situação <strong>QUITADO</strong> e todo o
                histórico de compras e pagamentos será preservado permanentemente.
              </p>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setSettleModalCustomer(null)}
                  disabled={settleSubmitting}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-success"
                  onClick={handleConfirmSettleDebt}
                  disabled={settleSubmitting}
                >
                  <Check size={16} />
                  <span>{settleSubmitting ? 'Quitando...' : 'Confirmar quitação'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          MODAL: HISTÓRICO FINANCEIRO INDIVIDUAL DO CLIENTE
         ==================================================================== */}
      {historyCustomer && (
        <div className="modal-backdrop" onClick={() => setHistoryCustomer(null)}>
          <div
            className="modal-card modal-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h3>Histórico Financeiro — {historyCustomer.full_name}</h3>
                <p>
                  CPF: {formatCPF(historyCustomer.cpf)} • Telefone:{' '}
                  {formatPhone(historyCustomer.phone)} • Cadastrado em{' '}
                  {formatBrasiliaDateTime(historyCustomer.created_at)}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setHistoryCustomer(null)}
                aria-label="Fechar histórico"
              >
                <X size={20} />
              </button>
            </div>

            <div className="modal-body stack-md">
              <div className="history-summary-bar">
                <div className="history-stat">
                  <span>Situação atual</span>
                  <div>
                    <span
                      className={`status-pill ${
                        historyCustomer.balance_cents > 0 ? 'status-debt' : 'status-paid'
                      }`}
                    >
                      {historyCustomer.balance_cents > 0 ? 'DEVENDO' : 'QUITADO'}
                    </span>
                  </div>
                </div>
                <div className="history-stat">
                  <span>Saldo atual</span>
                  <strong
                    className={`font-mono ${
                      historyCustomer.balance_cents > 0 ? 'text-danger' : 'text-success'
                    }`}
                  >
                    {formatCentsToBRL(historyCustomer.balance_cents)}
                  </strong>
                </div>
                <div className="history-stat">
                  <span>Total em fiados</span>
                  <strong className="font-mono">
                    {formatCentsToBRL(historySummary.totalFiado)}
                  </strong>
                </div>
                <div className="history-stat">
                  <span>Total pago</span>
                  <strong className="font-mono text-success">
                    {formatCentsToBRL(historySummary.totalPaid)}
                  </strong>
                </div>
              </div>

              <div className="history-actions-bar">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => openFiadoModal(historyCustomer)}
                >
                  <PlusCircle size={15} />
                  <span>Adicionar fiado</span>
                </button>
                {historyCustomer.balance_cents > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => openPaymentModal(historyCustomer)}
                    >
                      <Banknote size={15} />
                      <span>Registrar pagamento</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      onClick={() => setSettleModalCustomer(historyCustomer)}
                    >
                      <Check size={15} />
                      <span>Quitar dívida</span>
                    </button>
                  </>
                )}
              </div>

              {historyLoading ? (
                <div className="loading-inline">
                  <div className="spinner" />
                  <span>Carregando movimentações...</span>
                </div>
              ) : historyItems.length === 0 ? (
                <div className="empty-state">
                  <FileText size={28} />
                  <p>Este cliente ainda não possui movimentações financeiras registradas.</p>
                </div>
              ) : (
                <div className="table-scroll history-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Tipo</th>
                        <th>Data (Brasília)</th>
                        <th>Hora</th>
                        <th>Descrição</th>
                        <th className="text-right">Valor</th>
                        <th className="text-right">Saldo após</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyItems.map((item) => (
                        <tr key={item.id}>
                          <td>
                            {item.type === 'FIADO' ? (
                              <span className="badge badge-danger-soft">
                                <ArrowUpRight size={13} />
                                Compra fiada
                              </span>
                            ) : (
                              <span className="badge badge-success-soft">
                                <ArrowDownLeft size={13} />
                                {item.is_settlement ? 'Quitação' : 'Pagamento'}
                              </span>
                            )}
                          </td>
                          <td>{formatBrasiliaDate(item.created_at)}</td>
                          <td className="font-mono">{formatBrasiliaTime(item.created_at)}</td>
                          <td>
                            {item.description ||
                              (item.type === 'FIADO'
                                ? 'Compra fiada'
                                : 'Pagamento registrado')}
                          </td>
                          <td
                            className={`text-right font-mono bold ${
                              item.type === 'FIADO' ? 'text-danger' : 'text-success'
                            }`}
                          >
                            {item.type === 'FIADO' ? '+' : '-'}{' '}
                            {formatCentsToBRL(item.amount_cents)}
                          </td>
                          <td className="text-right font-mono">
                            {formatCentsToBRL(item.balance_after_cents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toasts */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

// ============================================================================
// TELA DE AUTENTICAÇÃO DE FUNCIONÁRIOS
// ============================================================================

interface LoginScreenProps {
  supabase: SupabaseClient;
  onNotify: (type: 'success' | 'error', text: string) => void;
  toasts: ToastMessage[];
  onDismissToast: (id: number) => void;
}

function LoginScreen({ supabase, onNotify, toasts, onDismissToast }: LoginScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);

    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        if (data.session) {
          onNotify('success', 'Conta de funcionário criada e conectada.');
        } else {
          onNotify(
            'success',
            'Cadastro enviado! Verifique seu e-mail para confirmar o acesso, caso exigido.'
          );
          setMode('login');
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message === 'Invalid login credentials'
            ? 'E-mail ou senha incorretos.'
            : err.message
          : 'Não foi possível autenticar.';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="brand-lockup">
          <div className="brand-mark lg">SG</div>
          <div>
            <h1>Super Gabi</h1>
            <p>Sistema de Controle de Fiado</p>
          </div>
        </div>

        <div className="auth-intro">
          <ShieldCheck size={18} />
          <span>Acesso exclusivo para funcionários autorizados</span>
        </div>

        {errorMsg && (
          <div className="alert-box alert-error">
            <AlertCircle size={18} />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="form-stack">
          <div className="form-field">
            <label htmlFor="auth-email">E-mail do funcionário</label>
            <input
              id="auth-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="funcionario@supergabi.com"
              required
              autoComplete="email"
            />
          </div>

          <div className="form-field">
            <label htmlFor="auth-password">Senha</label>
            <div className="password-wrap">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Digite sua senha"
                required
                minLength={6}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label="Mostrar ou ocultar senha"
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
            <Store size={17} />
            <span>
              {loading
                ? 'Processando...'
                : mode === 'login'
                ? 'Entrar no sistema'
                : 'Criar acesso de funcionário'}
            </span>
          </button>
        </form>

        <div className="auth-switch">
          {mode === 'login' ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setMode('signup');
                setErrorMsg(null);
              }}
            >
              Primeiro acesso? Cadastrar funcionário
            </button>
          ) : (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
            >
              Já possui acesso? Voltar para o login
            </button>
          )}
        </div>
      </div>

      <ToastContainer toasts={toasts} onDismiss={onDismissToast} />
    </div>
  );
}

// ============================================================================
// COMPONENTE DE NOTIFICAÇÕES (TOAST)
// ============================================================================

function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-container" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.type}`}>
          {toast.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{toast.text}</span>
          <button
            type="button"
            className="toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Fechar aviso"
          >
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}
