export interface PortfolioSummary {
  equity: string;
  cash: string;
  exposure: string;
  realized_pnl: string;
  unrealized_pnl: string;
  current_drawdown_pct: string;
  high_water_mark: string;
  revision: number;
  as_of: string;
  trading_mode: string;
}

export interface PositionItem {
  symbol: string;
  quantity: string;
  average_entry_price: string;
  mark_price: string;
  market_value: string;
  unrealized_pnl: string;
  realized_pnl: string;
  updated_at: string;
  stop_loss_price?: string | null;
  take_profit_price?: string | null;
  trailing_stop_price?: string | null;
}

export interface PositionsResponse {
  total: number;
  items: PositionItem[];
}

export interface Quote {
  symbol: string;
  last_price: string;
  volume: number;
  bid_price: string | null;
  ask_price: string | null;
  bid_qty: number | null;
  ask_qty: number | null;
  timestamp: string;
  feed_mode: string;
  provenance: string;
  change?: string | null;
  change_percent?: string | null;
}

export interface Candle {
  open_time: string;
  close_time: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: number;
  interval: string;
}

export interface MarketStatus {
  is_open: boolean;
  session: string;
  reason: string;
  as_of: string;
  timezone: string;
  trading_hours: string;
}

export interface CandlesResponse {
  symbol: string;
  interval: string;
  count: number;
  candles: Candle[];
}

export interface OrderItem {
  order_id: string;
  order_request_id: string;
  idempotency_key: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  order_type: string;
  status: string;
  quantity: string;
  filled_quantity: string;
  average_fill_price: string | null;
  limit_price: string | null;
  stop_loss_price: string;
  take_profit_price: string | null;
  strategy_name: string;
  correlation_id: string;
  created_at: string;
  updated_at: string;
}

export interface OrdersResponse {
  total: number;
  limit: number;
  offset: number;
  items: OrderItem[];
}

export interface FillItem {
  fill_id: string;
  order_id: string;
  order_request_id: string;
  symbol: string;
  side: string;
  fill_price: string;
  fill_quantity: string;
  slippage_bps: string;
  stt_tax: string;
  exchange_fees: string;
  gst_tax: string;
  stamp_duty: string;
  total_fees: string;
  correlation_id: string;
  filled_at: string;
}

export interface OrderFillsResponse {
  order_id: string;
  fills: FillItem[];
}

export interface ConfiguredLimits {
  max_daily_drawdown_pct: string;
  max_position_size_pct: string;
  max_open_positions: number;
  max_orders_per_minute: number;
}

export interface RiskTelemetry {
  floor_state: 'ACTIVE' | 'HALTED' | 'UNKNOWN';
  is_floor_halted: boolean;
  current_drawdown_pct: string;
  high_water_mark_inr: string;
  equity_inr: string;
  start_of_day_equity_inr: string;
  session_date: string;
  open_positions_count: number;
  configured_limits: ConfiguredLimits;
}

export interface RiskAuditItem {
  decision_id: string;
  order_request_id: string;
  symbol: string;
  verdict: 'APPROVE' | 'REJECT' | 'HALT';
  rule_fired: string;
  reason_code: string;
  inputs_snapshot: Record<string, unknown>;
  approval_token: string | null;
  message: string;
  correlation_id: string;
  evaluated_at: string;
}

export interface RiskAuditResponse {
  total: number;
  limit: number;
  offset: number;
  items: RiskAuditItem[];
}

export interface SystemHealth {
  status: 'HEALTHY' | 'DEGRADED';
  version: string;
  trading_mode: string;
  services: {
    postgres: boolean;
    redis: boolean;
  };
  feed_heartbeats: Record<string, unknown>;
}

// --- Extended Feature Parity Types ---

export interface TechnicalAnalysisResponse {
  symbol: string;
  interval: string;
  indicators: Record<string, string>;
  signal: {
    indicator?: string;
    action?: string;
    confidence?: number;
    reasoning?: string;
    [key: string]: unknown;
  } | null;
  explanation: Record<string, unknown> | null;
}

export interface QuantStrategyResponse {
  symbol: string;
  interval: string;
  registered_strategies: string[];
  latest_signal: Record<string, unknown> | null;
  sizing_proposal: Record<string, unknown> | null;
}

export interface BacktestReportItem {
  report_id: string;
  strategy_name: string;
  strategy_version: string;
  symbol: string;
  date_range: string;
  data_source: string;
  edge_basis: string;
  is_out_of_sample: boolean;
  path: string;
  summary_markdown: string;
}

export interface BacktestRegistryResponse {
  runs_evaluated: number;
  reports: BacktestReportItem[];
}

export interface LedgerPosting {
  account_code: string;
  account_name: string;
  account_type: string;
  direction: 'DEBIT' | 'CREDIT';
  amount: string;
  sequence_num: number;
}

export interface LedgerEntryItem {
  entry_id: string;
  event_id: string;
  fill_id: string | null;
  narration: string;
  posted_at: string;
  correlation_id: string;
  postings: LedgerPosting[];
}

export interface LedgerJournalResponse {
  total: number;
  limit: number;
  offset: number;
  current_revision: number;
  items: LedgerEntryItem[];
}

export interface AgentWorkflowState {
  stage: string;
  trading_mode: string;
  symbol: string;
  last_event_correlation_id: string;
  agents: Record<string, string>;
  pipeline_steps: Array<{
    agent: string;
    step: string;
    status: string;
    description: string;
  }>;
}

export interface AuditChainVerificationResponse {
  algorithm: string;
  total_records_verified: number;
  is_unbroken: boolean;
  genesis_hash: string;
  latest_hash: string;
  message: string;
}

export interface SystemConfigResponse {
  app_env: string;
  trading_mode: string;
  live_trading_enabled: boolean;
  market_timezone: string;
  nse_market_feed_mode: string;
  risk_limits: ConfiguredLimits;
  schema_version: string;
  app_version: string;
  adrs: Array<{
    id: string;
    title: string;
    status: string;
  }>;
}

export interface SimulationMode {
  mode: 'EXCHANGE_HOURS' | 'HISTORICAL_REPLAY';
  replay_speed: number;
}

export interface ManualOrderResult {
  status: string;
  order_id: string;
  symbol: string;
  side: string;
  quantity: number;
  executed_price: string;
  total_trade_val: string;
  stt_tax: string;
  exchange_fees: string;
  gst_tax: string;
  stamp_duty: string;
  net_cash_impact: string;
  correlation_id: string;
  risk_verdict: string;
  narration: string;
}

export interface StrategyAttribution {
  strategy_name: string;
  trades_count: number;
  realized_pnl: string;
  win_rate_pct: number;
  profit_factor: number;
}

export interface QuantAnalytics {
  sharpe_ratio: number;
  sortino_ratio: number;
  profit_factor: number;
  win_rate_pct: number;
  total_trades: number;
  winning_trades: number;
  losing_trades: number;
  max_drawdown_pct: number;
  average_trade_pnl: string;
  strategies: StrategyAttribution[];
}

export interface WatchlistConstituent {
  symbol: string;
  name: string;
  last_price: string;
  change_pct: number;
  volume: number;
  rsi_14: number;
  ema_trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  volatility_atr: string;
  day_high: string;
  day_low: string;
}

export interface WatchlistHeatmapResponse {
  total_constituents: number;
  as_of: string;
  items: WatchlistConstituent[];
}

export interface BacktestRunResponse {
  run_id: string;
  strategy_name: string;
  symbol: string;
  total_return_pct: number;
  annualized_return_pct: number;
  sharpe_ratio: number;
  max_drawdown_pct: number;
  win_rate_pct: number;
  trades_executed: number;
  final_equity: string;
  status: string;
  equity_curve: Array<{ day: string; equity: number }>;
}

export interface AlertItem {
  alert_id: string;
  level: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  category: string;
  title: string;
  message: string;
  timestamp: string;
  symbol?: string;
  correlation_id?: string;
}

export interface AlertsResponse {
  total: number;
  alerts: AlertItem[];
}

export interface NotificationWebhookConfigResponse {
  telegram_configured: boolean;
  discord_configured: boolean;
  is_enabled: boolean;
  last_dispatched_at: string | null;
  status: string;
}

export interface SizingRecommendationResponse {
  symbol: string;
  recommended_shares: number;
  recommended_notional: string;
  target_equity_weight_pct: number;
  kelly_fraction: number;
  method: string;
  stop_loss_price: string;
  take_profit_price: string;
  risk_reward_ratio: number;
}

export interface AutoTradeControlResponse {
  enabled: boolean;
  status: string;
  message: string;
}

export interface ManualPredictionInstruction {
  symbol: string;
  action: 'BUY' | 'SELL' | 'HOLD';
  confidence_pct: number;
  recommended_shares: number;
  entry_price: string;
  target_price: string;
  stop_loss_price: string;
  estimated_profit: string;
  potential_loss: string;
  risk_reward_ratio: string;
  strategy_source: string;
  reasoning: string;
  urgency: 'HIGH' | 'MEDIUM' | 'LOW';
  timestamp: string;
}



export interface PriceTrajectoryDay {
  day: number;
  date: string;
  q05_bear: number;
  q25_lower: number;
  q50_median: number;
  q75_upper: number;
  q95_bull: number;
}

export interface TenDayForecastResponse {
  symbol: string;
  current_price: number;
  daily_volatility_pct: number;
  annualized_volatility_pct: number;
  drift_pct: number;
  hurst_exponent: number;
  market_regime: 'TRENDING_BULL' | 'TRENDING_BEAR' | 'MEAN_REVERTING' | 'RANDOM_WALK';
  ten_day_expected_return_pct: number;
  ten_day_bull_target: number;
  ten_day_bear_floor: number;
  swing_conviction: 'STRONG_BUY' | 'ACCUMULATE' | 'NEUTRAL' | 'TRIM' | 'EXIT';
  rationale: string;
  trajectory: PriceTrajectoryDay[];
}

export interface PanicSquareOffResponse {
  status: string;
  positions_closed: number;
  orders_cancelled: number;
  net_realized_cash: string;
  message: string;
  timestamp: string;
}

export interface MonthlyReturnItem {
  year: number;
  returns: Record<string, number>;
}

export interface QuantStatsTearSheetResponse {
  cagr_pct: number;
  sharpe_ratio: number;
  sortino_ratio: number;
  max_drawdown_pct: number;
  var_95_pct: number;
  cvar_expected_shortfall_pct: number;
  calmar_ratio: number;
  beta_to_nifty: number;
  alpha_annualized_pct: number;
  win_rate_pct: number;
  profit_factor: number;
  monthly_matrix: MonthlyReturnItem[];
}

export interface ConfluenceItem {
  symbol: string;
  price: string;
  change_pct: number;
  regime: string;
  signal_direction: string;
  confidence: number;
  strategies_long: string[];
  mtf?: {
    m5: 'UP' | 'DOWN';
    m15: 'UP' | 'DOWN';
    h1: 'UP' | 'DOWN';
  };
  ema_9: number | null;
  ema_21: number | null;
  ema_50: number | null;
  rsi_14: number | null;
  macd_hist: number | null;
  adx: number | null;
  atr_14: number | null;
  vwap: number | null;
  suggested_sl: string;
  suggested_tp: string;
  rr_ratio: string;
  action: 'BUY_SIGNAL' | 'EXIT_SIGNAL' | 'HOLD' | 'AVOID' | 'WARMUP';
  reason: string;
  gates?: {
    trend_ok: boolean;
    confluence_ok: boolean;
    momentum_ok: boolean;
    candle_ok: boolean;
    news_ok: boolean;
    replay_ok?: boolean;
    orb_breakout?: boolean;
    p_target?: number;
    p_stop?: number;
    news_note?: string;
  };
  updated_at: string;
}

export interface ConfluenceResponse {
  items: ConfluenceItem[];
  count: number;
}

export interface TaxSummary {
  fills_count: number;
  total_stt: string;
  total_exchange: string;
  total_gst: string;
  total_stamp: string;
  total_fees: string;
}
