import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  CalendarDays,
  Check,
  Download,
  History,
  Pencil,
  PieChart,
  Receipt,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ConfluenceItem,
  OrderItem,
  PortfolioSummary,
  PositionItem,
  TaxSummary,
} from '../types';
import { Motion3DCard } from './Motion3DCard';

interface PositionsViewProps {
  summary: PortfolioSummary | null;
  positions: PositionItem[];
  orders: OrderItem[];
  confluenceList?: ConfluenceItem[];
  onQuickClosePosition: (symbol: string, qty: number) => void;
  onSelectSymbol: (sym: string) => void;
  onRefreshData: () => void;
}

const fmtINR = (val: string | number | null | undefined) => {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (Number.isNaN(n)) return '—';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const RING_COLORS = ['#10b981', '#38bdf8', '#f59e0b', '#a78bfa', '#f43f5e', '#2dd4bf'];

export const PositionsView: React.FC<PositionsViewProps> = ({
  summary,
  positions,
  orders,
  confluenceList = [],
  onQuickClosePosition,
  onSelectSymbol,
  onRefreshData,
}) => {
  const [editingSym, setEditingSym] = useState<string | null>(null);
  const [editSL, setEditSL] = useState<string>('');
  const [editTP, setEditTP] = useState<string>('');
  const [savingBrackets, setSavingBrackets] = useState<boolean>(false);
  const [bracketError, setBracketError] = useState<string | null>(null);
  const [taxSummary, setTaxSummary] = useState<TaxSummary | null>(null);

  useEffect(() => {
    fetch('/api/v1/portfolio/tax-summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setTaxSummary(d);
      })
      .catch(() => {});
  }, [orders.length]);

  const openPositions = positions.filter((p) => parseFloat(p.quantity) !== 0);
  const livePriceMap = new Map<string, number>();
  for (const c of confluenceList) {
    const p = parseFloat(c.price);
    if (!Number.isNaN(p) && p > 0) livePriceMap.set(c.symbol, p);
  }
  const unreal = openPositions.reduce((acc, p) => {
    const q = parseFloat(p.quantity);
    const avg = parseFloat(p.average_entry_price);
    const ltpVal = livePriceMap.get(p.symbol) ?? parseFloat(p.mark_price);
    return acc + (ltpVal - avg) * q;
  }, 0);
  const real = parseFloat(summary?.realized_pnl || '0');
  const drawdown = parseFloat(summary?.current_drawdown_pct || '0');
  const cash = parseFloat(summary?.cash || '10000000');
  const equity = Math.max(1, parseFloat(summary?.equity || '10000000'));

  const startEditBrackets = (pos: PositionItem) => {
    setEditingSym(pos.symbol);
    setEditSL(pos.trailing_stop_price || pos.stop_loss_price || '');
    setEditTP(pos.take_profit_price || '');
    setBracketError(null);
  };

  const saveBrackets = async (symbol: string, qty: number) => {
    const sl = parseFloat(editSL);
    const tp = parseFloat(editTP);
    const isShort = qty < 0;
    if (
      Number.isNaN(sl) ||
      Number.isNaN(tp) ||
      sl <= 0 ||
      tp <= 0 ||
      (isShort ? sl <= tp : tp <= sl)
    ) {
      setBracketError(isShort ? 'Short requires SL > TP > 0' : 'Long requires TP > SL > 0');
      return;
    }
    setSavingBrackets(true);
    setBracketError(null);
    try {
      const res = await fetch(`/api/v1/portfolio/positions/${encodeURIComponent(symbol)}/brackets`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stop_loss_price: sl, take_profit_price: tp }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setBracketError(err?.detail || `HTTP ${res.status}`);
      } else {
        setEditingSym(null);
        onRefreshData();
      }
    } finally {
      setSavingBrackets(false);
    }
  };

  const exportCsv = () => {
    const header = ['Time', 'Symbol', 'Side', 'Qty', 'FillPrice', 'EstFees', 'Strategy', 'Status'];
    const rows = orders.map((o) => {
      const notional =
        parseFloat(o.filled_quantity || o.quantity) * parseFloat(o.average_fill_price || '0');
      const estFees = (notional * 0.001365).toFixed(2);
      return [
        o.created_at || '',
        o.symbol,
        o.side,
        o.filled_quantity || o.quantity,
        o.average_fill_price || '',
        estFees,
        o.strategy_name || 'ManualOrder',
        o.status,
      ];
    });
    const csv = [header, ...rows].map((r) => r.map((v) => `"${v}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alphatrader_journal_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Equity Sparkline
  const filledOrders = [...orders].reverse().filter((o) => o.status === 'FILLED');
  const baseEq = 10000000;
  const sparkPoints = filledOrders.slice(-16).map((_, idx, arr) => {
    const t = arr.length > 1 ? idx / (arr.length - 1) : 1;
    return baseEq + (equity - baseEq) * t;
  });
  if (sparkPoints.length < 2) sparkPoints.push(baseEq, equity);
  const minSp = Math.min(...sparkPoints);
  const maxSp = Math.max(...sparkPoints);
  const spRange = maxSp - minSp || 1;
  const svgW = 260;
  const svgH = 44;
  const polyPoints = sparkPoints
    .map((val, idx) => {
      const x = (idx / (sparkPoints.length - 1)) * svgW;
      const y = svgH - 4 - ((val - minSp) / spRange) * (svgH - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const isEqUp = equity >= baseEq;

  // Capital Allocation Ring segments
  const allocSlices = [
    ...openPositions.map((p, i) => ({
      label: p.symbol.replace('.NS', ''),
      value: Math.max(0, parseFloat(p.market_value)),
      color: RING_COLORS[i % RING_COLORS.length],
    })),
    { label: 'Free Cash', value: Math.max(0, cash), color: '#1e293b' },
  ];
  const allocTotal = Math.max(1, allocSlices.reduce((s, x) => s + x.value, 0));
  const r = 40;
  const circ = 2 * Math.PI * r;
  let runningOffset = 0;

  // Strategy Attribution counts
  const stratCounts = new Map<string, number>();
  for (const o of orders) {
    const k = o.strategy_name || 'ManualOrder';
    stratCounts.set(k, (stratCounts.get(k) || 0) + 1);
  }
  const stratList = [...stratCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

  // Daily Activity / P&L Heatmap (by IST date)
  const dayMap = new Map<string, { buys: number; sells: number; notional: number }>();
  for (const o of orders) {
    if (!o.created_at) continue;
    const dayKey = new Date(o.created_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const prev = dayMap.get(dayKey) || { buys: 0, sells: 0, notional: 0 };
    if (o.side === 'BUY') prev.buys += 1;
    else prev.sells += 1;
    prev.notional +=
      parseFloat(o.filled_quantity || o.quantity) * parseFloat(o.average_fill_price || '0');
    dayMap.set(dayKey, prev);
  }
  const dayEntries = [...dayMap.entries()].slice(0, 14);

  return (
    <div className="space-y-4">
      {/* Portfolio KPI Strip + Mini Equity Sparkline */}
      <div className="grid grid-cols-2 lg:grid-cols-7 gap-3">
        <Motion3DCard tiltStrength={3.5} delay={0.02} className="rounded-2xl p-3.5 lg:col-span-2">
          <div className="flex items-center justify-between gap-3 h-full">
            <div>
              <div className="text-[11px] text-slate-400">Net Equity (Base ₹1 Cr)</div>
              <div className="text-lg font-bold font-mono text-white mt-1 tabular-nums">
                {fmtINR(summary?.equity)}
              </div>
            </div>
            <svg width={svgW / 2.2} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`} className="shrink-0">
              <polyline
                fill="none"
                stroke={isEqUp ? '#10b981' : '#f43f5e'}
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polyPoints}
              />
            </svg>
          </div>
        </Motion3DCard>

        <Motion3DCard tiltStrength={4.0} delay={0.06} className="rounded-2xl p-3.5">
          <div className="text-[11px] text-slate-400">Free Cash</div>
          <div className="text-lg font-bold font-mono text-sky-300 mt-1 tabular-nums">
            {fmtINR(summary?.cash)}
          </div>
        </Motion3DCard>
        <Motion3DCard tiltStrength={4.0} delay={0.1} className="rounded-2xl p-3.5">
          <div className="text-[11px] text-slate-400">Invested Exposure</div>
          <div className="text-lg font-bold font-mono text-slate-200 mt-1 tabular-nums">
            {fmtINR(summary?.exposure)}
          </div>
        </Motion3DCard>
        <Motion3DCard tiltStrength={4.0} delay={0.14} className="rounded-2xl p-3.5">
          <div className="text-[11px] text-slate-400">Unrealized MTM</div>
          <div
            className={`text-lg font-bold font-mono mt-1 tabular-nums flex items-center gap-1 ${
              unreal >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {unreal >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
            {fmtINR(unreal)}
          </div>
        </Motion3DCard>
        <Motion3DCard tiltStrength={4.0} delay={0.18} className="rounded-2xl p-3.5">
          <div className="text-[11px] text-slate-400">Realized P&L</div>
          <div
            className={`text-lg font-bold font-mono mt-1 tabular-nums ${
              real >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {fmtINR(real)}
          </div>
        </Motion3DCard>
        <Motion3DCard tiltStrength={4.0} delay={0.22} className="rounded-2xl p-3.5">
          <div className="text-[11px] text-slate-400">Drawdown (2% Cap)</div>
          <div
            className={`text-lg font-bold font-mono mt-1 tabular-nums flex items-center gap-1 ${
              drawdown >= 1.5 ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            {drawdown.toFixed(2)}%
          </div>
        </Motion3DCard>
      </div>

      {/* Capital Allocation Ring + Strategy Attribution + Statutory Taxes + Daily Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Capital Allocation Donut */}
        <Motion3DCard tiltStrength={2.5} delay={0.05} className="lg:col-span-4 rounded-2xl p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5 pb-2 mb-3 border-b border-slate-800/80">
            <PieChart className="w-4 h-4 text-sky-400" />
            Capital Allocation
          </h3>
          <div className="flex items-center gap-4">
            <svg width="104" height="104" viewBox="0 0 104 104" className="shrink-0 -rotate-90">
              {allocSlices.map((sl) => {
                const segLen = (sl.value / allocTotal) * circ;
                const dash = `${segLen} ${circ - segLen}`;
                const offset = -runningOffset;
                runningOffset += segLen;
                return (
                  <circle
                    key={sl.label}
                    cx="52"
                    cy="52"
                    r={r}
                    fill="transparent"
                    stroke={sl.color}
                    strokeWidth="12"
                    strokeDasharray={dash}
                    strokeDashoffset={offset}
                  />
                );
              })}
            </svg>
            <div className="space-y-1 text-[11px] font-mono flex-1 min-w-0">
              {allocSlices.slice(0, 6).map((sl) => (
                <div key={sl.label} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-slate-300 truncate">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: sl.color }}
                    />
                    {sl.label}
                  </span>
                  <span className="text-slate-100 tabular-nums">
                    {((sl.value / allocTotal) * 100).toFixed(1)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Motion3DCard>

        {/* Strategy Attribution & Statutory Tax Summary */}
        <Motion3DCard tiltStrength={2.5} delay={0.08} className="lg:col-span-4 rounded-2xl p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5 pb-2 mb-3 border-b border-slate-800/80">
            <Receipt className="w-4 h-4 text-emerald-400" />
            Strategy &amp; Statutory Cost Breakdown
          </h3>
          <div className="space-y-1 text-[11px] font-mono mb-2">
            {stratList.map(([name, cnt]) => (
              <div key={name} className="flex items-center justify-between gap-2">
                <span className="text-slate-300 truncate">{name}</span>
                <span className="px-1.5 py-0.2 rounded bg-slate-800 text-sky-300">{cnt} fills</span>
              </div>
            ))}
          </div>
          {taxSummary && (
            <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
              <div className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">
                All-Time Statutory Ledger ({taxSummary.fills_count} fills)
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
                <div className="text-slate-400">
                  STT: <span className="text-slate-200">{fmtINR(taxSummary.total_stt)}</span>
                </div>
                <div className="text-slate-400">
                  GST: <span className="text-slate-200">{fmtINR(taxSummary.total_gst)}</span>
                </div>
                <div className="text-slate-400">
                  Stamp: <span className="text-slate-200">{fmtINR(taxSummary.total_stamp)}</span>
                </div>
                <div className="text-amber-300 font-bold">
                  Total Fees: {fmtINR(taxSummary.total_fees)}
                </div>
              </div>
            </div>
          )}
        </Motion3DCard>

        {/* Daily Activity & P&L Heatmap */}
        <Motion3DCard tiltStrength={2.5} delay={0.11} className="lg:col-span-4 rounded-2xl p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5 pb-2 mb-3 border-b border-slate-800/80">
            <CalendarDays className="w-4 h-4 text-amber-400" />
            Session Execution Calendar (IST)
          </h3>
          {dayEntries.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">No session fills yet.</div>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
              {dayEntries.map(([day, st]) => (
                <div
                  key={day}
                  className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-center font-mono"
                  title={`${day}: ${st.buys} BUY / ${st.sells} SELL (₹${Math.round(st.notional).toLocaleString('en-IN')})`}
                >
                  <div className="text-[9px] text-slate-400">{day.slice(5)}</div>
                  <div className="text-[11px] font-bold text-emerald-300 mt-0.5">
                    {st.buys + st.sells}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Motion3DCard>
      </div>

      {/* Active Open Positions Table with Click-to-Edit SL/TP */}
      <div className="terminal-panel rounded-2xl p-4">
        <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800/80">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
            <Briefcase className="w-4 h-4 text-emerald-400" />
            Active Open Positions ({openPositions.length})
          </h2>
          {bracketError ? (
            <span className="text-xs text-rose-400 font-mono">{bracketError}</span>
          ) : (
            <span className="text-[11px] text-slate-500 font-mono">
              Click Edit on any row to adjust Stop-Loss / Take-Profit live
            </span>
          )}
        </div>

        {openPositions.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center">
            No open positions currently held. Autonomous engine will enter on 6/6 gate confluence.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-slate-400 uppercase border-b border-slate-800">
                <tr>
                  <th className="py-2.5 pr-3">Symbol</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">Avg Entry</th>
                  <th className="py-2.5 px-3 text-right">Live LTP</th>
                  <th className="py-2.5 px-3 text-center">SL → TP Range</th>
                  <th className="py-2.5 px-3 text-right">MTM P&L</th>
                  <th className="py-2.5 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                {openPositions.map((pos) => {
                  const qty = parseFloat(pos.quantity);
                  const isShort = qty < 0;
                  const avgEntry = parseFloat(pos.average_entry_price);
                  const ltp = livePriceMap.get(pos.symbol) ?? parseFloat(pos.mark_price);
                  const pnl = (ltp - avgEntry) * qty;
                  const sl = parseFloat(pos.trailing_stop_price || pos.stop_loss_price || '0');
                  const tp = parseFloat(pos.take_profit_price || '0');
                  const hasRange = isShort ? sl > 0 && tp > 0 && sl > tp : sl > 0 && tp > sl;
                  const pct = hasRange
                    ? Math.max(
                        0,
                        Math.min(
                          100,
                          isShort ? ((sl - ltp) / (sl - tp)) * 100 : ((ltp - sl) / (tp - sl)) * 100,
                        ),
                      )
                    : 50;
                  const isEditing = editingSym === pos.symbol;

                  return (
                    <tr key={pos.symbol} className="hover:bg-slate-900/50 transition">
                      <td className="py-3 pr-3 font-sans font-bold text-slate-100">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectSymbol(pos.symbol)}
                            className="hover:text-sky-400 transition"
                          >
                            {pos.symbol}
                          </button>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono ${
                              qty < 0
                                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            }`}
                          >
                            {qty < 0 ? 'SHORT' : 'LONG'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right text-slate-200">{qty.toFixed(0)}</td>
                      <td className="py-3 px-3 text-right text-slate-300">
                        {fmtINR(pos.average_entry_price)}
                      </td>
                      <td className="py-3 px-3 text-right text-white font-semibold">
                        {fmtINR(ltp)}
                      </td>
                      <td className="py-3 px-3 min-w-[210px]">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              step="0.05"
                              value={editSL}
                              onChange={(e) => setEditSL(e.target.value)}
                              className="w-20 px-1.5 py-1 rounded bg-slate-950 border border-rose-500/50 text-rose-300 text-[11px]"
                              placeholder="SL"
                            />
                            <input
                              type="number"
                              step="0.05"
                              value={editTP}
                              onChange={(e) => setEditTP(e.target.value)}
                              className="w-20 px-1.5 py-1 rounded bg-slate-950 border border-emerald-500/50 text-emerald-300 text-[11px]"
                              placeholder="TP"
                            />
                            <button
                              type="button"
                              disabled={savingBrackets}
                              onClick={() => saveBrackets(pos.symbol, qty)}
                              className="p-1 rounded bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                              title="Save SL/TP"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingSym(null)}
                              className="p-1 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                              title="Cancel"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : hasRange ? (
                          <div className="space-y-1">
                            <div className="flex justify-between text-[10px]">
                              <span className="text-rose-400">{fmtINR(sl)}</span>
                              <span className="text-emerald-400">{fmtINR(tp)}</span>
                            </div>
                            <div className="relative h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div className="absolute top-0 left-0 h-full bg-gradient-to-r from-rose-500 via-sky-400 to-emerald-500 opacity-35 w-full" />
                              <div
                                className="absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white border-2 border-sky-400 shadow"
                                style={{ left: `calc(${pct}% - 5px)` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500 text-center block">—</span>
                        )}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-bold ${
                          pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pnl >= 0 ? '+' : ''}
                        {fmtINR(pnl)}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEditBrackets(pos)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 font-sans text-[11px] font-semibold transition"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => onQuickClosePosition(pos.symbol, qty)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25 font-sans text-[11px] font-semibold transition"
                          >
                            <XCircle className="w-3 h-3" /> Close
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

      {/* Recent Order Fills + Statutory Fees + CSV Journal Export */}
      <div className="terminal-panel rounded-2xl p-4">
        <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800/80">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
            <History className="w-4 h-4 text-sky-400" />
            Recent Execution History ({orders.length})
          </h2>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-mono transition"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            Export CSV
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-slate-400 uppercase border-b border-slate-800">
              <tr>
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 px-3">Symbol</th>
                <th className="py-2 px-3">Side</th>
                <th className="py-2 px-3 text-right">Qty</th>
                <th className="py-2 px-3 text-right">Fill Price</th>
                <th className="py-2 px-3 text-right">Est. Taxes/Fees</th>
                <th className="py-2 px-3">Strategy</th>
                <th className="py-2 pl-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {orders.map((ord) => {
                const qtyVal = parseFloat(ord.filled_quantity || ord.quantity);
                const priceVal = parseFloat(ord.average_fill_price || '0');
                const estFees = qtyVal * priceVal * 0.001365;
                return (
                  <tr key={ord.order_id} className="hover:bg-slate-900/50">
                    <td className="py-2.5 pr-3 text-slate-400">
                      {ord.created_at
                        ? new Date(ord.created_at).toLocaleTimeString('en-IN', { hour12: false })
                        : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-sans font-bold text-slate-100">{ord.symbol}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          ord.side === 'BUY'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {ord.side}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-200">{qtyVal.toFixed(0)}</td>
                    <td className="py-2.5 px-3 text-right text-white">
                      {fmtINR(ord.average_fill_price)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-amber-300">
                      {priceVal > 0 ? fmtINR(estFees) : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-slate-300">
                      {ord.strategy_name || 'ManualOrder'}
                    </td>
                    <td className="py-2.5 pl-3 text-right text-emerald-400">{ord.status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
