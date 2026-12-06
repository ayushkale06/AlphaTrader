import React from 'react';
import { Bell, BookOpen, FileCheck2, ShieldAlert } from 'lucide-react';
import type {
  AuditChainVerificationResponse,
  LedgerJournalResponse,
  RiskAuditResponse,
  RiskTelemetry,
} from '../types';

interface RiskLedgerViewProps {
  risk: RiskTelemetry | null;
  auditLog: RiskAuditResponse | null;
  chainVerify: AuditChainVerificationResponse | null;
  ledger: LedgerJournalResponse | null;
  discordWebhookUrl: string;
  setDiscordWebhookUrl: (val: string) => void;
  telegramWebhookUrl: string;
  setTelegramWebhookUrl: (val: string) => void;
  telegramChatId: string;
  setTelegramChatId: (val: string) => void;
  webhookSaved: boolean;
  onSaveWebhooks: (e: React.FormEvent) => void;
}

export const RiskLedgerView: React.FC<RiskLedgerViewProps> = ({
  risk,
  auditLog,
  chainVerify,
  ledger,
  discordWebhookUrl,
  setDiscordWebhookUrl,
  telegramWebhookUrl,
  setTelegramWebhookUrl,
  telegramChatId,
  setTelegramChatId,
  webhookSaved,
  onSaveWebhooks,
}) => {
  const dd = parseFloat(risk?.current_drawdown_pct || '0');
  const maxDd = parseFloat(risk?.configured_limits?.max_daily_drawdown_pct || '2.0');
  const ddPctBar = Math.min(100, (dd / Math.max(0.1, maxDd)) * 100);

  return (
    <div className="space-y-4">
      {/* Deterministic Risk Guardrails */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="terminal-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-emerald-400" />
              Risk Guardrails
            </h2>
            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold ${
                risk?.is_floor_halted
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
              }`}
            >
              {risk?.floor_state || 'ACTIVE'}
            </span>
          </div>

          <div>
            <div className="flex justify-between text-xs font-mono mb-1.5">
              <span className="text-slate-400">Intraday Drawdown Circuit Breaker</span>
              <span className="text-white font-bold">
                {dd.toFixed(2)}% / {maxDd.toFixed(1)}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-[width] duration-300 ${
                  ddPctBar > 75 ? 'bg-rose-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${ddPctBar}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 text-xs font-mono">
            <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
              <div className="text-[10px] text-slate-500">Open Positions</div>
              <div className="text-slate-100 font-bold mt-0.5">
                {risk?.open_positions_count ?? 0} /{' '}
                {risk?.configured_limits?.max_open_positions ?? 10}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
              <div className="text-[10px] text-slate-500">Max Position Size</div>
              <div className="text-slate-100 font-bold mt-0.5">
                {risk?.configured_limits?.max_position_size_pct ?? '5.0'}%
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
              <div className="text-[10px] text-slate-500">Rate Limit</div>
              <div className="text-slate-100 font-bold mt-0.5">
                {risk?.configured_limits?.max_orders_per_minute ?? 30} / min
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
              <div className="text-[10px] text-slate-500">Audit Chain</div>
              <div className="text-emerald-400 font-bold mt-0.5 flex items-center gap-1">
                <FileCheck2 className="w-3.5 h-3.5" />
                {chainVerify?.is_unbroken ? 'VERIFIED' : 'PENDING'}
              </div>
            </div>
          </div>
        </div>

        {/* Risk Decision Audit Log */}
        <div className="lg:col-span-2 terminal-panel rounded-2xl p-4 flex flex-col max-h-[320px]">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800/80">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              Pre-Trade Risk Audit Log
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              {auditLog?.total ?? 0} total checks
            </span>
          </div>
          <div className="overflow-y-auto space-y-2 pr-1 flex-1">
            {!auditLog || auditLog.items.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No risk decisions logged yet.</div>
            ) : (
              auditLog.items.map((item) => (
                <div
                  key={item.decision_id}
                  className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                          item.verdict === 'APPROVE'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {item.verdict}
                      </span>
                      <span className="font-bold text-slate-100">{item.symbol}</span>
                      <span className="font-mono text-[11px] text-slate-400">{item.rule_fired}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">{item.message}</p>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500 whitespace-nowrap">
                    {new Date(item.evaluated_at).toLocaleTimeString('en-IN', { hour12: false })}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Double-Entry Accounting Ledger + Notification Webhooks */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 terminal-panel rounded-2xl p-4">
          <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800/80">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-sky-400" />
              Double-Entry Accounting Ledger (INR)
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              Rev #{ledger?.current_revision ?? 0} • STT, GST, Stamp Duty & Exchange Fees
            </span>
          </div>

          <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
            {!ledger || ledger.items.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No ledger entries yet.</div>
            ) : (
              ledger.items.map((entry) => (
                <div
                  key={entry.entry_id}
                  className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 text-xs"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-semibold text-slate-100">{entry.narration}</span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {new Date(entry.posted_at).toLocaleTimeString('en-IN', { hour12: false })}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 font-mono text-[11px]">
                    {entry.postings.map((p, idx) => (
                      <div
                        key={`${entry.entry_id}-${idx}`}
                        className="flex items-center justify-between px-2 py-1 rounded bg-slate-950/60 border border-slate-800/80"
                      >
                        <span className="text-slate-400 truncate mr-2">
                          {p.account_name.split(':').slice(-1)[0]}
                        </span>
                        <span
                          className={
                            p.direction === 'DEBIT' ? 'text-emerald-400' : 'text-amber-300'
                          }
                        >
                          {p.direction === 'DEBIT' ? 'DR' : 'CR'} ₹
                          {parseFloat(p.amount).toLocaleString('en-IN', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Real-Time Alert Webhooks */}
        <form onSubmit={onSaveWebhooks} className="lg:col-span-4 terminal-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-amber-400" />
              External Trade Alerts
            </h3>
          </div>
          <p className="text-[11px] text-slate-400">
            Receive instant trade fill & stop-loss alerts on Discord or Telegram.
          </p>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Discord Webhook URL</label>
            <input
              type="url"
              placeholder="https://discord.com/api/webhooks/..."
              value={discordWebhookUrl}
              onChange={(e) => setDiscordWebhookUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Telegram Bot SendMessage URL</label>
            <input
              type="url"
              placeholder="https://api.telegram.org/bot<TOKEN>/sendMessage"
              value={telegramWebhookUrl}
              onChange={(e) => setTelegramWebhookUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Telegram Chat ID</label>
            <input
              type="text"
              placeholder="e.g. 123456789"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 font-mono"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition"
          >
            Save Alert Webhooks
          </button>
          {webhookSaved && (
            <div className="text-xs text-emerald-400 font-semibold text-center">
              Webhook configuration saved!
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
