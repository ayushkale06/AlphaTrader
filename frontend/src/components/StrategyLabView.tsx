import React, { useState } from 'react';
import { BarChart3, Cpu, Play, Sparkles } from 'lucide-react';
import type {
  BacktestRunResponse,
  ConfluenceItem,
  TenDayForecastResponse,
} from '../types';
import { MonteCarloConeVisualizer } from './MonteCarloConeVisualizer';

interface StrategyLabViewProps {
  selectedSymbol: string;
  onSelectSymbol: (sym: string) => void;
  confluenceList: ConfluenceItem[];
  tenDayForecast: TenDayForecastResponse | null;
  fetchingForecast: boolean;
  onRefreshForecast: (sym: string) => void;
}

const STRATEGIES = [
  { id: 'ema_trend_following', label: 'EMA 9/21/50 Trend Following' },
  { id: 'rsi_bollinger_mean_reversion', label: 'RSI + Bollinger Mean Reversion' },
  { id: 'volatility_breakout', label: 'ATR + ADX Volatility Breakout' },
];

export const StrategyLabView: React.FC<StrategyLabViewProps> = ({
  selectedSymbol,
  onSelectSymbol,
  confluenceList,
  tenDayForecast,
  fetchingForecast,
  onRefreshForecast,
}) => {
  const [btStrategy, setBtStrategy] = useState(STRATEGIES[0].id);
  const [btDays, setBtDays] = useState(180);
  const [btRunning, setBtRunning] = useState(false);
  const [btResult, setBtResult] = useState<BacktestRunResponse | null>(null);
  const [btError, setBtError] = useState<string | null>(null);
  const [wfRunning, setWfRunning] = useState(false);
  const [wfResult, setWfResult] = useState<{
    avg_in_sample_pct: number;
    avg_out_of_sample_pct: number;
    avg_oos_sharpe: number;
    overfit_decay_pct: number;
    verdict: string;
    windows: Array<{
      window: number;
      best_params: string;
      in_sample_pct: number;
      out_of_sample_pct: number;
      oos_sharpe: number;
    }>;
  } | null>(null);

  const runWalkForward = async () => {
    setWfRunning(true);
    try {
      const resp = await fetch('/api/v1/backtest/walk-forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: selectedSymbol, train_bars: 90, test_bars: 30 }),
      });
      if (resp.ok) setWfResult(await resp.json());
    } finally {
      setWfRunning(false);
    }
  };

  const runBacktest = async () => {
    setBtRunning(true);
    setBtError(null);
    try {
      const resp = await fetch('/api/v1/backtest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSymbol,
          strategy_name: btStrategy,
          lookback_days: btDays,
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data: BacktestRunResponse = await resp.json();
      setBtResult(data);
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Backtest failed');
    } finally {
      setBtRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Live Multi-Strategy Confluence Matrix */}
      <div className="terminal-panel rounded-2xl p-4">
        <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800/80">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-sky-400" />
              Live Multi-Strategy Confluence Matrix
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Real-time deterministic evaluation across EMA Trend, RSI+BB Reversion, and Volatility Breakout
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-400">2.2:1 R:R Enforced</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-slate-400 uppercase border-b border-slate-800">
              <tr>
                <th className="py-2 pr-3">Symbol</th>
                <th className="py-2 px-2 text-right">LTP</th>
                <th className="py-2 px-2">Regime</th>
                <th className="py-2 px-2 text-right">RSI(14)</th>
                <th className="py-2 px-2 text-right">ADX</th>
                <th className="py-2 px-2 text-right">ATR Stop</th>
                <th className="py-2 px-2 text-right">ATR Target</th>
                <th className="py-2 px-2 text-center">Confluence</th>
                <th className="py-2 pl-2">Signal Reasoning</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
              {confluenceList.map((row) => (
                <tr
                  key={row.symbol}
                  onClick={() => onSelectSymbol(row.symbol)}
                  className={`cursor-pointer transition ${
                    row.symbol === selectedSymbol ? 'bg-sky-500/10' : 'hover:bg-slate-900/50'
                  }`}
                >
                  <td className="py-2.5 pr-3 font-sans font-bold text-slate-100">
                    {row.symbol.replace('.NS', '')}
                  </td>
                  <td className="py-2.5 px-2 text-right text-white">
                    ₹{parseFloat(row.price).toFixed(2)}
                  </td>
                  <td className="py-2.5 px-2 text-[11px] text-slate-300">{row.regime}</td>
                  <td className="py-2.5 px-2 text-right text-slate-200">
                    {row.rsi_14 !== null ? row.rsi_14.toFixed(1) : '—'}
                  </td>
                  <td className="py-2.5 px-2 text-right text-slate-200">
                    {row.adx !== null ? row.adx.toFixed(1) : '—'}
                  </td>
                  <td className="py-2.5 px-2 text-right text-rose-400">
                    ₹{parseFloat(row.suggested_sl).toFixed(2)}
                  </td>
                  <td className="py-2.5 px-2 text-right text-emerald-400">
                    ₹{parseFloat(row.suggested_tp).toFixed(2)}
                  </td>
                  <td className="py-2.5 px-2 text-center">
                    <span
                      className={`inline-block whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-bold ${
                        row.action === 'BUY_SIGNAL'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : row.action === 'EXIT_SIGNAL'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {row.strategies_long.length}/3 • {row.action.replace('_', ' ')}
                    </span>
                  </td>
                  <td
                    title={row.reason}
                    className="py-2.5 pl-2 font-sans text-[11px] text-slate-400 max-w-xs truncate"
                  >
                    {row.reason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Backtest Runner & Monte Carlo Forecast */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 terminal-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-emerald-400" />
              Backtest Lab ({selectedSymbol})
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Strategy</label>
              <select
                value={btStrategy}
                onChange={(e) => setBtStrategy(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
              >
                {STRATEGIES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Lookback (Days)</label>
              <select
                value={btDays}
                onChange={(e) => setBtDays(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 font-mono"
              >
                <option value={90}>90 Days</option>
                <option value={180}>180 Days</option>
                <option value={365}>365 Days</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={runBacktest}
              disabled={btRunning}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {btRunning ? 'Running...' : 'Run Backtest'}
            </button>
            <button
              type="button"
              onClick={runWalkForward}
              disabled={wfRunning}
              className="w-full py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            >
              {wfRunning ? 'Optimizing...' : 'Walk-Forward Verify'}
            </button>
          </div>

          {wfResult && (
            <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-[11px] font-mono space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Out-of-Sample Verdict:</span>
                <span
                  className={`font-bold px-2 py-0.5 rounded ${
                    wfResult.verdict === 'ROBUST_OOS'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {wfResult.verdict}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 tabular-nums">
                <div>
                  <span className="text-slate-500">IS Avg: </span>
                  <span className="text-slate-200">{wfResult.avg_in_sample_pct}%</span>
                </div>
                <div>
                  <span className="text-slate-500">OOS Avg: </span>
                  <span className="text-emerald-400">{wfResult.avg_out_of_sample_pct}%</span>
                </div>
                <div>
                  <span className="text-slate-500">OOS Sharpe: </span>
                  <span className="text-sky-300">{wfResult.avg_oos_sharpe}</span>
                </div>
              </div>
            </div>
          )}

          {btError && <div className="text-xs text-rose-400">{btError}</div>}

          {btResult && (
            <div className="grid grid-cols-3 gap-2 pt-2 font-mono text-xs tabular-nums">
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-500">Total Return</div>
                <div
                  className={`font-bold mt-0.5 ${
                    btResult.total_return_pct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {btResult.total_return_pct >= 0 ? '+' : ''}
                  {btResult.total_return_pct.toFixed(2)}%
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-500">Sharpe Ratio</div>
                <div className="font-bold text-sky-300 mt-0.5">
                  {btResult.sharpe_ratio.toFixed(2)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-500">Max Drawdown</div>
                <div className="font-bold text-rose-400 mt-0.5">
                  -{Math.abs(btResult.max_drawdown_pct).toFixed(2)}%
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-500">Win Rate</div>
                <div className="font-bold text-slate-100 mt-0.5">
                  {btResult.win_rate_pct.toFixed(1)}%
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-500">Trades</div>
                <div className="font-bold text-slate-100 mt-0.5">{btResult.trades_executed}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-[10px] text-slate-500">Final Equity</div>
                <div className="font-bold text-emerald-300 mt-0.5">
                  ₹{parseFloat(btResult.final_equity).toLocaleString('en-IN')}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 10-Day Monte Carlo Risk Cone */}
        <div className="lg:col-span-7 terminal-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              10-Day Monte Carlo & Hurst Forecast ({selectedSymbol})
            </h3>
            <button
              type="button"
              onClick={() => onRefreshForecast(selectedSymbol)}
              disabled={fetchingForecast}
              className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
            >
              {fetchingForecast ? 'Simulating...' : 'Simulate 2,000 Paths'}
            </button>
          </div>

          {tenDayForecast ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs tabular-nums">
                <div className="p-2 rounded-xl bg-slate-900/70 border border-slate-800">
                  <div className="text-[10px] text-slate-500">Hurst Exponent</div>
                  <div className="text-sky-300 font-bold mt-0.5">
                    {tenDayForecast.hurst_exponent.toFixed(3)} ({tenDayForecast.market_regime})
                  </div>
                </div>
                <div className="p-2 rounded-xl bg-slate-900/70 border border-slate-800">
                  <div className="text-[10px] text-slate-500">Conviction</div>
                  <div className="text-emerald-300 font-bold mt-0.5">
                    {tenDayForecast.swing_conviction}
                  </div>
                </div>
                <div className="p-2 rounded-xl bg-slate-900/70 border border-slate-800">
                  <div className="text-[10px] text-slate-500">10D Bull Target</div>
                  <div className="text-emerald-400 font-bold mt-0.5">
                    ₹{tenDayForecast.ten_day_bull_target.toFixed(2)}
                  </div>
                </div>
                <div className="p-2 rounded-xl bg-slate-900/70 border border-slate-800">
                  <div className="text-[10px] text-slate-500">10D Bear Floor</div>
                  <div className="text-rose-400 font-bold mt-0.5">
                    ₹{tenDayForecast.ten_day_bear_floor.toFixed(2)}
                  </div>
                </div>
              </div>
              <MonteCarloConeVisualizer
                currentPrice={tenDayForecast.current_price}
                trajectory={tenDayForecast.trajectory}
              />
            </>
          ) : (
            <div className="text-xs text-slate-500 py-10 text-center">
              Click "Simulate 2,000 Paths" to project 10-day GBM confidence cones for {selectedSymbol}.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
