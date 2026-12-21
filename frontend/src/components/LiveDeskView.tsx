import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  Bot,
  CheckCircle2,
  Send,
  ShieldCheck,
  Target,
  Zap,
} from 'lucide-react';
import type {
  AlertItem,
  Candle,
  ConfluenceItem,
  ManualOrderResult,
  OrderItem,
  PositionItem,
  Quote,
} from '../types';
import { CandlestickChart } from './CandlestickChart';
import { Motion3DCard } from './Motion3DCard';

interface LiveDeskViewProps {
  selectedSymbol: string;
  onSelectSymbol: (sym: string) => void;
  chartInterval: string;
  onChangeInterval: (inv: string) => void;
  confluenceList: ConfluenceItem[];
  activeConfluence: ConfluenceItem | null;
  quote: Quote | null;
  candles: Candle[];
  orders: OrderItem[];
  positions: PositionItem[];
  alerts: AlertItem[];
  portfolioEquity: number;
  manualOrderSide: 'BUY' | 'SELL';
  setManualOrderSide: (side: 'BUY' | 'SELL') => void;
  manualOrderQty: number;
  setManualOrderQty: (qty: number) => void;
  manualSL: string;
  setManualSL: (val: string) => void;
  manualTP: string;
  setManualTP: (val: string) => void;
  orderSubmitting: boolean;
  orderNotification: ManualOrderResult | null;
  onSubmitOrder: (e: React.FormEvent) => void;
  autotradeEnabled: boolean;
}

const ACTION_BADGE: Record<string, string> = {
  BUY_SIGNAL: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  EXIT_SIGNAL: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  HOLD: 'bg-slate-800/80 text-slate-300 border-slate-700',
  AVOID: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  WARMUP: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
};

const INTERVALS = ['5m', '15m', '1h', '1d'];

const fmtINR = (val: string | number | null | undefined, digits = 2) => {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (Number.isNaN(n)) return '—';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

export const LiveDeskView: React.FC<LiveDeskViewProps> = ({
  selectedSymbol,
  onSelectSymbol,
  chartInterval,
  onChangeInterval,
  confluenceList,
  activeConfluence,
  quote,
  candles,
  orders,
  positions,
  alerts,
  portfolioEquity,
  manualOrderSide,
  setManualOrderSide,
  manualOrderQty,
  setManualOrderQty,
  manualSL,
  setManualSL,
  manualTP,
  setManualTP,
  orderSubmitting,
  orderNotification,
  onSubmitOrder,
  autotradeEnabled,
}) => {
  const [showEmas, setShowEmas] = useState<boolean>(true);
  const [showVol, setShowVol] = useState<boolean>(true);
  const [showRsi, setShowRsi] = useState<boolean>(false);
  const [alertOpen, setAlertOpen] = useState<boolean>(false);
  const [alertPrice, setAlertPrice] = useState<string>('');
  const [alertSaved, setAlertSaved] = useState<string | null>(null);
  const [priceFlash, setPriceFlash] = useState<'up' | 'down' | null>(null);
  const prevPriceRef = useRef<number>(0);

  const activePosition = positions.find(
    (p) => p.symbol === selectedSymbol && parseFloat(p.quantity) !== 0,
  );
  const currentPrice = quote ? parseFloat(quote.last_price) : 0;

  useEffect(() => {
    if (currentPrice > 0 && prevPriceRef.current > 0 && currentPrice !== prevPriceRef.current) {
      const dir = currentPrice > prevPriceRef.current ? 'up' : 'down';
      prevPriceRef.current = currentPrice;
      const raf = requestAnimationFrame(() => setPriceFlash(dir));
      const t = setTimeout(() => setPriceFlash(null), 700);
      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(t);
      };
    }
    if (currentPrice > 0) prevPriceRef.current = currentPrice;
  }, [currentPrice]);

  const applySuggestedBrackets = () => {
    if (activeConfluence) {
      setManualSL(activeConfluence.suggested_sl);
      setManualTP(activeConfluence.suggested_tp);
    } else if (currentPrice > 0) {
      setManualSL((currentPrice * 0.985).toFixed(2));
      setManualTP((currentPrice * 1.033).toFixed(2));
    }
  };

  const applyKellySizing = () => {
    if (currentPrice <= 0) return;
    const atr = activeConfluence?.atr_14 || currentPrice * 0.015;
    const riskBudget = Math.max(portfolioEquity * 0.01, 5000); // 1% equity risk per trade
    const slDist = Math.max(atr * 1.5, currentPrice * 0.006);
    const rawQty = Math.floor(riskBudget / slDist);
    const maxCapQty = Math.floor((portfolioEquity * 0.08) / currentPrice); // 8% max position cap
    setManualOrderQty(Math.max(1, Math.min(rawQty, maxCapQty, 500)));
    applySuggestedBrackets();
  };

  const slNum = parseFloat(manualSL);
  const tpNum = parseFloat(manualTP);
  const estRisk =
    currentPrice > 0 && !Number.isNaN(slNum) && slNum > 0
      ? Math.abs(currentPrice - slNum) * manualOrderQty
      : null;
  const estReward =
    currentPrice > 0 && !Number.isNaN(tpNum) && tpNum > 0
      ? Math.abs(tpNum - currentPrice) * manualOrderQty
      : null;

  const advancingCount = confluenceList.filter((c) => c.change_pct >= 0).length;
  const decliningCount = Math.max(0, confluenceList.length - advancingCount);
  const advPct =
    confluenceList.length > 0 ? Math.round((advancingCount / confluenceList.length) * 100) : 50;

  const saveQuickAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetP = parseFloat(alertPrice);
    if (Number.isNaN(targetP) || targetP <= 0) return;
    const isAbove = targetP >= currentPrice;
    const res = await fetch('/api/v1/skills/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add',
        symbol: selectedSymbol,
        above: isAbove ? targetP : null,
        below: !isAbove ? targetP : null,
      }),
    });
    if (res.ok) {
      setAlertSaved(`Alert set ${isAbove ? '≥' : '≤'} ₹${targetP.toFixed(2)}`);
      setAlertOpen(false);
      setAlertPrice('');
      setTimeout(() => setAlertSaved(null), 3500);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* LEFT RAIL: NIFTY Universe Confluence Scanner */}
      <aside className="xl:col-span-3 flex flex-col">
        <Motion3DCard tiltStrength={1.6} delay={0.02} className="rounded-2xl p-3.5 flex flex-col max-h-[780px] flex-1">
        <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-800/80">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              NIFTY-10 Scanner
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">Live 5m confluence</p>
          </div>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
            {confluenceList.length || 10} SYM
          </span>
        </div>

        {/* Market Breadth Pulse Bar */}
        {confluenceList.length > 0 && (
          <div className="mb-2.5 px-1">
            <div className="flex justify-between text-[10px] font-mono mb-1">
              <span className="text-emerald-400">{advancingCount} Advancing</span>
              <span className="text-rose-400">{decliningCount} Declining</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-rose-500/40 overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-[width] duration-300"
                style={{ width: `${advPct}%` }}
              />
            </div>
          </div>
        )}

        <div className="space-y-1.5 overflow-y-auto pr-1 flex-1">
          {confluenceList.length === 0 ? (
            <div className="text-xs text-slate-500 py-10 text-center">
              Waiting for worker confluence scan...
            </div>
          ) : (
            confluenceList.map((item) => {
              const isSelected = item.symbol === selectedSymbol;
              const isPos = positions.some(
                (p) => p.symbol === item.symbol && parseFloat(p.quantity) !== 0,
              );
              const badgeCls = ACTION_BADGE[item.action] || ACTION_BADGE.HOLD;
              const up = item.change_pct >= 0;

              return (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(item.symbol)}
                  className={`w-full text-left p-2.5 rounded-xl border transition-[border-color,background-color,box-shadow] duration-150 ${
                    isSelected
                      ? 'bg-sky-500/10 border-sky-500/50 shadow-[0_0_20px_-8px_rgba(56,189,248,0.45)]'
                      : 'bg-slate-900/50 border-slate-800/80 hover:border-slate-700 hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-xs text-slate-100">
                        {item.symbol.replace('.NS', '')}
                      </span>
                      {isPos && (
                        <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          HELD
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-100 tabular-nums">
                      {fmtINR(item.price)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between mt-1.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeCls}`}
                      >
                        {item.action.replace('_', ' ')}
                      </span>
                      <span className="flex items-center gap-0.5" title="Strategy Votes (out of 3)">
                        {[0, 1, 2].map((dot) => (
                          <span
                            key={dot}
                            className={`h-1.5 w-1.5 rounded-full ${
                              dot < item.strategies_long.length ? 'bg-emerald-400' : 'bg-slate-700'
                            }`}
                          />
                        ))}
                      </span>
                      {item.mtf && (
                        <span
                          className="text-[9px] font-mono flex items-center gap-0.5 ml-0.5"
                          title="Multi-Timeframe Trend (5m | 15m | 1h)"
                        >
                          {(['m5', 'm15', 'h1'] as const).map((tf) => (
                            <span
                              key={tf}
                              className={
                                item.mtf?.[tf] === 'UP' ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {item.mtf?.[tf] === 'UP' ? '▲' : '▼'}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[11px] font-mono tabular-nums flex items-center gap-0.5 ${
                        up ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {up ? (
                        <ArrowUpRight className="w-3 h-3" />
                      ) : (
                        <ArrowDownRight className="w-3 h-3" />
                      )}
                      {up ? '+' : ''}
                      {item.change_pct.toFixed(2)}%
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
        </Motion3DCard>
      </aside>

      {/* CENTER STAGE: Chart + AI Confluence Reasoning */}
      <section className="xl:col-span-6 flex flex-col gap-4">
        <Motion3DCard tiltStrength={1.2} delay={0.05} className="rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-800/80">
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg font-bold tracking-tight text-white">{selectedSymbol}</h1>
                {activeConfluence && (
                  <span
                    className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                      ACTION_BADGE[activeConfluence.action] || ACTION_BADGE.HOLD
                    }`}
                  >
                    {activeConfluence.regime}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-400 mt-1 font-mono tabular-nums">
                <span>Bid: {fmtINR(quote?.bid_price)}</span>
                <span className="text-slate-700">|</span>
                <span>Ask: {fmtINR(quote?.ask_price)}</span>
                <span className="text-slate-700">|</span>
                <span>Vol: {quote?.volume ? quote.volume.toLocaleString('en-IN') : '—'}</span>
              </div>
            </div>

            <div className="flex items-center gap-4">
              {/* Timeframe & EMA Controls */}
              <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
                {INTERVALS.map((inv) => (
                  <button
                    key={inv}
                    type="button"
                    onClick={() => onChangeInterval(inv)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono font-semibold transition ${
                      chartInterval === inv
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {inv}
                  </button>
                ))}
                <span className="text-slate-700 mx-0.5">|</span>
                <button
                  type="button"
                  onClick={() => setShowEmas((v) => !v)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono font-semibold transition ${
                    showEmas
                      ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  EMA
                </button>
                <button
                  type="button"
                  onClick={() => setShowVol((v) => !v)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono font-semibold transition ${
                    showVol
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  VOL
                </button>
                <button
                  type="button"
                  onClick={() => setShowRsi((v) => !v)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono font-semibold transition ${
                    showRsi
                      ? 'bg-pink-500/20 text-pink-300 border border-pink-500/30'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  RSI
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAlertPrice(currentPrice > 0 ? currentPrice.toFixed(2) : '');
                    setAlertOpen((v) => !v);
                  }}
                  className="px-2 py-1 rounded-lg text-[11px] font-mono font-semibold text-amber-300 hover:bg-amber-500/15 border border-transparent hover:border-amber-500/30 flex items-center gap-1 transition"
                  title="Set 1-Click Price Alert"
                >
                  <BellPlus className="w-3 h-3" />
                  Alert
                </button>
              </div>

              <div className="text-right">
                <div
                  className={`text-2xl font-bold font-mono text-white tabular-nums px-1.5 py-0.5 ${
                    priceFlash === 'up'
                      ? 'tick-flash-up'
                      : priceFlash === 'down'
                        ? 'tick-flash-down'
                        : ''
                  }`}
                >
                  {fmtINR(quote?.last_price)}
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                  {quote?.timestamp
                    ? `Tick ${new Date(quote.timestamp).toLocaleTimeString('en-IN', { hour12: false })}`
                    : 'Waiting for stream'}
                </div>
              </div>
            </div>
          </div>

          {alertOpen && (
            <form
              onSubmit={saveQuickAlert}
              className="mb-3 p-2.5 rounded-xl bg-slate-900/90 border border-amber-500/30 flex flex-wrap items-center gap-2 text-xs"
            >
              <span className="text-amber-300 font-semibold">
                Price Alert ({selectedSymbol.replace('.NS', '')}):
              </span>
              <input
                type="number"
                step="0.05"
                value={alertPrice}
                onChange={(e) => setAlertPrice(e.target.value)}
                placeholder="Target price ₹"
                className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 font-mono text-white w-32"
              />
              <button
                type="submit"
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs"
              >
                Save Alert
              </button>
            </form>
          )}
          {alertSaved && (
            <div className="mb-2 text-xs font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-1.5">
              {alertSaved}
            </div>
          )}

          <CandlestickChart
            symbol={selectedSymbol}
            candles={candles}
            orders={orders}
            activePosition={activePosition}
            interval={chartInterval}
            showEmas={showEmas}
            showVol={showVol}
            showRsi={showRsi}
          />
        </Motion3DCard>

        {/* AI Confluence Explanation & Live Strategy Voting */}
        <Motion3DCard tiltStrength={2.8} delay={0.08} className="glow-card-sky rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                {autotradeEnabled && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                    autotradeEnabled ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
              </span>
              <Bot className="w-4 h-4 text-sky-400" />
              Autonomous Bot Brain — {selectedSymbol.replace('.NS', '')}
            </h3>
            <div className="flex items-center gap-2">
              {activeConfluence && (
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300">
                  <span className="text-slate-500">Confidence</span>
                  <div className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-[width] duration-300 ${
                        activeConfluence.confidence >= 0.5 ? 'bg-emerald-400' : 'bg-sky-400'
                      }`}
                      style={{ width: `${Math.round(activeConfluence.confidence * 100)}%` }}
                    />
                  </div>
                  <span className="font-bold text-white">
                    {Math.round(activeConfluence.confidence * 100)}%
                  </span>
                </div>
              )}
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  autotradeEnabled
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {autotradeEnabled ? 'AUTOPILOT ACTIVE' : 'AUTOPILOT PAUSED'}
              </span>
            </div>
          </div>

          {activeConfluence ? (
            <>
              {/* 3 Live Strategy Voting Cards */}
              <div className="grid grid-cols-3 gap-2 mb-3">
                {[
                  { id: 'ema_trend_following', label: 'EMA 9/21/50 Trend' },
                  { id: 'rsi_bollinger_mean_reversion', label: 'RSI + BB Reversion' },
                  { id: 'volatility_breakout', label: 'ATR+ADX Breakout' },
                ].map((strat) => {
                  const isLong = activeConfluence.strategies_long.includes(strat.id);
                  return (
                    <div
                      key={strat.id}
                      className={`p-2 rounded-xl border text-[11px] flex items-center justify-between transition ${
                        isLong
                          ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
                          : 'bg-slate-900/60 border-slate-800 text-slate-400'
                      }`}
                    >
                      <span className="font-semibold truncate mr-1">{strat.label}</span>
                      <span
                        className={`font-mono text-[10px] px-1.5 py-0.5 rounded font-bold ${
                          isLong
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-500'
                        }`}
                      >
                        {isLong ? 'LONG' : 'FLAT'}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-200 flex items-start justify-between gap-3">
                <div>
                  <span className="text-slate-400 mr-1.5 font-semibold">Decision Logic:</span>
                  <span className="font-mono text-sky-300">{activeConfluence.reason}</span>
                </div>
                <span className="font-mono text-[11px] whitespace-nowrap px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700">
                  R:R {activeConfluence.rr_ratio}:1
                </span>
              </div>

              {activeConfluence.gates && (
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5 mt-2.5 text-[10px] font-mono">
                  {[
                    { ok: activeConfluence.gates.trend_ok, label: '1. Regime OK' },
                    { ok: activeConfluence.gates.confluence_ok, label: '2. Confluence' },
                    { ok: activeConfluence.gates.momentum_ok, label: '3. RSI Sweet' },
                    { ok: activeConfluence.gates.candle_ok, label: '4. Green Bar' },
                    { ok: activeConfluence.gates.news_ok, label: '5. News Clear' },
                    {
                      ok: activeConfluence.gates.replay_ok ?? true,
                      label:
                        activeConfluence.gates.p_target !== undefined
                          ? `6. Edge ${Math.round(activeConfluence.gates.p_target * 100)}%`
                          : '6. Replay Edge',
                    },
                  ].map((g) => (
                    <div
                      key={g.label}
                      className={`px-2 py-1 rounded-lg border flex items-center justify-between ${
                        g.ok
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : 'bg-slate-900/70 border-slate-800 text-slate-500'
                      }`}
                    >
                      <span>{g.label}</span>
                      <span>{g.ok ? '✓' : '•'}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-3 font-mono text-xs tabular-nums">
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
                  <div className="text-[10px] text-slate-500">EMA 9 / 21</div>
                  <div className="text-slate-200 font-semibold mt-0.5">
                    {activeConfluence.ema_9 ? activeConfluence.ema_9.toFixed(1) : '—'} /{' '}
                    {activeConfluence.ema_21 ? activeConfluence.ema_21.toFixed(1) : '—'}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
                  <div className="text-[10px] text-slate-500">RSI (14)</div>
                  <div
                    className={`font-semibold mt-0.5 ${
                      (activeConfluence.rsi_14 ?? 50) <= 35
                        ? 'text-emerald-400'
                        : (activeConfluence.rsi_14 ?? 50) >= 70
                          ? 'text-rose-400'
                          : 'text-slate-200'
                    }`}
                  >
                    {activeConfluence.rsi_14 !== null ? activeConfluence.rsi_14.toFixed(1) : '—'}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
                  <div className="text-[10px] text-slate-500">ADX (14)</div>
                  <div className="text-slate-200 font-semibold mt-0.5">
                    {activeConfluence.adx !== null ? activeConfluence.adx.toFixed(1) : '—'}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80">
                  <div className="text-[10px] text-slate-500">ATR (14)</div>
                  <div className="text-slate-200 font-semibold mt-0.5">
                    {activeConfluence.atr_14 !== null ? activeConfluence.atr_14.toFixed(2) : '—'}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20">
                  <div className="text-[10px] text-rose-400">ATR Stop</div>
                  <div className="text-rose-300 font-semibold mt-0.5">
                    {fmtINR(activeConfluence.suggested_sl)}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-[10px] text-emerald-400">ATR Target</div>
                  <div className="text-emerald-300 font-semibold mt-0.5">
                    {fmtINR(activeConfluence.suggested_tp)}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-500 py-3">
              Waiting for {selectedSymbol} indicator confluence snapshot from worker...
            </div>
          )}
        </Motion3DCard>
      </section>

      {/* RIGHT RAIL: Precision Order Ticket + Live Bot Execution Feed */}
      <aside className="xl:col-span-3 flex flex-col gap-4">
        <Motion3DCard tiltStrength={2.6} delay={0.1} className="rounded-2xl p-4">
        <form onSubmit={onSubmitOrder} className="space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              Paper Order Ticket
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={applyKellySizing}
                className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 transition"
                title="Compute 1% ATR-based Kelly position size & brackets"
              >
                Kelly Size
              </button>
              <button
                type="button"
                onClick={applySuggestedBrackets}
                className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25 transition"
              >
                ATR SL/TP
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900 border border-slate-800">
            {(['BUY', 'SELL'] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setManualOrderSide(side)}
                className={`py-1.5 rounded-lg text-xs font-bold transition ${
                  manualOrderSide === side
                    ? side === 'BUY'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'bg-rose-500 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {side}
              </button>
            ))}
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Quantity (Shares)</label>
            <input
              type="number"
              min={1}
              max={5000}
              value={manualOrderQty}
              onChange={(e) => setManualOrderQty(Math.max(1, Number(e.target.value)))}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-sm font-mono text-white focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Stop Loss (₹)</label>
              <input
                type="text"
                placeholder={activeConfluence?.suggested_sl || 'Optional'}
                value={manualSL}
                onChange={(e) => setManualSL(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-mono text-rose-300 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Take Profit (₹)</label>
              <input
                type="text"
                placeholder={activeConfluence?.suggested_tp || 'Optional'}
                value={manualTP}
                onChange={(e) => setManualTP(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-mono text-emerald-300 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="space-y-1 text-[11px] font-mono text-slate-400 pt-1 border-t border-slate-800/70">
            <div className="flex items-center justify-between">
              <span>Est. Notional</span>
              <span className="text-slate-200 font-semibold tabular-nums">
                {fmtINR(currentPrice * manualOrderQty)} (
                {portfolioEquity > 0
                  ? (((currentPrice * manualOrderQty) / portfolioEquity) * 100).toFixed(1)
                  : '0.0'}
                %)
              </span>
            </div>
            {(estRisk !== null || estReward !== null) && (
              <div className="flex items-center justify-between">
                <span>Risk / Reward</span>
                <span className="tabular-nums">
                  <span className="text-rose-400">{estRisk !== null ? fmtINR(estRisk) : '—'}</span>
                  <span className="text-slate-600 mx-1">/</span>
                  <span className="text-emerald-400">
                    {estReward !== null ? fmtINR(estReward) : '—'}
                  </span>
                </span>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={orderSubmitting}
            className={`w-full py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors duration-150 active:scale-[0.98] ${
              manualOrderSide === 'BUY'
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-rose-500 hover:bg-rose-400 text-white'
            } disabled:opacity-50`}
          >
            <Send className="w-3.5 h-3.5" />
            {orderSubmitting
              ? 'Validating Risk...'
              : `${manualOrderSide} ${manualOrderQty} ${selectedSymbol.replace('.NS', '')}`}
          </button>

          {orderNotification && (
            <div
              className={`p-2.5 rounded-xl text-[11px] border ${
                orderNotification.status === 'FILLED'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <div className="font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {orderNotification.status} ({orderNotification.risk_verdict})
              </div>
              <div className="mt-0.5 text-slate-300">
                {orderNotification.side} {orderNotification.quantity} {orderNotification.symbol} @{' '}
                {fmtINR(orderNotification.executed_price)}
              </div>
            </div>
          )}
        </form>
        </Motion3DCard>

        {/* Live Autonomous Activity Feed */}
        <Motion3DCard tiltStrength={2.2} delay={0.12} className="rounded-2xl p-4 flex-1 flex flex-col max-h-[360px]">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800/80">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Autonomous Feed
            </h3>
            <Target className="w-3.5 h-3.5 text-slate-500" />
          </div>
          <div className="space-y-2 overflow-y-auto pr-1 flex-1">
            {alerts.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center">
                No recent bot executions yet.
              </div>
            ) : (
              alerts.slice(0, 12).map((a) => (
                <div
                  key={a.alert_id}
                  className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/90 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-100 truncate">{a.title}</span>
                    <span className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
                      {new Date(a.timestamp).toLocaleTimeString('en-IN', { hour12: false })}
                    </span>
                  </div>
                  <p className="text-slate-400 mt-1 leading-relaxed">{a.message}</p>
                </div>
              ))
            )}
          </div>
        </Motion3DCard>
      </aside>
    </div>
  );
};
