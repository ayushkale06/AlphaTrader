import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Briefcase,
  Command,
  Cpu,
  Flame,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AlertItem,
  AuditChainVerificationResponse,
  Candle,
  ConfluenceItem,
  LedgerJournalResponse,
  ManualOrderResult,
  MarketStatus,
  OrdersResponse,
  PanicSquareOffResponse,
  PortfolioSummary,
  PositionsResponse,
  Quote,
  RiskAuditResponse,
  RiskTelemetry,
  SimulationMode,
  TenDayForecastResponse,
} from './types';
import { LiveDeskView } from './components/LiveDeskView';
import { CommandPalette } from './components/CommandPalette';

const PositionsView = lazy(() =>
  import('./components/PositionsView').then((m) => ({ default: m.PositionsView })),
);
const StrategyLabView = lazy(() =>
  import('./components/StrategyLabView').then((m) => ({ default: m.StrategyLabView })),
);
const RiskLedgerView = lazy(() =>
  import('./components/RiskLedgerView').then((m) => ({ default: m.RiskLedgerView })),
);

function playFillChime(side: string) {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(side === 'BUY' ? 880 : 660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(side === 'BUY' ? 1174.66 : 523.25, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
  } catch {
    // ignore audio autoplay restrictions
  }
}

function getNseSessionCountdown(): string {
  const now = new Date();
  const istStr = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false });
  const [hh, mm, ss] = istStr.split(':').map(Number);
  const secOfDay = hh * 3600 + mm * 60 + ss;
  const openSec = 9 * 3600 + 15 * 60;
  const sqOffSec = 15 * 3600 + 20 * 60;
  const closeSec = 15 * 3600 + 30 * 60;
  const fmt = (diff: number) => {
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  };
  if (secOfDay >= openSec && secOfDay < sqOffSec) return `SqOff 15:20 in ${fmt(sqOffSec - secOfDay)}`;
  if (secOfDay >= sqOffSec && secOfDay < closeSec) return `Closing in ${fmt(closeSec - secOfDay)}`;
  const untilOpen = secOfDay < openSec ? openSec - secOfDay : 86400 - secOfDay + openSec;
  return `Opens in ${fmt(untilOpen)}`;
}

type TabId = 'desk' | 'positions' | 'strategy' | 'risk';

const TABS: Array<{ id: TabId; label: string; icon: typeof Activity }> = [
  { id: 'desk', label: 'Live Desk', icon: Activity },
  { id: 'positions', label: 'Portfolio & Positions', icon: Briefcase },
  { id: 'strategy', label: 'Strategy & Backtest', icon: Cpu },
  { id: 'risk', label: 'Risk & Ledger', icon: ShieldAlert },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('desk');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('RELIANCE.NS');
  const [chartInterval, setChartInterval] = useState<string>('5m');
  const [fillToast, setFillToast] = useState<{
    symbol: string;
    side: string;
    qty: string;
    price: string;
    strategy: string;
  } | null>(null);
  const lastSeenOrderIdRef = useRef<string | null>(null);

  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [positions, setPositions] = useState<PositionsResponse | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [orders, setOrders] = useState<OrdersResponse | null>(null);
  const [marketStatus, setMarketStatus] = useState<MarketStatus | null>(null);
  const [confluenceList, setConfluenceList] = useState<ConfluenceItem[]>([]);
  const [activeConfluence, setActiveConfluence] = useState<ConfluenceItem | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);

  const [risk, setRisk] = useState<RiskTelemetry | null>(null);
  const [auditLog, setAuditLog] = useState<RiskAuditResponse | null>(null);
  const [chainVerify, setChainVerify] = useState<AuditChainVerificationResponse | null>(null);
  const [ledger, setLedger] = useState<LedgerJournalResponse | null>(null);
  const [tenDayForecast, setTenDayForecast] = useState<TenDayForecastResponse | null>(null);
  const [fetchingForecast, setFetchingForecast] = useState<boolean>(false);

  const [simMode, setSimMode] = useState<SimulationMode>({
    mode: 'EXCHANGE_HOURS',
    replay_speed: 1.0,
  });
  const [autotradeEnabled, setAutotradeEnabled] = useState<boolean>(true);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const soundEnabledRef = useRef<boolean>(true);
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [sessionCountdown, setSessionCountdown] = useState<string>(() => getNseSessionCountdown());

  // Manual Order Ticket State
  const [manualOrderSide, setManualOrderSide] = useState<'BUY' | 'SELL'>('BUY');
  const [manualOrderQty, setManualOrderQty] = useState<number>(25);
  const [manualSL, setManualSL] = useState<string>('');
  const [manualTP, setManualTP] = useState<string>('');
  const [orderSubmitting, setOrderSubmitting] = useState<boolean>(false);
  const [orderNotification, setOrderNotification] = useState<ManualOrderResult | null>(null);

  // Panic Modal State
  const [panicModalOpen, setPanicModalOpen] = useState<boolean>(false);
  const [panicExecuting, setPanicExecuting] = useState<boolean>(false);
  const [panicResult, setPanicResult] = useState<PanicSquareOffResponse | null>(null);

  // Webhook State
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState<string>('');
  const [telegramWebhookUrl, setTelegramWebhookUrl] = useState<string>('');
  const [telegramChatId, setTelegramChatId] = useState<string>('');
  const [webhookSaved, setWebhookSaved] = useState<boolean>(false);

  const fetchCoreData = useCallback(async (sym: string, inv = '5m') => {
    try {
      const [
        sumRes,
        posRes,
        qRes,
        cRes,
        ordRes,
        mktRes,
        confRes,
        alRes,
        simRes,
        autoRes,
      ] = await Promise.all([
        fetch('/api/v1/portfolio/summary').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/portfolio/positions').then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/market/quote/${sym}`).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/market/candles/${sym}?interval=${inv}&limit=120`).then((r) =>
          r.ok ? r.json() : null,
        ),
        fetch('/api/v1/orders?limit=25').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/market/status').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/quant/confluence').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/alerts?limit=20').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/simulation/mode').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/simulation/autotrade').then((r) => (r.ok ? r.json() : null)),
      ]);

      if (sumRes) setSummary(sumRes);
      if (posRes) setPositions(posRes);
      if (qRes) setQuote(qRes);
      if (cRes?.candles) setCandles(cRes.candles);
      if (ordRes) setOrders(ordRes);
      if (mktRes) setMarketStatus(mktRes);
      if (confRes?.items) {
        setConfluenceList(confRes.items);
        const match = confRes.items.find((x: ConfluenceItem) => x.symbol === sym);
        if (match) setActiveConfluence(match);
      }
      if (alRes?.items) setAlerts(alRes.items);
      if (simRes) setSimMode(simRes);
      if (autoRes && typeof autoRes.enabled === 'boolean') setAutotradeEnabled(autoRes.enabled);
    } catch (err) {
      console.error('Core polling error:', err);
    }
  }, []);

  const fetchRiskAndLedger = useCallback(async () => {
    try {
      const [riskRes, audRes, verRes, ledRes, whRes] = await Promise.all([
        fetch('/api/v1/risk/telemetry').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/risk/audit-log?limit=20').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/audit/verify-chain').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/portfolio/ledger?limit=20').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/v1/notifications/config').then((r) => (r.ok ? r.json() : null)),
      ]);
      if (riskRes) setRisk(riskRes);
      if (audRes) setAuditLog(audRes);
      if (verRes) setChainVerify(verRes);
      if (ledRes) setLedger(ledRes);
      if (whRes) {
        setDiscordWebhookUrl(whRes.discord_webhook_url || '');
        setTelegramWebhookUrl(whRes.telegram_webhook_url || '');
        setTelegramChatId(whRes.telegram_chat_id || '');
      }
    } catch (err) {
      console.error('Risk/ledger fetch error:', err);
    }
  }, []);

  const fetchForecast = useCallback(async (sym: string) => {
    setFetchingForecast(true);
    try {
      const res = await fetch(`/api/v1/forecast/ten-day/${sym}`);
      if (res.ok) {
        const data: TenDayForecastResponse = await res.json();
        setTenDayForecast(data);
      }
    } finally {
      setFetchingForecast(false);
    }
  }, []);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      void fetchCoreData(selectedSymbol, chartInterval);
      void fetchRiskAndLedger();
    }, 0);
    const timer = setInterval(() => {
      void fetchCoreData(selectedSymbol, chartInterval);
    }, 5000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
    };
  }, [selectedSymbol, chartInterval, fetchCoreData, fetchRiskAndLedger]);

  // Keyboard shortcuts: Ctrl+K Command Palette, 1-4 tabs, ArrowUp/ArrowDown to step through watchlist
  useEffect(() => {
    const cdTimer = setInterval(() => setSessionCountdown(getNseSessionCountdown()), 1000);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === '1') setActiveTab('desk');
      else if (e.key === '2') setActiveTab('positions');
      else if (e.key === '3') setActiveTab('strategy');
      else if (e.key === '4') setActiveTab('risk');
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && confluenceList.length > 0) {
        e.preventDefault();
        const idx = confluenceList.findIndex((c) => c.symbol === selectedSymbol);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = (idx + step + confluenceList.length) % confluenceList.length;
        setSelectedSymbol(confluenceList[nextIdx].symbol);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearInterval(cdTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [confluenceList, selectedSymbol]);

  // Direct WebSocket Sub-Second Streaming for active symbol
  useEffect(() => {
    const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const wsHost = window.location.hostname || '127.0.0.1';
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      ws = new WebSocket(
        `${wsProto}://${wsHost}:8001/ws/live-stream?symbol=${encodeURIComponent(selectedSymbol)}`,
      );
      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type !== 'TICK_UPDATE') return;

          if (data.quote && data.quote.symbol === selectedSymbol) {
            setQuote((prev) => ({
              ...(prev || {
                symbol: data.quote.symbol,
                last_price: data.quote.last_price,
                volume: data.quote.volume || 0,
                bid_price: data.quote.bid_price,
                ask_price: data.quote.ask_price,
                bid_qty: null,
                ask_qty: null,
                timestamp: data.quote.timestamp,
                feed_mode: 'LIVE',
                provenance: 'yahoo_finance_live',
              }),
              last_price: data.quote.last_price,
              bid_price: data.quote.bid_price,
              ask_price: data.quote.ask_price,
              volume: data.quote.volume,
              timestamp: data.quote.timestamp,
            }));

            const tickPrice = parseFloat(data.quote.last_price);
            if (!Number.isNaN(tickPrice) && tickPrice > 0) {
              setCandles((prev) => {
                if (!prev.length) return prev;
                const copy = [...prev];
                const last = { ...copy[copy.length - 1] };
                last.close = tickPrice.toFixed(2);
                if (tickPrice > parseFloat(last.high)) last.high = tickPrice.toFixed(2);
                if (tickPrice < parseFloat(last.low)) last.low = tickPrice.toFixed(2);
                copy[copy.length - 1] = last;
                return copy;
              });
            }
          }

          if (data.confluence) {
            setActiveConfluence(data.confluence);
          }

          if (data.portfolio) {
            setSummary((prev) => ({
              ...(prev || {
                equity: data.portfolio.equity,
                cash: data.portfolio.cash,
                exposure: data.portfolio.exposure,
                unrealized_pnl: data.portfolio.unrealized_pnl,
                realized_pnl: data.portfolio.realized_pnl,
                current_drawdown_pct: data.portfolio.current_drawdown_pct,
                high_water_mark: data.portfolio.high_water_mark,
                revision: 1,
                as_of: data.timestamp,
                trading_mode: 'PAPER',
              }),
              ...data.portfolio,
            }));
          }

          if (Array.isArray(data.positions)) {
            setPositions({ total: data.positions.length, items: data.positions });
          }

          if (Array.isArray(data.recent_orders)) {
            if (data.recent_orders.length > 0) {
              const latest = data.recent_orders[0];
              if (
                lastSeenOrderIdRef.current !== null &&
                lastSeenOrderIdRef.current !== latest.order_id &&
                latest.status === 'FILLED'
              ) {
                setFillToast({
                  symbol: latest.symbol,
                  side: latest.side,
                  qty: String(latest.filled_quantity || latest.quantity),
                  price: String(latest.average_fill_price || '0'),
                  strategy: latest.strategy_name || 'Autonomous',
                });
                if (soundEnabledRef.current) playFillChime(latest.side);
                setTimeout(() => setFillToast(null), 5000);
              }
              lastSeenOrderIdRef.current = latest.order_id;
            }
            setOrders((prev) => ({
              total: data.recent_orders.length,
              limit: prev?.limit || 25,
              offset: 0,
              items: data.recent_orders,
            }));
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!unmounted) reconnectTimer = setTimeout(connect, 2500);
      };
      ws.onerror = () => ws?.close();
    };

    connect();
    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [selectedSymbol]);

  const handleSelectSymbol = (sym: string) => {
    setSelectedSymbol(sym);
    setManualSL('');
    setManualTP('');
    setOrderNotification(null);
  };

  const toggleAutotrade = async () => {
    const next = !autotradeEnabled;
    const res = await fetch('/api/v1/simulation/autotrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: next }),
    });
    if (res.ok) setAutotradeEnabled(next);
  };

  const toggleSimMode = async () => {
    const nextMode = simMode.mode === 'EXCHANGE_HOURS' ? 'HISTORICAL_REPLAY' : 'EXCHANGE_HOURS';
    const res = await fetch('/api/v1/simulation/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: nextMode, replay_speed: 1.0 }),
    });
    if (res.ok) {
      setSimMode({ mode: nextMode, replay_speed: 1.0 });
      fetchCoreData(selectedSymbol);
    }
  };

  const submitPaperOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderSubmitting(true);
    setOrderNotification(null);
    try {
      const res = await fetch('/api/v1/orders/paper/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSymbol,
          side: manualOrderSide,
          quantity: manualOrderQty,
          stop_loss_price: manualSL.trim() ? manualSL.trim() : null,
          take_profit_price: manualTP.trim() ? manualTP.trim() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errMsg =
          typeof data?.detail === 'string'
            ? data.detail
            : Array.isArray(data?.detail)
              ? data.detail.map((d: { msg?: string }) => d.msg || 'Invalid input').join('; ')
              : `HTTP ${res.status}`;
        setOrderNotification({
          status: 'REJECTED',
          order_id: '',
          symbol: selectedSymbol,
          side: manualOrderSide,
          quantity: manualOrderQty,
          executed_price: '0',
          total_trade_val: '0',
          stt_tax: '0',
          exchange_fees: '0',
          gst_tax: '0',
          stamp_duty: '0',
          net_cash_impact: '0',
          correlation_id: '',
          risk_verdict: errMsg,
          narration: errMsg,
        });
      } else {
        setOrderNotification(data);
        fetchCoreData(selectedSymbol);
        fetchRiskAndLedger();
      }
    } finally {
      setOrderSubmitting(false);
    }
  };

  const quickClosePosition = async (symbol: string, qty: number) => {
    const closeSide = qty < 0 ? 'BUY' : 'SELL';
    await fetch('/api/v1/orders/paper/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, side: closeSide, quantity: Math.abs(Math.round(qty)) }),
    });
    fetchCoreData(selectedSymbol);
    fetchRiskAndLedger();
  };

  const executePanicSquareOff = async () => {
    setPanicExecuting(true);
    try {
      const res = await fetch('/api/v1/portfolio/panic-square-off', { method: 'POST' });
      if (res.ok) {
        const data: PanicSquareOffResponse = await res.json();
        setPanicResult(data);
        setAutotradeEnabled(false);
        fetchCoreData(selectedSymbol);
        fetchRiskAndLedger();
      }
    } finally {
      setPanicExecuting(false);
    }
  };

  const saveWebhooks = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/v1/notifications/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        discord_webhook_url: discordWebhookUrl || null,
        telegram_webhook_url: telegramWebhookUrl || null,
        telegram_chat_id: telegramChatId || null,
        is_enabled: true,
      }),
    });
    if (res.ok) {
      setWebhookSaved(true);
      setTimeout(() => setWebhookSaved(false), 3000);
    }
  };

  const totalPnl =
    parseFloat(summary?.realized_pnl || '0') + parseFloat(summary?.unrealized_pnl || '0');

  return (
    <div className="min-h-screen text-slate-200 flex flex-col">
      {/* TOP INSTITUTIONAL COMMAND BAR */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#070b12]/90 backdrop-blur-xl">
        <div className="max-w-[1600px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* Brand & Live Status */}
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 flex items-center justify-center text-slate-950 font-black text-sm shadow-[0_0_20px_-4px_rgba(16,185,129,0.6)]">
              AT
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm tracking-tight text-white">AlphaTrader</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  PAPER
                </span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border flex items-center gap-1 ${
                    wsConnected
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  }`}
                >
                  <Radio className={`w-2.5 h-2.5 ${wsConnected ? 'animate-pulse' : ''}`} />
                  {wsConnected ? 'WS LIVE' : 'OFFLINE'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                NSE {marketStatus?.is_open ? 'OPEN' : 'CLOSED'} • {sessionCountdown} •{' '}
                {simMode.mode === 'EXCHANGE_HOURS' ? 'Strict' : '24/7'}
              </div>
            </div>
          </div>

          {/* Live Equity, Open Positions Quick-Peek & P&L Strip */}
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
            <div className="px-2.5 py-1 rounded-xl bg-slate-900/80 border border-slate-800">
              <span className="text-slate-500 mr-1.5">Equity</span>
              <span className="text-white font-bold">
                ₹{parseFloat(summary?.equity || '10000000').toLocaleString('en-IN')}
              </span>
            </div>
            <div className="px-2.5 py-1 rounded-xl bg-slate-900/80 border border-slate-800">
              <span className="text-slate-500 mr-1.5">Cash</span>
              <span className="text-sky-300 font-semibold">
                ₹{parseFloat(summary?.cash || '10000000').toLocaleString('en-IN')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('positions')}
              className={`px-2.5 py-1 rounded-xl border transition ${
                totalPnl >= 0
                  ? 'bg-emerald-500/10 border-emerald-500/30 hover:bg-emerald-500/20'
                  : 'bg-rose-500/10 border-rose-500/30 hover:bg-rose-500/20'
              }`}
              title="Click to inspect active positions"
            >
              <span className="text-slate-400 mr-1.5">
                {positions?.items?.filter((p) => parseFloat(p.quantity) !== 0).length || 0} Open •
                P&amp;L
              </span>
              <span className={`font-bold ${totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {totalPnl >= 0 ? '+' : ''}₹
                {totalPnl.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </span>
            </button>
          </div>

          {/* Controls: Command Palette, Sound, Sim Mode, Autopilot Toggle, Panic Kill Switch */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-sky-500/50 text-[11px] font-mono text-slate-300 flex items-center gap-1.5 transition"
              title="Open Command Palette (Ctrl+K)"
            >
              <Command className="w-3 h-3 text-sky-400" />
              <span>Ctrl+K</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setSoundEnabled((v) => {
                  const next = !v;
                  soundEnabledRef.current = next;
                  return next;
                })
              }
              className={`p-1.5 rounded-xl border transition ${
                soundEnabled
                  ? 'bg-slate-900 border-slate-800 text-emerald-400 hover:border-slate-700'
                  : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title={soundEnabled ? 'Mute Fill Chimes' : 'Enable Fill Chimes'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={toggleSimMode}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-[11px] font-mono text-slate-300 transition"
              title="Switch between strict NSE Market Hours and 24/7 Historical Replay"
            >
              {simMode.mode === 'EXCHANGE_HOURS' ? 'Hours: NSE' : 'Mode: 24/7'}
            </button>

            <button
              type="button"
              onClick={toggleAutotrade}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition ${
                autotradeEnabled
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40 hover:bg-amber-500/25'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              {autotradeEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {autotradeEnabled ? 'Autopilot ON' : 'Autopilot OFF'}
            </button>

            <button
              type="button"
              onClick={() => {
                setPanicResult(null);
                setPanicModalOpen(true);
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <Flame className="w-3.5 h-3.5" />
              Square Off
            </button>

            <button
              type="button"
              onClick={() => {
                fetchCoreData(selectedSymbol);
                fetchRiskAndLedger();
              }}
              className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white transition"
              title="Refresh Now"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 4-View Navigation Bar */}
        <div className="max-w-[1600px] mx-auto px-4 flex items-center gap-1 border-t border-slate-800/60">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id === 'strategy' && !tenDayForecast) fetchForecast(selectedSymbol);
                  if (tab.id === 'risk') fetchRiskAndLedger();
                }}
                className={`relative px-4 py-2.5 text-xs font-semibold flex items-center gap-2 transition-colors ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-emerald-400' : ''}`} />
                {tab.label}
                {active && (
                  <motion.span
                    layoutId="activeTabUnderline"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-gradient-to-r from-emerald-400 via-sky-400 to-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.8)]"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Live Scrolling NIFTY-10 Market Ticker Tape */}
        {confluenceList.length > 0 && (
          <div className="border-t border-slate-800/70 bg-[#05080f] overflow-hidden py-1.5">
            <div className="ticker-track">
              {[...confluenceList, ...confluenceList].map((item, idx) => {
                const up = item.change_pct >= 0;
                return (
                  <button
                    key={`${item.symbol}-${idx}`}
                    type="button"
                    onClick={() => {
                      handleSelectSymbol(item.symbol);
                      setActiveTab('desk');
                    }}
                    className="inline-flex items-center gap-2 px-4 border-r border-slate-800/70 text-[11px] font-mono hover:bg-slate-900/70 transition whitespace-nowrap"
                  >
                    <span className="font-bold text-slate-200">
                      {item.symbol.replace('.NS', '')}
                    </span>
                    <span className="text-white tabular-nums">
                      ₹{parseFloat(item.price).toFixed(2)}
                    </span>
                    <span className={up ? 'text-emerald-400' : 'text-rose-400'}>
                      {up ? '+' : ''}
                      {item.change_pct.toFixed(2)}%
                    </span>
                    {item.action === 'BUY_SIGNAL' && (
                      <span className="px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold">
                        BUY
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* MAIN WORKSPACE WITH 3D VIEW TRANSITIONS */}
      <main
        className="flex-1 max-w-[1600px] w-full mx-auto p-4"
        style={{ perspective: '1200px' }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 12, rotateX: 2.5, scale: 0.992 }}
            animate={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, rotateX: -1.5, scale: 0.995 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            style={{ transformStyle: 'preserve-3d' }}
          >
            {activeTab === 'desk' && (
          <LiveDeskView
            selectedSymbol={selectedSymbol}
            onSelectSymbol={handleSelectSymbol}
            chartInterval={chartInterval}
            onChangeInterval={(inv) => {
              setChartInterval(inv);
              fetchCoreData(selectedSymbol, inv);
            }}
            confluenceList={confluenceList}
            activeConfluence={activeConfluence}
            quote={quote}
            candles={candles}
            orders={orders?.items || []}
            positions={positions?.items || []}
            alerts={alerts}
            portfolioEquity={parseFloat(summary?.equity || '10000000')}
            manualOrderSide={manualOrderSide}
            setManualOrderSide={setManualOrderSide}
            manualOrderQty={manualOrderQty}
            setManualOrderQty={setManualOrderQty}
            manualSL={manualSL}
            setManualSL={setManualSL}
            manualTP={manualTP}
            setManualTP={setManualTP}
            orderSubmitting={orderSubmitting}
            orderNotification={orderNotification}
            onSubmitOrder={submitPaperOrder}
            autotradeEnabled={autotradeEnabled}
          />
        )}

        {activeTab === 'positions' && (
          <Suspense
            fallback={
              <div className="terminal-panel rounded-2xl p-8 text-center text-xs font-mono text-slate-400">
                Loading Portfolio &amp; Positions...
              </div>
            }
          >
            <PositionsView
              summary={summary}
              positions={positions?.items || []}
              orders={orders?.items || []}
              confluenceList={confluenceList}
              onQuickClosePosition={quickClosePosition}
              onSelectSymbol={(sym) => {
                handleSelectSymbol(sym);
                setActiveTab('desk');
              }}
              onRefreshData={() => {
                fetchCoreData(selectedSymbol, chartInterval);
                fetchRiskAndLedger();
              }}
            />
          </Suspense>
        )}

        {activeTab === 'strategy' && (
          <Suspense
            fallback={
              <div className="terminal-panel rounded-2xl p-8 text-center text-xs font-mono text-slate-400">
                Loading Strategy &amp; Backtest Lab...
              </div>
            }
          >
            <StrategyLabView
              selectedSymbol={selectedSymbol}
              onSelectSymbol={(sym) => {
                handleSelectSymbol(sym);
                fetchForecast(sym);
              }}
              confluenceList={confluenceList}
              tenDayForecast={tenDayForecast}
              fetchingForecast={fetchingForecast}
              onRefreshForecast={fetchForecast}
            />
          </Suspense>
        )}

        {activeTab === 'risk' && (
          <Suspense
            fallback={
              <div className="terminal-panel rounded-2xl p-8 text-center text-xs font-mono text-slate-400">
                Loading Risk &amp; Ledger...
              </div>
            }
          >
            <RiskLedgerView
              risk={risk}
              auditLog={auditLog}
              chainVerify={chainVerify}
              ledger={ledger}
              discordWebhookUrl={discordWebhookUrl}
              setDiscordWebhookUrl={setDiscordWebhookUrl}
              telegramWebhookUrl={telegramWebhookUrl}
              setTelegramWebhookUrl={setTelegramWebhookUrl}
              telegramChatId={telegramChatId}
              setTelegramChatId={setTelegramChatId}
              webhookSaved={webhookSaved}
              onSaveWebhooks={saveWebhooks}
            />
          </Suspense>
        )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* EMERGENCY PANIC SQUARE-OFF MODAL */}
      {panicModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="terminal-panel rounded-2xl max-w-md w-full p-5 space-y-4 border border-rose-500/40">
            <div className="flex items-center gap-2.5 text-rose-400">
              <AlertTriangle className="w-6 h-6" />
              <h3 className="text-base font-bold text-white">Emergency Square-Off All Positions</h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              This will immediately liquidate all open paper positions at market price, pause
              autonomous trading, and settle realized P&amp;L to cash.
            </p>
            {panicResult && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
                Closed {panicResult.positions_closed} positions. {panicResult.message}
              </div>
            )}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPanicModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
              >
                Close
              </button>
              <button
                type="button"
                onClick={executePanicSquareOff}
                disabled={panicExecuting}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-xs font-bold text-white disabled:opacity-50"
              >
                {panicExecuting ? 'Liquidating...' : 'Confirm Square-Off'}
              </button>
            </div>
          </div>
        </div>
      )}

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        confluenceList={confluenceList}
        onSelectSymbol={handleSelectSymbol}
        onSelectTab={(t) => {
          setActiveTab(t);
          if (t === 'strategy' && !tenDayForecast) fetchForecast(selectedSymbol);
          if (t === 'risk') fetchRiskAndLedger();
        }}
        onToggleAutotrade={toggleAutotrade}
        autotradeEnabled={autotradeEnabled}
        onOpenSquareOff={() => {
          setPanicResult(null);
          setPanicModalOpen(true);
        }}
      />

      {/* FLOATING AUTONOMOUS FILL TOAST */}
      {fillToast && (
        <div className="fixed bottom-5 right-5 z-50 terminal-panel rounded-2xl p-3.5 border border-emerald-500/40 shadow-2xl max-w-xs animate-bounce">
          <div className="flex items-center justify-between gap-3">
            <span
              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                fillToast.side === 'BUY'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {fillToast.side} FILLED
            </span>
            <button
              type="button"
              onClick={() => setFillToast(null)}
              className="text-slate-500 hover:text-slate-300 text-xs"
            >
              ✕
            </button>
          </div>
          <div className="text-xs font-bold text-white mt-1.5 font-mono">
            {parseFloat(fillToast.qty).toFixed(0)} {fillToast.symbol} @ ₹
            {parseFloat(fillToast.price).toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">{fillToast.strategy}</div>
        </div>
      )}
      {/* LIVE SESSION FOOTER BAR */}
      <footer className="border-t border-slate-800/80 bg-[#05080f] px-4 py-2 text-[11px] font-mono text-slate-500">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="text-slate-400">
              Active: <strong className="text-sky-400">{selectedSymbol}</strong>
            </span>
            <span>|</span>
            <span>Keys: [1–4] Switch Views • [↑/↓] Cycle Scanner</span>
          </div>
          <div className="flex items-center gap-3">
            <span>Trades Loaded: {orders?.items?.length || 0}</span>
            <span>|</span>
            <span className={wsConnected ? 'text-emerald-400' : 'text-rose-400'}>
              {wsConnected ? '● Sub-Second Stream Connected' : '○ Reconnecting...'}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
