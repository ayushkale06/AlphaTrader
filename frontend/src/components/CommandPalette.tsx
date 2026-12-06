import React, { useEffect, useState } from 'react';
import { Activity, Bot, Briefcase, Cpu, Flame, Search, ShieldAlert } from 'lucide-react';
import type { ConfluenceItem } from '../types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  confluenceList: ConfluenceItem[];
  onSelectSymbol: (sym: string) => void;
  onSelectTab: (tab: 'desk' | 'positions' | 'strategy' | 'risk') => void;
  onToggleAutotrade: () => void;
  autotradeEnabled: boolean;
  onOpenSquareOff: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  confluenceList,
  onSelectSymbol,
  onSelectTab,
  onToggleAutotrade,
  autotradeEnabled,
  onOpenSquareOff,
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const actions = [
    {
      id: 'tab-desk',
      label: 'Go to Live Desk',
      hint: 'Shortcut 1',
      icon: Activity,
      run: () => onSelectTab('desk'),
    },
    {
      id: 'tab-positions',
      label: 'Go to Portfolio & Positions',
      hint: 'Shortcut 2',
      icon: Briefcase,
      run: () => onSelectTab('positions'),
    },
    {
      id: 'tab-strategy',
      label: 'Go to Strategy & Backtest',
      hint: 'Shortcut 3',
      icon: Cpu,
      run: () => onSelectTab('strategy'),
    },
    {
      id: 'tab-risk',
      label: 'Go to Risk & Ledger',
      hint: 'Shortcut 4',
      icon: ShieldAlert,
      run: () => onSelectTab('risk'),
    },
    {
      id: 'toggle-bot',
      label: autotradeEnabled ? 'Pause Autopilot Trading' : 'Resume Autopilot Trading',
      hint: 'Bot Control',
      icon: Bot,
      run: onToggleAutotrade,
    },
    {
      id: 'square-off',
      label: 'Emergency Square Off All Positions',
      hint: 'Risk Action',
      icon: Flame,
      run: onOpenSquareOff,
    },
  ].filter((a) => !q || a.label.toLowerCase().includes(q));

  const matchedSymbols = confluenceList.filter(
    (c) => !q || c.symbol.toLowerCase().includes(q),
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center pt-20 p-4"
      onClick={onClose}
    >
      <div
        className="terminal-panel rounded-2xl max-w-lg w-full overflow-hidden border border-sky-500/40 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-800">
          <Search className="w-4 h-4 text-sky-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to symbol (RELIANCE, TCS) or command..."
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {matchedSymbols.length > 0 && (
            <div className="px-2 py-1 text-[10px] font-mono uppercase text-slate-500">
              NIFTY-10 Symbols
            </div>
          )}
          {matchedSymbols.slice(0, 6).map((item) => (
            <button
              key={item.symbol}
              type="button"
              onClick={() => {
                onSelectSymbol(item.symbol);
                onSelectTab('desk');
                onClose();
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs hover:bg-sky-500/15 text-slate-200 transition-colors"
            >
              <span className="font-bold">{item.symbol}</span>
              <span className="font-mono text-slate-400">
                ₹{parseFloat(item.price).toFixed(2)} ({item.change_pct >= 0 ? '+' : ''}
                {item.change_pct.toFixed(2)}%)
              </span>
            </button>
          ))}

          {actions.length > 0 && (
            <div className="px-2 pt-2 pb-1 text-[10px] font-mono uppercase text-slate-500">
              Commands
            </div>
          )}
          {actions.map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.id}
                type="button"
                onClick={() => {
                  act.run();
                  onClose();
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs hover:bg-slate-800/80 text-slate-200 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5 text-emerald-400" />
                  {act.label}
                </span>
                <span className="text-[10px] font-mono text-slate-500">{act.hint}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
