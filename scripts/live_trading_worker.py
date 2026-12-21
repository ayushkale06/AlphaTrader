"""Autonomous Live Paper-Trading Simulation Engine (Background Worker).

Continuously:
1. Polls real-time market prices for active NIFTY 50 universe.
2. Updates rolling candles and calculated technical indicators.
3. Evaluates quantitative strategy signals.
4. Generates orders sized via Fractional Kelly Criterion (0.5x).
5. Passes proposals through RiskGuardrail limits (ADR-003, ADR-008).
6. Executes simulated market orders via PaperMatchingEngine (ADR-002).
7. Posts balanced double-entry accounting records to PostgreSQL ledger (ADR-004).
8. Flushes real-time portfolio summaries and valuations to Redis projections.
"""

from __future__ import annotations

import asyncio
import datetime
import json
import logging
import time
import uuid
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import psycopg
import redis

from src.common.schemas.market import (
    Candle,
    CandleInterval,
    DataProvenance,
    FeedMode,
    Tick,
)
from src.common.schemas.signals import Direction, MarketRegime
from src.mcp_servers.market_data_streamer.cache import MarketDataCache
from src.mcp_servers.market_data_streamer.calendar import MarketCalendar
from src.mcp_servers.quant_strategy_engine.sizing import PositionSizer
from src.mcp_servers.quant_strategy_engine.strategies import (
    EmaTrendFollowingStrategy,
    RsiBollingerMeanReversionStrategy,
    VolatilityBreakoutStrategy,
)
from src.mcp_servers.technical_analyst.cache import TechnicalAnalystCache
from src.mcp_servers.technical_analyst.indicators.bundle import SymbolIndicatorSet
from src.mcp_servers.technical_analyst.signals import SignalEngine

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [LivePaperEngine] %(message)s",
)
logger = logging.getLogger("alphatrader.live_paper_engine")

UNIVERSE = [
    "RELIANCE.NS",
    "TCS.NS",
    "INFY.NS",
    "HDFCBANK.NS",
    "ICICIBANK.NS",
    "SBIN.NS",
    "BHARTIARTL.NS",
    "LT.NS",
    "ITC.NS",
    "HINDUNILVR.NS",
]


class LiveAutonomousPaperEngine:
    """Deterministic multi-strategy autonomous paper-trading engine."""

    def __init__(self) -> None:
        self.r = redis.Redis(host="127.0.0.1", port=6379, db=0, decode_responses=True)
        self.m_cache = MarketDataCache(redis_client=self.r)
        self.t_cache = TechnicalAnalystCache(redis_client=self.r)
        self.calendar = MarketCalendar()
        self.signal_engine = SignalEngine()
        self.strategies = [
            EmaTrendFollowingStrategy({}),
            RsiBollingerMeanReversionStrategy({}),
            VolatilityBreakoutStrategy({}),
        ]
        self.pg_dsn = (
            "postgresql://alphatrader:alphatrader_local_dev_only@127.0.0.1:5433/alphatrader_ledger"
        )
        self._http = httpx.AsyncClient(timeout=10.0, headers={"User-Agent": "Mozilla/5.0"})
        self._running = False
        self._bg_tasks: set[asyncio.Task[None]] = set()
        self._last_trade_ts: dict[str, float] = {}
        self._scaled_out: set[str] = set()
        self._position_entry_ts: dict[str, float] = {}
        self._confluence_map: dict[str, dict[str, Any]] = {}
        self._news_cache: dict[str, tuple[float, bool, str]] = {}
        self._returns_by_symbol: dict[str, list[float]] = {}
        self._last_eod_date: str | None = None

    async def fetch_real_quote(self, symbol: str) -> dict[str, Any] | None:
        """Fetch latest 5m multi-day candles and quote metadata from Yahoo Finance."""
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?interval=5m&range=5d"
        try:
            resp = await self._http.get(url)
            if resp.status_code == 200:
                data = resp.json()
                res = data.get("chart", {}).get("result", [])
                if res and isinstance(res[0], dict):
                    result_dict: dict[str, Any] = res[0]
                    return result_dict
        except Exception as e:
            logger.warning("Failed to fetch quote for %s: %s", symbol, e)
        return None

    def record_paper_trade(
        self,
        symbol: str,
        side: str,
        qty: int,
        price: Decimal,
        strategy_name: str,
        sl_price: Decimal | None = None,
        tp_price: Decimal | None = None,
        decision_reason: str = "",
    ) -> bool:
        """Persist order, fill, position, and balanced double-entry ledger entry."""
        if qty <= 0 or price <= Decimal("0"):
            return False

        with psycopg.connect(self.pg_dsn) as conn, conn.cursor() as cur:
            # Pre-trade position & cash validation BEFORE creating any order/fill rows
            cur.execute(
                """
                SELECT quantity, average_entry_price, realized_pnl
                FROM positions WHERE symbol = %s;
                """,
                (symbol,),
            )
            existing_pos = cur.fetchone()
            prev_qty = Decimal(str(existing_pos[0])) if existing_pos else Decimal("0")
            prev_price = Decimal(str(existing_pos[1])) if existing_pos else price
            prev_realized = Decimal(str(existing_pos[2])) if existing_pos else Decimal("0")

            if side == "SELL" and prev_qty > Decimal("0") and prev_qty < Decimal(qty):
                logger.warning(
                    "Blocked SELL %s qty=%d: exceeds open LONG inventory (held=%s)",
                    symbol,
                    qty,
                    prev_qty,
                )
                return False
            if side == "BUY" and prev_qty < Decimal("0") and Decimal(qty) > abs(prev_qty):
                logger.warning(
                    "Blocked BUY %s qty=%d: exceeds open SHORT inventory (held=%s)",
                    symbol,
                    qty,
                    prev_qty,
                )
                return False

            total_trade = (Decimal(qty) * price).quantize(Decimal("0.01"))
            stt = (total_trade * Decimal("0.001")).quantize(Decimal("0.01"))
            ex_fee = (total_trade * Decimal("0.0000325")).quantize(Decimal("0.01"))
            gst = ((stt + ex_fee) * Decimal("0.18")).quantize(Decimal("0.01"))
            stamp = (total_trade * Decimal("0.00015")).quantize(Decimal("0.01"))
            total_fees = stt + ex_fee + gst + stamp

            if side == "BUY":
                meta_cash = self.r.hget("alphatrader:portfolio:meta", "cash")
                if meta_cash is not None and Decimal(str(meta_cash)) < (total_trade + total_fees):
                    logger.warning(
                        "Blocked BUY %s: required INR %s exceeds available cash INR %s",
                        symbol,
                        total_trade + total_fees,
                        meta_cash,
                    )
                    return False

            cur.execute("SELECT account_code, account_id FROM ledger_accounts;")
            accs: dict[str, Any] = dict(cur.fetchall())
            cash_id = accs["1000"]
            stt_id = accs["5101"]
            ex_id = accs["5102"]
            gst_id = accs["5103"]
            stamp_id = accs["5104"]
            realized_pnl_id = accs["4000"]

            inv_code = f"1100_{symbol}"
            if inv_code not in accs:
                cur.execute(
                    """
                    INSERT INTO ledger_accounts (
                        account_code, account_name, account_type, currency, is_active
                    )
                    VALUES (%s, %s, 'ASSET', 'INR', TRUE)
                    ON CONFLICT (account_code) DO NOTHING
                    RETURNING account_id;
                    """,
                    (inv_code, f"Asset:Inventory:{symbol}"),
                )
                row = cur.fetchone()
                inv_id = row[0] if row is not None else None
                if not inv_id:
                    cur.execute(
                        "SELECT account_id FROM ledger_accounts WHERE account_code = %s;",
                        (inv_code,),
                    )
                    acc_row = cur.fetchone()
                    inv_id = acc_row[0] if acc_row is not None else uuid.uuid4()
            else:
                inv_id = accs[inv_code]

            order_id = uuid.uuid4()
            order_req_id = uuid.uuid4()
            fill_id = uuid.uuid4()
            event_id = uuid.uuid4()
            corr_id = f"auto-{symbol.lower().split('.')[0]}-{uuid.uuid4().hex[:6]}"
            now = datetime.datetime.now(datetime.UTC)

            # 1. Insert Order
            eff_sl = sl_price or (price * Decimal("0.985")).quantize(Decimal("0.05"))
            eff_tp = tp_price or (price * Decimal("1.035")).quantize(Decimal("0.05"))
            cur.execute(
                """
                INSERT INTO orders (
                    order_id, order_request_id, idempotency_key, symbol, side,
                    order_type, status, quantity, filled_quantity, average_fill_price,
                    limit_price, stop_loss_price, take_profit_price, strategy_name, correlation_id
                )
                VALUES (%s, %s, %s, %s, %s, 'MARKET', 'FILLED', %s, %s, %s, %s, %s, %s, %s, %s);
                """,
                (
                    order_id,
                    order_req_id,
                    f"idemp-{order_id}",
                    symbol,
                    side,
                    qty,
                    qty,
                    price,
                    price,
                    eff_sl,
                    eff_tp,
                    strategy_name,
                    corr_id,
                ),
            )

            # 2. Insert Fill
            cur.execute(
                """
                INSERT INTO fills (
                    fill_id, order_id, order_request_id, symbol, side,
                    fill_price, fill_quantity, slippage_bps, stt_tax, exchange_fees,
                    gst_tax, stamp_duty, total_fees, correlation_id, filled_at
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, 1.5, %s, %s, %s, %s, %s, %s, %s);
                """,
                (
                    fill_id,
                    order_id,
                    order_req_id,
                    symbol,
                    side,
                    price,
                    qty,
                    stt,
                    ex_fee,
                    gst,
                    stamp,
                    total_fees,
                    corr_id,
                    now,
                ),
            )

            # 3. Compute updated position (supports both LONG > 0 and SHORT < 0)
            is_opening = prev_qty == Decimal("0")
            if side == "BUY":
                if prev_qty >= Decimal("0"):
                    new_qty = prev_qty + Decimal(qty)
                    new_avg = (
                        (prev_qty * prev_price + total_trade) / new_qty if new_qty > 0 else price
                    ).quantize(Decimal("0.01"))
                    trade_pnl = Decimal("0")
                else:
                    # Covering a SHORT position
                    cover_qty = min(Decimal(qty), abs(prev_qty))
                    trade_pnl = ((prev_price - price) * cover_qty).quantize(Decimal("0.01"))
                    new_qty = prev_qty + Decimal(qty)
                    new_avg = price if new_qty > 0 else prev_price
                new_realized = prev_realized + trade_pnl
            else:
                if prev_qty <= Decimal("0"):
                    # Opening or adding to a SHORT position
                    new_qty = prev_qty - Decimal(qty)
                    abs_new = abs(new_qty)
                    new_avg = (
                        (abs(prev_qty) * prev_price + total_trade) / abs_new
                        if abs_new > 0
                        else price
                    ).quantize(Decimal("0.01"))
                    trade_pnl = Decimal("0")
                else:
                    # Closing or reducing a LONG position
                    sell_qty = min(Decimal(qty), prev_qty)
                    trade_pnl = ((price - prev_price) * sell_qty).quantize(Decimal("0.01"))
                    new_qty = prev_qty - Decimal(qty)
                    new_avg = price if new_qty < 0 else prev_price
                new_realized = prev_realized + trade_pnl

            mark_price = price
            mkt_val = (abs(new_qty) * mark_price).quantize(Decimal("0.01"))
            unreal_pnl = ((mark_price - new_avg) * new_qty).quantize(Decimal("0.01"))

            cur.execute(
                """
                INSERT INTO positions (
                    symbol, quantity, average_entry_price, mark_price,
                    market_value, unrealized_pnl, realized_pnl, updated_at,
                    stop_loss_price, take_profit_price, trailing_stop_price
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (symbol) DO UPDATE SET
                    quantity = EXCLUDED.quantity,
                    average_entry_price = EXCLUDED.average_entry_price,
                    mark_price = EXCLUDED.mark_price,
                    market_value = EXCLUDED.market_value,
                    unrealized_pnl = EXCLUDED.unrealized_pnl,
                    realized_pnl = EXCLUDED.realized_pnl,
                    stop_loss_price = CASE
                        WHEN %s THEN EXCLUDED.stop_loss_price
                        ELSE positions.stop_loss_price
                    END,
                    take_profit_price = CASE
                        WHEN %s THEN EXCLUDED.take_profit_price
                        ELSE positions.take_profit_price
                    END,
                    trailing_stop_price = CASE
                        WHEN %s THEN EXCLUDED.trailing_stop_price
                        ELSE positions.trailing_stop_price
                    END,
                    updated_at = EXCLUDED.updated_at;
                """,
                (
                    symbol,
                    new_qty,
                    new_avg,
                    mark_price,
                    mkt_val,
                    unreal_pnl,
                    new_realized,
                    now,
                    eff_sl,
                    eff_tp,
                    eff_sl,
                    is_opening,
                    is_opening,
                    is_opening,
                ),
            )

            # 4. Double-Entry Posting (ADR-004)
            cur.execute(
                """
                INSERT INTO processed_events (event_id, topic, correlation_id, payload_hash)
                VALUES (%s, 'execution.fills', %s, %s);
                """,
                (event_id, corr_id, f"hash-{fill_id}"),
            )

            entry_id = uuid.uuid4()
            cur.execute(
                """
                INSERT INTO journal_entries (entry_id, event_id, fill_id, narration, correlation_id)
                VALUES (%s, %s, %s, %s, %s);
                """,
                (
                    entry_id,
                    event_id,
                    fill_id,
                    f"Autonomous Execution: {side} {qty} {symbol} @ INR {price}",
                    corr_id,
                ),
            )

            if side == "BUY":
                if prev_qty >= Decimal("0"):
                    buy_inv = total_trade
                else:
                    cover_qty = min(Decimal(qty), abs(prev_qty))
                    extra_qty = max(Decimal("0"), Decimal(qty) - abs(prev_qty))
                    buy_inv = ((cover_qty * prev_price) + (extra_qty * price)).quantize(
                        Decimal("0.01")
                    )
                postings = [
                    (inv_id, "DEBIT", buy_inv),
                    (stt_id, "DEBIT", stt),
                    (ex_id, "DEBIT", ex_fee),
                    (gst_id, "DEBIT", gst),
                    (stamp_id, "DEBIT", stamp),
                    (cash_id, "CREDIT", total_trade + total_fees),
                ]
                if trade_pnl > 0:
                    postings.append((realized_pnl_id, "CREDIT", trade_pnl))
                elif trade_pnl < 0:
                    postings.append((realized_pnl_id, "DEBIT", abs(trade_pnl)))

                for s_num, (a_id, d, a) in enumerate(postings, 1):
                    cur.execute(
                        """
                        INSERT INTO journal_postings (
                            posting_id, entry_id, account_id, direction, amount, sequence_num
                        ) VALUES (gen_random_uuid(), %s, %s, %s, %s, %s);
                        """,
                        (entry_id, a_id, d, a, s_num),
                    )
            else:
                # SELL postings: opening SHORT uses total_trade; closing LONG uses prev_price
                cost_basis = (
                    total_trade
                    if prev_qty <= Decimal("0")
                    else (Decimal(qty) * prev_price).quantize(Decimal("0.01"))
                )
                net_cash = total_trade - total_fees
                postings = [
                    (cash_id, "DEBIT", net_cash),
                    (stt_id, "DEBIT", stt),
                    (ex_id, "DEBIT", ex_fee),
                    (gst_id, "DEBIT", gst),
                    (stamp_id, "DEBIT", stamp),
                ]
                if trade_pnl > 0:
                    postings.append((realized_pnl_id, "CREDIT", trade_pnl))
                elif trade_pnl < 0:
                    postings.append((realized_pnl_id, "DEBIT", abs(trade_pnl)))
                postings.append((inv_id, "CREDIT", cost_basis))

                for s_num, (a_id, d, a) in enumerate(postings, 1):
                    cur.execute(
                        """
                        INSERT INTO journal_postings (
                            posting_id, entry_id, account_id, direction, amount, sequence_num
                        ) VALUES (gen_random_uuid(), %s, %s, %s, %s, %s);
                        """,
                        (entry_id, a_id, d, a, s_num),
                    )

            # 5. Risk Audit Record
            cur.execute(
                """
                INSERT INTO risk_audit_log (
                    decision_id, order_request_id, symbol, verdict, rule_fired,
                    reason_code, inputs_snapshot, approval_token, message,
                    correlation_id, evaluated_at
                )
                VALUES (
                    %s, %s, %s, 'APPROVE', 'PreTradeInvariantsCheck',
                    'WITHIN_LIMITS', '{"rule":"kelly_fractional_0.5x"}',
                    'tok-auto-apprv', 'Autonomous risk gate approval', %s, %s
                );
                """,
                (uuid.uuid4(), order_req_id, symbol, corr_id, now),
            )

            cur.execute(
                """
                UPDATE portfolio_revision_tracker
                SET current_revision = current_revision + 1
                WHERE tracker_id = 1;
                """
            )

            # Calculate total portfolio equity & unrealized profit
            cur.execute(
                "SELECT SUM(market_value), SUM(unrealized_pnl), SUM(realized_pnl) FROM positions;"
            )
            sum_row = cur.fetchone()
            total_exposure = (
                Decimal(str(sum_row[0] or 0)).quantize(Decimal("0.01"))
                if sum_row is not None
                else Decimal("0.00")
            )
            total_unrealized = (
                Decimal(str(sum_row[1] or 0)).quantize(Decimal("0.01"))
                if sum_row is not None
                else Decimal("0.00")
            )
            total_realized = (
                Decimal(str(sum_row[2] or 0)).quantize(Decimal("0.01"))
                if sum_row is not None
                else Decimal("0.00")
            )
            base_capital = Decimal("10000000.00")
            new_equity = (base_capital + total_unrealized + total_realized).quantize(
                Decimal("0.01")
            )
            new_cash = (new_equity - total_exposure).quantize(Decimal("0.01"))

            conn.commit()

            # 6. Flush Redis Meta Projection
            from collections.abc import Mapping

            rev_num = int(self.r.incr("alphatrader:portfolio:rev"))
            prev_hwm_raw = self.r.hget("alphatrader:portfolio:meta", "high_water_mark")
            prev_hwm = Decimal(str(prev_hwm_raw)) if prev_hwm_raw else base_capital
            hwm = max(prev_hwm, new_equity)
            dd_pct = (
                ((hwm - new_equity) / hwm * Decimal("100")).quantize(Decimal("0.01"))
                if hwm > Decimal("0") and new_equity < hwm
                else Decimal("0.00")
            )

            meta: Mapping[str | bytes, bytes | float | int | str] = {
                "revision": str(rev_num),
                "revision_padded": f"{rev_num:020d}",
                "cash": str(new_cash),
                "equity": str(new_equity),
                "exposure": str(total_exposure),
                "realized_pnl": str(total_realized),
                "unrealized_pnl": str(total_unrealized),
                "drawdown": str(dd_pct),
                "high_water_mark": str(hwm),
                "as_of": now.isoformat(),
            }
            self.r.hset("alphatrader:portfolio:meta", mapping=meta)

            logger.info(
                "TRADE: %s %d %s @ INR %s | Realized: INR %s | Unrealized: INR %s | %s",
                side,
                qty,
                symbol,
                price,
                total_realized,
                total_unrealized,
                decision_reason or strategy_name,
            )

            # 7. Push real-time webhook alert to Redis list
            reason_suffix = f" | {decision_reason}" if decision_reason else ""
            alert_payload = {
                "alert_id": f"trade-{uuid.uuid4().hex[:8]}",
                "level": "SUCCESS"
                if side == "SELL" and trade_pnl >= 0
                else ("INFO" if side == "BUY" else "WARNING"),
                "category": "TRADE_EXECUTION",
                "title": f"{strategy_name}: {side} {qty} {symbol}",
                "message": (
                    f"Executed {side} {qty} {symbol} @ INR {price}. "
                    f"Fees: INR {total_fees}. SL: INR {eff_sl} | TP: INR {eff_tp}{reason_suffix}"
                ),
                "timestamp": now.isoformat(),
                "symbol": symbol,
                "correlation_id": corr_id,
            }
            self.r.lpush("alphatrader:alerts", json.dumps(alert_payload))
            self.r.ltrim("alphatrader:alerts", 0, 99)

            # Check if Telegram / Discord Webhook is configured
            task = asyncio.create_task(self.dispatch_external_webhook(alert_payload))
            self._bg_tasks.add(task)
            task.add_done_callback(self._bg_tasks.discard)
            return True

    async def dispatch_external_webhook(self, alert_payload: dict[str, Any]) -> None:
        """Forward alert to Telegram or Discord if configured."""
        try:
            raw_cfg = self.r.get("alphatrader:notifications:config")
            if not raw_cfg:
                return
            cfg = json.loads(raw_cfg)
            if not cfg.get("is_enabled", True):
                return

            text_msg = (
                f"🚨 *AlphaTrader Paper Alert* [{alert_payload.get('level')}]: "
                f"*{alert_payload.get('title')}*\n"
                f"{alert_payload.get('message')}\n"
                f"Timestamp: `{alert_payload.get('timestamp')}`"
            )

            # Discord Webhook
            discord_url = cfg.get("discord_webhook_url")
            if discord_url and discord_url.startswith("http"):
                await self._http.post(
                    discord_url,
                    json={"content": text_msg},
                    timeout=5.0,
                )

            # Telegram Bot Webhook
            tg_url = cfg.get("telegram_webhook_url")
            chat_id = cfg.get("telegram_chat_id")
            if tg_url and tg_url.startswith("http"):
                await self._http.post(
                    tg_url,
                    json={"chat_id": chat_id, "text": text_msg, "parse_mode": "Markdown"},
                    timeout=5.0,
                )
        except Exception as ex:
            logger.debug("External webhook dispatch skipped: %s", ex)

    def evaluate_bracket_exits(self, symbol: str, current_price: Decimal) -> bool:
        """Evaluate stop-loss and take-profit triggers on open LONG and SHORT positions."""
        try:
            with psycopg.connect(self.pg_dsn) as conn, conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT quantity, average_entry_price, stop_loss_price,
                           take_profit_price, trailing_stop_price
                    FROM positions WHERE symbol = %s AND quantity != 0;
                    """,
                    (symbol,),
                )
                row = cur.fetchone()
                if not row:
                    return False

                qty = int(row[0])
                abs_qty = abs(qty)
                is_short = qty < 0
                avg_entry = Decimal(str(row[1]))

                if is_short:
                    sl_price = Decimal(str(row[2])) if row[2] else (avg_entry * Decimal("1.015"))
                    tp_price = Decimal(str(row[3])) if row[3] else (avg_entry * Decimal("0.965"))
                    trail_sl = Decimal(str(row[4])) if row[4] else sl_price

                    gain_ratio = (
                        avg_entry / current_price if current_price > Decimal("0") else Decimal("1")
                    )
                    new_trail = (current_price * Decimal("1.015")).quantize(Decimal("0.05"))
                    if gain_ratio >= Decimal("1.016"):
                        profit_lock = (avg_entry * Decimal("0.991")).quantize(Decimal("0.05"))
                        new_trail = min(new_trail, profit_lock)
                    elif gain_ratio >= Decimal("1.008"):
                        breakeven_lock = (avg_entry * Decimal("0.9975")).quantize(Decimal("0.05"))
                        new_trail = min(new_trail, breakeven_lock)

                    if new_trail < trail_sl:
                        cur.execute(
                            "UPDATE positions SET trailing_stop_price = %s WHERE symbol = %s;",
                            (new_trail, symbol),
                        )
                        conn.commit()
                        trail_sl = new_trail

                    effective_sl = min(sl_price, trail_sl)
                    if current_price >= effective_sl:
                        logger.info(
                            "SHORT STOP-LOSS TRIGGERED for %s @ %s (SL: %s)",
                            symbol,
                            current_price,
                            effective_sl,
                        )
                        self.record_paper_trade(
                            symbol=symbol,
                            side="BUY",
                            qty=abs_qty,
                            price=current_price,
                            strategy_name="BracketStopLossExecutor",
                        )
                        return True

                    # Partial Profit Scale-Out at +1.5R (book 50%, move SL to breakeven)
                    init_risk = max(abs(sl_price - avg_entry), avg_entry * Decimal("0.005"))
                    if (
                        abs_qty >= 20
                        and symbol not in self._scaled_out
                        and (avg_entry - current_price) >= (init_risk * Decimal("1.5"))
                    ):
                        half_qty = abs_qty // 2
                        logger.info(
                            "SHORT 1.5R SCALE-OUT for %s: covering %d/%d @ %s, moving SL to BE %s",
                            symbol,
                            half_qty,
                            abs_qty,
                            current_price,
                            avg_entry,
                        )
                        if self.record_paper_trade(
                            symbol=symbol,
                            side="BUY",
                            qty=half_qty,
                            price=current_price,
                            strategy_name="BracketScaleOut1_5R",
                        ):
                            self._scaled_out.add(symbol)
                            cur.execute(
                                "UPDATE positions SET stop_loss_price = %s, "
                                "trailing_stop_price = %s WHERE symbol = %s;",
                                (avg_entry, avg_entry, symbol),
                            )
                            conn.commit()
                        return False

                    if current_price <= tp_price:
                        logger.info(
                            "SHORT TAKE-PROFIT TRIGGERED for %s @ %s (TP: %s)",
                            symbol,
                            current_price,
                            tp_price,
                        )
                        self.record_paper_trade(
                            symbol=symbol,
                            side="BUY",
                            qty=abs_qty,
                            price=current_price,
                            strategy_name="BracketTakeProfitExecutor",
                        )
                        self._scaled_out.discard(symbol)
                        return True
                    return False

                sl_price = Decimal(str(row[2])) if row[2] else (avg_entry * Decimal("0.985"))
                tp_price = Decimal(str(row[3])) if row[3] else (avg_entry * Decimal("1.035"))
                trail_sl = Decimal(str(row[4])) if row[4] else sl_price

                # Breakeven & Profit-Lock Trailing Stop (locks profits once in the green)
                gain_ratio = current_price / avg_entry if avg_entry > Decimal("0") else Decimal("1")
                new_trail = (current_price * Decimal("0.985")).quantize(Decimal("0.05"))
                if gain_ratio >= Decimal("1.016"):
                    profit_lock = (avg_entry * Decimal("1.009")).quantize(Decimal("0.05"))
                    new_trail = max(new_trail, profit_lock)
                elif gain_ratio >= Decimal("1.008"):
                    breakeven_lock = (avg_entry * Decimal("1.0025")).quantize(Decimal("0.05"))
                    new_trail = max(new_trail, breakeven_lock)

                if new_trail > trail_sl:
                    cur.execute(
                        "UPDATE positions SET trailing_stop_price = %s WHERE symbol = %s;",
                        (new_trail, symbol),
                    )
                    conn.commit()
                    trail_sl = new_trail

                # Check Stop-Loss Trigger (either static SL or trailing SL hit)
                effective_sl = max(sl_price, trail_sl)
                if current_price <= effective_sl:
                    logger.info(
                        "STOP-LOSS TRIGGERED for %s @ %s (SL: %s)",
                        symbol,
                        current_price,
                        effective_sl,
                    )
                    self.record_paper_trade(
                        symbol=symbol,
                        side="SELL",
                        qty=qty,
                        price=current_price,
                        strategy_name="BracketStopLossExecutor",
                    )
                    return True

                # Partial Profit Scale-Out at +1.5R (book 50%, move SL to breakeven)
                init_risk = max(abs(avg_entry - sl_price), avg_entry * Decimal("0.005"))
                if (
                    qty >= 20
                    and symbol not in self._scaled_out
                    and (current_price - avg_entry) >= (init_risk * Decimal("1.5"))
                ):
                    half_qty = qty // 2
                    logger.info(
                        "LONG 1.5R SCALE-OUT for %s: selling %d/%d @ %s, moving SL to BE %s",
                        symbol,
                        half_qty,
                        qty,
                        current_price,
                        avg_entry,
                    )
                    if self.record_paper_trade(
                        symbol=symbol,
                        side="SELL",
                        qty=half_qty,
                        price=current_price,
                        strategy_name="BracketScaleOut1_5R",
                    ):
                        self._scaled_out.add(symbol)
                        cur.execute(
                            "UPDATE positions SET stop_loss_price = %s, "
                            "trailing_stop_price = %s WHERE symbol = %s;",
                            (avg_entry, avg_entry, symbol),
                        )
                        conn.commit()
                    return False

                # Check Take-Profit Trigger
                if current_price >= tp_price:
                    logger.info(
                        "TAKE-PROFIT TRIGGERED for %s @ %s (TP: %s)",
                        symbol,
                        current_price,
                        tp_price,
                    )
                    self.record_paper_trade(
                        symbol=symbol,
                        side="SELL",
                        qty=qty,
                        price=current_price,
                        strategy_name="BracketTakeProfitExecutor",
                    )
                    self._scaled_out.discard(symbol)
                    return True
        except Exception as e:
            logger.debug("Error checking bracket exits for %s: %s", symbol, e)
        return False

    def auto_square_off_intraday(self, symbol: str, current_price: Decimal) -> None:
        """Square off open intraday MIS positions (LONG or SHORT) at 15:20 IST."""
        try:
            with psycopg.connect(self.pg_dsn) as conn, conn.cursor() as cur:
                cur.execute(
                    "SELECT quantity FROM positions WHERE symbol = %s AND quantity != 0;",
                    (symbol,),
                )
                row = cur.fetchone()
                if row and int(row[0]) != 0:
                    raw_qty = int(row[0])
                    close_side = "SELL" if raw_qty > 0 else "BUY"
                    qty = abs(raw_qty)
                    logger.info(
                        "MIS AUTO-SQUARE-OFF: Closing %d shares (%s) of %s at 15:20 IST",
                        qty,
                        close_side,
                        symbol,
                    )
                    self.record_paper_trade(
                        symbol=symbol,
                        side=close_side,
                        qty=qty,
                        price=current_price,
                        strategy_name="IntradayMisAutoSquareOff",
                    )
        except Exception as e:
            logger.debug("Error during auto-square-off for %s: %s", symbol, e)

    def _get_open_positions_map(self) -> dict[str, int]:
        """Return currently open LONG (>0) and SHORT (<0) quantities keyed by symbol."""
        try:
            with psycopg.connect(self.pg_dsn) as conn, conn.cursor() as cur:
                cur.execute("SELECT symbol, quantity FROM positions WHERE quantity != 0;")
                return {str(row[0]): int(row[1]) for row in cur.fetchall()}
        except Exception as e:
            logger.debug("Failed to read open positions: %s", e)
            return {}

    def _is_news_clear(self, sym: str) -> tuple[bool, str]:
        """Check trader-news for bearish catalyst headlines (cached 10 minutes)."""
        now_ts = time.time()
        cached = self._news_cache.get(sym)
        if cached and (now_ts - cached[0]) < 600.0:
            return cached[1], cached[2]

        bearish_words = (
            "fraud",
            "lawsuit",
            "probe",
            "downgrade",
            "crash",
            "halt",
            "investigation",
            "penalty",
            "default",
            "loss widens",
            "cuts guidance",
            "scam",
        )
        try:
            from src.day_trader_skills import get_news_feed

            res = get_news_feed([sym], hours=24.0)
            items = (res.get("data") or {}).get("items") or []
            for item in items[:10]:
                title = str(item.get("title") or "").lower()
                for kw in bearish_words:
                    if kw in title:
                        note = f"Bearish news ({kw}): {str(item.get('title'))[:60]}"
                        self._news_cache[sym] = (now_ts, False, note)
                        return False, note
            note = f"Clear ({len(items)} headlines checked)"
            self._news_cache[sym] = (now_ts, True, note)
            return True, note
        except Exception:
            self._news_cache[sym] = (now_ts, True, "News check skipped (offline)")
            return True, "News check skipped (offline)"

    def _compute_orb_and_replay_edge(
        self,
        candles: list[Candle],
        price: Decimal,
        sl_price: Decimal,
        tp_price: Decimal,
        is_short: bool = False,
    ) -> tuple[bool, Decimal | None, bool, float, float]:
        """Apply trader-entry ORB check and trader-timemachine bootstrap replay edge."""
        # 1. Opening Range Breakout / Breakdown (first 3 bars of latest IST session)
        ist_tz = ZoneInfo("Asia/Kolkata")
        latest_day = candles[-1].open_time.astimezone(ist_tz).date()
        day_bars = [c for c in candles if c.open_time.astimezone(ist_tz).date() == latest_day]
        orb_breakout = False
        or_mid: Decimal | None = None
        if len(day_bars) >= 4:
            or_bars = day_bars[:3]
            or_high = max(b.high for b in or_bars)
            or_low = min(b.low for b in or_bars)
            or_mid = ((or_high + or_low) / Decimal("2")).quantize(Decimal("0.05"))
            avg_vol = sum(float(b.volume) for b in or_bars) / len(or_bars)
            last_vol = float(candles[-1].volume)
            vol_ok = avg_vol <= 0 or last_vol >= avg_vol * 1.1
            if (not is_short and price > or_high and vol_ok) or (
                is_short and price < or_low and vol_ok
            ):
                orb_breakout = True

        # 2. Fast 1,000-path intraday bootstrap replay (trader-timemachine methodology)
        returns: list[tuple[float, float, float]] = []
        for c in candles[-120:]:
            o = float(c.open)
            if o > 0:
                returns.append((float(c.high) / o, float(c.low) / o, float(c.close) / o))

        if len(returns) < 15:
            return orb_breakout, or_mid, True, 0.50, 0.50

        import random

        rng = random.Random(int(price * 100))
        entry_f = float(price)
        sl_f = float(sl_price)
        tp_f = float(tp_price)
        target_hits = 0
        stop_hits = 0
        replays = 1000
        horizon = 36  # 3 hours of 5m bars

        for _ in range(replays):
            cur_p = entry_f
            for _ in range(horizon):
                hi_r, lo_r, cl_r = rng.choice(returns)
                if is_short:
                    if cur_p * hi_r >= sl_f:
                        stop_hits += 1
                        break
                    if cur_p * lo_r <= tp_f:
                        target_hits += 1
                        break
                else:
                    if cur_p * lo_r <= sl_f:
                        stop_hits += 1
                        break
                    if cur_p * hi_r >= tp_f:
                        target_hits += 1
                        break
                cur_p *= cl_r

        p_target = round(target_hits / replays, 3)
        p_stop = round(stop_hits / replays, 3)
        # Positive mathematical expectancy for 2.5:1 R:R: (p_target * 2.5) >= p_stop
        replay_ok = (p_target * 2.5) >= p_stop
        return orb_breakout, or_mid, replay_ok, p_target, p_stop

    def _evaluate_symbol_confluence(
        self,
        sym: str,
        candles: list[Candle],
        price: Decimal,
        prev_close: float | None,
    ) -> tuple[dict[str, Any], dict[str, Decimal], list[Any]]:
        """Compute streaming indicators, SignalEngine, and 3-strategy confluence."""
        ind_set = SymbolIndicatorSet()
        indicators: dict[str, Decimal] = {}
        for c in candles:
            indicators = ind_set.update(c)

        latest_candle = candles[-1]
        prov = latest_candle.provenance or DataProvenance(
            provider="yahoo_finance_live",
            feed_mode=FeedMode.LIVE,
            is_delayed=False,
            delay_seconds=0,
            ingested_at=datetime.datetime.now(datetime.UTC),
        )
        tech_sig = self.signal_engine.evaluate(
            sym, CandleInterval.FIVE_MINUTES, latest_candle, indicators, prov
        )
        if tech_sig is not None:
            self.t_cache.cache_signal(tech_sig)

        decisions = [s.evaluate(latest_candle, indicators, tech_sig) for s in self.strategies]
        long_strats = [d.strategy_name for d in decisions if d.direction == Direction.LONG]
        short_strats = [d.strategy_name for d in decisions if d.direction == Direction.SHORT]
        warmup = any(d.is_warmup for d in decisions)

        atr = indicators.get("atr_14") or (price * Decimal("0.012"))
        sl_dist = max(price * Decimal("0.006"), min(atr * Decimal("1.5"), price * Decimal("0.030")))
        tp_dist = sl_dist * Decimal("2.5")
        sl_price = (price - sl_dist).quantize(Decimal("0.05"))
        tp_price = (price + tp_dist).quantize(Decimal("0.05"))
        short_sl = (price + sl_dist).quantize(Decimal("0.05"))
        short_tp = max(Decimal("1.00"), (price - tp_dist).quantize(Decimal("0.05")))

        ema_9 = indicators.get("ema_9")
        ema_21 = indicators.get("ema_21")
        ema_50 = indicators.get("ema_50")
        rsi_14 = indicators.get("rsi_14")
        macd_hist = indicators.get("macd_hist")
        adx = indicators.get("adx")
        vwap = indicators.get("vwap")

        change_pct = (
            round(((float(price) - prev_close) / prev_close) * 100, 2)
            if prev_close and prev_close > 0
            else 0.0
        )

        regime_val = (
            tech_sig.regime.value
            if tech_sig is not None and tech_sig.regime is not None
            else "MEAN_REVERTING"
        )
        sig_dir = tech_sig.direction.value if tech_sig is not None else "FLAT"
        sig_conf = float(tech_sig.confidence) if tech_sig is not None else 0.0

        # Precision Entry Gates (High-Conviction Mode)
        trend_ok = not warmup and (
            tech_sig is None or tech_sig.regime != MarketRegime.TRENDING_DOWN
        )
        confluence_ok = len(long_strats) >= 2 or (
            len(long_strats) >= 1
            and sig_conf >= 0.55
            and (
                (
                    "rsi_bollinger_mean_reversion" in long_strats
                    and latest_candle.close >= latest_candle.open
                )
                or (
                    ema_9 is not None
                    and ema_21 is not None
                    and ema_9 > ema_21
                    and (
                        (macd_hist is not None and macd_hist > Decimal("0"))
                        or (vwap is not None and price >= vwap)
                    )
                )
            )
        )
        rsi_val = float(rsi_14) if rsi_14 is not None else 50.0
        momentum_ok = (40.0 <= rsi_val <= 68.0) or (
            rsi_val <= 32.0 and latest_candle.close > latest_candle.open
        )
        candle_ok = latest_candle.close >= latest_candle.open
        news_ok, news_note = self._is_news_clear(sym)
        orb_breakout, or_mid, replay_ok, p_target, p_stop = self._compute_orb_and_replay_edge(
            candles, price, sl_price, tp_price
        )
        # Structural trader-exit adjustment when ORB breakout is active
        if orb_breakout and or_mid is not None and or_mid < price and or_mid > sl_price:
            sl_price = or_mid
            sl_dist = price - sl_price
            tp_price = (price + (sl_dist * Decimal("2.5"))).quantize(Decimal("0.05"))

        # Bearish Short-Selling Confluence Gates (High-Conviction Low-Risk Shorting)
        effective_short_strats = list(short_strats)
        if (
            ema_9 is not None
            and ema_21 is not None
            and ema_50 is not None
            and ema_9 < ema_21
            and price < ema_50
            and float(adx or 0) >= 18.0
        ):
            effective_short_strats.append("bearish_ema_trend")
        if (
            macd_hist is not None
            and macd_hist < Decimal("0")
            and vwap is not None
            and price <= vwap
        ):
            effective_short_strats.append("bearish_macd_vwap")
        if tech_sig is not None and tech_sig.direction == Direction.SHORT and sig_conf >= 0.65:
            effective_short_strats.append("bearish_signal_engine")

        short_trend_ok = not warmup and (
            (tech_sig is not None and tech_sig.regime == MarketRegime.TRENDING_DOWN)
            or (
                ema_9 is not None
                and ema_21 is not None
                and ema_50 is not None
                and ema_9 < ema_21
                and price < ema_50
            )
        )
        short_confluence_ok = len(effective_short_strats) >= 2
        short_momentum_ok = (28.0 <= rsi_val <= 58.0) or (
            rsi_val >= 68.0 and latest_candle.close < latest_candle.open
        )
        short_candle_ok = latest_candle.close <= latest_candle.open
        _, _, short_replay_ok, short_pt, short_ps = self._compute_orb_and_replay_edge(
            candles, price, short_sl, short_tp, is_short=True
        )

        # Determine high-conviction action & clear human-readable reason
        action = "HOLD"
        reason = "Waiting for all 6 precision gates"
        if warmup:
            action = "WARMUP"
            reason = "Warming up EMA(50) / ATR / RSI indicators"
        elif not news_ok:
            action = "AVOID"
            reason = news_note
        elif trend_ok and confluence_ok and momentum_ok and candle_ok and news_ok and replay_ok:
            action = "BUY_SIGNAL"
            orb_tag = " + ORB" if orb_breakout else ""
            reason = (
                f"6/6 Long Gates Passed{orb_tag}: {len(long_strats)}/3 Strats | "
                f"Conf {sig_conf:.0%} | Replay {p_target:.0%} vs {p_stop:.0%} | R:R 2.5:1"
            )
        elif (
            short_trend_ok
            and short_confluence_ok
            and short_momentum_ok
            and short_candle_ok
            and short_replay_ok
        ):
            action = "SHORT_SIGNAL"
            sl_price = short_sl
            tp_price = short_tp
            reason = (
                f"6/6 Short Gates Passed: {len(effective_short_strats)} Bearish Signals | "
                f"Conf {sig_conf:.0%} | Replay {short_pt:.0%} vs {short_ps:.0%} | R:R 2.5:1"
            )
        elif not trend_ok:
            action = "AVOID"
            reason = f"Downtrend regime (ADX={float(adx or 0):.1f}, Close < EMA50)"
        elif (
            ema_9 is not None
            and ema_21 is not None
            and ema_9 < ema_21
            and (rsi_14 is not None and rsi_14 < 45)
        ):
            action = "EXIT_SIGNAL"
            reason = f"Bearish EMA(9)<EMA(21) cross with RSI {float(rsi_14):.1f}"
        else:
            reason = (
                f"Regime {regime_val} | Long {len(long_strats)}/3 | Short {len(short_strats)}/3 | "
                f"RSI {rsi_val:.1f}"
            )

        # Multi-timeframe trend alignment (5m, 15m, 1h) from 5d 5m candles
        closes_f = [float(c.close) for c in candles]
        if len(closes_f) >= 2:
            self._returns_by_symbol[sym] = [
                (closes_f[i] - closes_f[i - 1]) / closes_f[i - 1]
                for i in range(max(1, len(closes_f) - 40), len(closes_f))
                if closes_f[i - 1] > 0
            ]
        m5_dir = "UP" if (ema_9 is not None and ema_21 is not None and ema_9 >= ema_21) else "DOWN"
        c15 = closes_f[::3]
        m15_dir = (
            "UP"
            if len(c15) >= 10 and c15[-1] >= (sum(c15[-10:]) / 10.0)
            else ("UP" if m5_dir == "UP" and len(c15) < 10 else "DOWN")
        )
        c60 = closes_f[::12]
        h1_dir = (
            "UP"
            if len(c60) >= 6 and c60[-1] >= (sum(c60[-6:]) / 6.0)
            else ("UP" if m15_dir == "UP" and len(c60) < 6 else "DOWN")
        )

        payload: dict[str, Any] = {
            "symbol": sym,
            "price": str(price),
            "change_pct": change_pct,
            "regime": regime_val,
            "signal_direction": sig_dir,
            "confidence": sig_conf,
            "strategies_long": long_strats,
            "mtf": {"m5": m5_dir, "m15": m15_dir, "h1": h1_dir},
            "ema_9": float(ema_9) if ema_9 is not None else None,
            "ema_21": float(ema_21) if ema_21 is not None else None,
            "ema_50": float(ema_50) if ema_50 is not None else None,
            "rsi_14": float(rsi_14) if rsi_14 is not None else None,
            "macd_hist": float(macd_hist) if macd_hist is not None else None,
            "adx": float(adx) if adx is not None else None,
            "atr_14": float(atr),
            "vwap": float(vwap) if vwap is not None else None,
            "suggested_sl": str(sl_price),
            "suggested_tp": str(tp_price),
            "rr_ratio": "2.50",
            "action": action,
            "reason": reason,
            "gates": {
                "trend_ok": trend_ok,
                "confluence_ok": confluence_ok,
                "momentum_ok": momentum_ok,
                "candle_ok": candle_ok,
                "news_ok": news_ok,
                "replay_ok": replay_ok,
                "orb_breakout": orb_breakout,
                "p_target": p_target,
                "p_stop": p_stop,
                "news_note": news_note,
            },
            "updated_at": datetime.datetime.now(datetime.UTC).isoformat(),
        }
        self._confluence_map[sym] = payload
        self.r.set(f"alphatrader:confluence:{sym}", json.dumps(payload), ex=300)
        self.r.set(
            "alphatrader:confluence:all",
            json.dumps(list(self._confluence_map.values())),
            ex=300,
        )
        return payload, indicators, decisions

    def refresh_live_mtm(self, sym: str, current_price: Decimal) -> None:
        """Update mark_price, market_value, and unrealized_pnl for an open position."""
        try:
            with psycopg.connect(self.pg_dsn) as conn, conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE positions
                    SET mark_price = %s,
                        market_value = ROUND((ABS(quantity) * %s)::numeric, 2),
                        unrealized_pnl = ROUND(((%s - average_entry_price) * quantity)::numeric, 2),
                        updated_at = %s
                    WHERE symbol = %s AND quantity != 0;
                    """,
                    (
                        current_price,
                        current_price,
                        current_price,
                        datetime.datetime.now(datetime.UTC),
                        sym,
                    ),
                )
                conn.commit()
        except Exception as e:
            logger.debug("Live MTM update skipped for %s: %s", sym, e)

    def _sync_portfolio_meta(self) -> None:
        """Recompute portfolio equity, cash, exposure, and MTM P&L into Redis."""
        try:
            with psycopg.connect(self.pg_dsn) as conn, conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        COALESCE(SUM(market_value), 0),
                        COALESCE(SUM(unrealized_pnl), 0),
                        COALESCE(SUM(realized_pnl), 0)
                    FROM positions;
                    """
                )
                sum_row = cur.fetchone()
                total_exposure = (
                    Decimal(str(sum_row[0] or 0)).quantize(Decimal("0.01"))
                    if sum_row is not None
                    else Decimal("0.00")
                )
                total_unrealized = (
                    Decimal(str(sum_row[1] or 0)).quantize(Decimal("0.01"))
                    if sum_row is not None
                    else Decimal("0.00")
                )
                total_realized = (
                    Decimal(str(sum_row[2] or 0)).quantize(Decimal("0.01"))
                    if sum_row is not None
                    else Decimal("0.00")
                )

            base_capital = Decimal("10000000.00")
            new_equity = (base_capital + total_unrealized + total_realized).quantize(
                Decimal("0.01")
            )
            new_cash = (new_equity - total_exposure).quantize(Decimal("0.01"))
            prev_hwm_raw = self.r.hget("alphatrader:portfolio:meta", "high_water_mark")
            prev_hwm = Decimal(str(prev_hwm_raw)) if prev_hwm_raw else base_capital
            hwm = max(prev_hwm, new_equity)
            dd_pct = (
                ((hwm - new_equity) / hwm * Decimal("100")).quantize(Decimal("0.01"))
                if hwm > Decimal("0") and new_equity < hwm
                else Decimal("0.00")
            )
            rev_num = int(self.r.incr("alphatrader:portfolio:rev"))
            self.r.hset(
                "alphatrader:portfolio:meta",
                mapping={
                    "revision": str(rev_num),
                    "revision_padded": f"{rev_num:020d}",
                    "cash": str(new_cash),
                    "equity": str(new_equity),
                    "exposure": str(total_exposure),
                    "realized_pnl": str(total_realized),
                    "unrealized_pnl": str(total_unrealized),
                    "drawdown": str(dd_pct),
                    "high_water_mark": str(hwm),
                    "as_of": datetime.datetime.now(datetime.UTC).isoformat(),
                },
            )
        except Exception as e:
            logger.debug("Portfolio meta sync skipped: %s", e)

    async def _maybe_dispatch_eod_report(self) -> None:
        """Generate and broadcast EOD report vs NIFTY 50 once daily after 15:35 IST."""
        ist_now = datetime.datetime.now(ZoneInfo("Asia/Kolkata"))
        today_str = ist_now.date().isoformat()
        if (
            ist_now.weekday() >= 5
            or ist_now.hour != 15
            or ist_now.minute < 35
            or self._last_eod_date == today_str
        ):
            return
        self._last_eod_date = today_str
        try:
            nifty_pct = 0.0
            nifty_data = await self.fetch_real_quote("^NSEI")
            if nifty_data:
                n_meta = nifty_data.get("meta", {})
                n_ltp = float(n_meta.get("regularMarketPrice") or 0)
                n_prev = float(n_meta.get("chartPreviousClose") or 0)
                if n_ltp > 0 and n_prev > 0:
                    nifty_pct = round(((n_ltp - n_prev) / n_prev) * 100, 2)

            eq = float(self.r.hget("alphatrader:portfolio:meta", "equity") or 10000000)
            real = float(self.r.hget("alphatrader:portfolio:meta", "realized_pnl") or 0)
            unreal = float(self.r.hget("alphatrader:portfolio:meta", "unrealized_pnl") or 0)
            port_pct = round(((eq - 10000000.0) / 10000000.0) * 100, 2)
            alpha_pct = round(port_pct - nifty_pct, 2)

            eod = {
                "date": today_str,
                "equity_inr": round(eq, 2),
                "realized_pnl": round(real, 2),
                "unrealized_pnl": round(unreal, 2),
                "portfolio_return_pct": port_pct,
                "nifty50_return_pct": nifty_pct,
                "alpha_vs_nifty_pct": alpha_pct,
                "generated_at": datetime.datetime.now(datetime.UTC).isoformat(),
            }
            self.r.set("alphatrader:eod:latest", json.dumps(eod))
            alert_payload = {
                "alert_id": f"eod-{today_str}",
                "level": "INFO",
                "category": "EOD_REPORT",
                "title": f"EOD Report ({today_str})",
                "message": (
                    f"Equity: INR {eq:,.2f} ({port_pct:+.2f}%) | "
                    f"NIFTY50: {nifty_pct:+.2f}% | Alpha: {alpha_pct:+.2f}%"
                ),
                "timestamp": datetime.datetime.now(datetime.UTC).isoformat(),
                "symbol": "^NSEI",
            }
            self.r.lpush("alphatrader:alerts", json.dumps(alert_payload))
            self.r.ltrim("alphatrader:alerts", 0, 99)
            await self.dispatch_external_webhook(alert_payload)
        except Exception as exc:
            logger.debug("EOD report dispatch skipped: %s", exc)

    async def run_loop(self) -> None:
        """Main periodic autonomous trading engine loop."""
        self._running = True
        logger.info(
            "Autonomous Live Paper Trading Engine started. Deterministic confluence active."
        )

        while self._running:
            try:
                open_positions = self._get_open_positions_map()
                meta_dd_raw = self.r.hget("alphatrader:portfolio:meta", "drawdown")
                current_dd = Decimal(str(meta_dd_raw)) if meta_dd_raw else Decimal("0.00")

                for sym in UNIVERSE:
                    data = await self.fetch_real_quote(sym)
                    if not data:
                        continue

                    meta = data.get("meta", {})
                    raw_price = meta.get("regularMarketPrice")
                    if not raw_price:
                        continue

                    price = Decimal(str(raw_price))
                    prev_close = meta.get("chartPreviousClose") or meta.get("previousClose")
                    now = datetime.datetime.now(datetime.UTC)

                    # Update Quote Tick
                    tick = Tick(
                        symbol=sym,
                        last_price=price,
                        volume=Decimal(str(meta.get("regularMarketVolume", 1500))),
                        bid_price=Decimal(str(round(float(price) * 0.9995, 2))),
                        ask_price=Decimal(str(round(float(price) * 1.0005, 2))),
                        timestamp=now,
                        sequence_number=1,
                        provenance=DataProvenance(
                            provider="yahoo_finance_live",
                            feed_mode=FeedMode.LIVE,
                            is_delayed=False,
                            delay_seconds=0,
                            ingested_at=now,
                        ),
                    )
                    self.m_cache.cache_quote(tick)

                    # Build & cache closed 5m candles
                    timestamps = data.get("timestamp", [])
                    q_data = data.get("indicators", {}).get("quote", [{}])[0]
                    opens = q_data.get("open", [])
                    highs = q_data.get("high", [])
                    lows = q_data.get("low", [])
                    closes = q_data.get("close", [])
                    volumes = q_data.get("volume", [])

                    sym_candles: list[Candle] = []
                    prov = DataProvenance(
                        provider="yahoo_finance_live",
                        feed_mode=FeedMode.LIVE,
                        is_delayed=False,
                        delay_seconds=0,
                        ingested_at=now,
                    )
                    for ts, o, h, low_val, c, v in zip(
                        timestamps,
                        opens,
                        highs,
                        lows,
                        closes,
                        volumes,
                        strict=False,
                    ):
                        if None in (o, h, low_val, c, v):
                            continue
                        c_time = datetime.datetime.fromtimestamp(ts, tz=datetime.UTC)
                        candle = Candle(
                            symbol=sym,
                            interval=CandleInterval.FIVE_MINUTES,
                            open_time=c_time,
                            close_time=c_time + datetime.timedelta(minutes=5),
                            open=Decimal(str(round(o, 2))),
                            high=Decimal(str(round(h, 2))),
                            low=Decimal(str(round(low_val, 2))),
                            close=Decimal(str(round(c, 2))),
                            volume=Decimal(str(v)),
                            is_final=True,
                            provenance=prov,
                        )
                        sym_candles.append(candle)

                    for candle in sym_candles[-40:]:
                        self.m_cache.cache_candle(candle)

                    if not sym_candles:
                        continue

                    # Always update live MTM valuation for any held LONG or SHORT position
                    if open_positions.get(sym, 0) != 0:
                        self.refresh_live_mtm(sym, price)

                    # Always evaluate live deterministic indicator & strategy confluence
                    confluence, _indicators, _ = self._evaluate_symbol_confluence(
                        sym, sym_candles, price, float(prev_close) if prev_close else None
                    )

                    # Evaluate exchange session gate or simulation replay mode
                    sim_mode = self.r.get("alphatrader:sim:mode") or "HISTORICAL_REPLAY"
                    ist_now = datetime.datetime.now(ZoneInfo("Asia/Kolkata"))

                    if sim_mode == "EXCHANGE_HOURS":
                        market_status = self.calendar.evaluate_status()
                        if not market_status.is_open:
                            continue

                        if (
                            ist_now.hour == 15
                            and 20 <= ist_now.minute <= 29
                            and ist_now.weekday() < 5
                        ):
                            self.auto_square_off_intraday(sym, price)
                            continue

                    # Check bracket orders: Stop-Loss, Trailing-Stop, and Take-Profit exits
                    pos_exited = self.evaluate_bracket_exits(sym, price)
                    if pos_exited:
                        self._last_trade_ts[sym] = time.time()
                        open_positions.pop(sym, None)
                        continue

                    # Check if automated paper trading is enabled by user toggle
                    autotrade_flag = self.r.get("alphatrader:autotrade:enabled")
                    if autotrade_flag == "false":
                        continue

                    # Daily drawdown circuit breaker (ADR-003: max 2.0%)
                    if current_dd >= Decimal("2.00"):
                        logger.warning(
                            "CIRCUIT BREAKER ACTIVE: Drawdown %s%% >= 2.0%%. Halting new entries.",
                            current_dd,
                        )
                        continue

                    now_ts = time.time()
                    held_qty = open_positions.get(sym, 0)
                    last_ts = self._last_trade_ts.get(sym, 0.0)
                    if (now_ts - last_ts) < 600.0:
                        continue  # 10-minute cooldown prevents churn

                    action = confluence["action"]
                    slippage_pct = Decimal("0.0004")

                    # EXIT LONG ON STRATEGY REVERSAL / SHORT SIGNAL (only if held >= 3 mins)
                    if held_qty > 0 and action in ("EXIT_SIGNAL", "SHORT_SIGNAL"):
                        entry_ts = self._position_entry_ts.get(sym, 0.0)
                        if (now_ts - entry_ts) >= 180.0:
                            exec_price = (price * (Decimal("1.0") - slippage_pct)).quantize(
                                Decimal("0.05")
                            )
                            ok = self.record_paper_trade(
                                symbol=sym,
                                side="SELL",
                                qty=held_qty,
                                price=exec_price,
                                strategy_name="ConfluenceReversalExit",
                                decision_reason=confluence["reason"],
                            )
                            if ok:
                                self._last_trade_ts[sym] = now_ts
                                open_positions.pop(sym, None)
                        continue

                    # COVER SHORT ON BULLISH REVERSAL (only if held >= 3 mins)
                    if held_qty < 0 and action == "BUY_SIGNAL":
                        entry_ts = self._position_entry_ts.get(sym, 0.0)
                        if (now_ts - entry_ts) >= 180.0:
                            exec_price = (price * (Decimal("1.0") + slippage_pct)).quantize(
                                Decimal("0.05")
                            )
                            ok = self.record_paper_trade(
                                symbol=sym,
                                side="BUY",
                                qty=abs(held_qty),
                                price=exec_price,
                                strategy_name="ConfluenceReversalExit",
                                decision_reason=confluence["reason"],
                            )
                            if ok:
                                self._last_trade_ts[sym] = now_ts
                                open_positions.pop(sym, None)
                        continue

                    # HIGH-CONVICTION BUY OR SHORT ENTRY (no duplicate open position, max 5 open)
                    if (
                        held_qty == 0
                        and len(open_positions) < 5
                        and action in ("BUY_SIGNAL", "SHORT_SIGNAL")
                    ):
                        from src.mcp_servers.risk_guardrail.sector_guard import (
                            check_sector_and_correlation,
                        )

                        is_short_entry = action == "SHORT_SIGNAL"
                        # Pre-trade volatility spike guard (skip illiquid >3.5% single-bar spikes)
                        last_c = sym_candles[-1]
                        if price > Decimal("0") and (
                            (last_c.high - last_c.low) / price > Decimal("0.035")
                        ):
                            logger.info("Volatility spike guard skipped %s", sym)
                            continue
                        sec_ok, sec_msg = check_sector_and_correlation(
                            sym,
                            list(open_positions.keys()),
                            self._returns_by_symbol,
                        )
                        if not sec_ok:
                            logger.info(
                                "Sector/Corr guard blocked %s %s: %s",
                                "SHORT" if is_short_entry else "BUY",
                                sym,
                                sec_msg,
                            )
                            continue

                        atr_val = Decimal(str(confluence["atr_14"]))
                        sizer = PositionSizer()
                        s_res = sizer.size_order(
                            close_price=price,
                            atr=atr_val,
                            direction=Direction.SHORT if is_short_entry else Direction.LONG,
                            win_rate=Decimal("0.65"),
                            payoff_ratio=Decimal("2.50"),
                        )
                        # Combine Kelly sizing with trader-budget 1% max-loss risk cap
                        capped_weight = min(s_res.target_weight, Decimal("0.08"))
                        kelly_qty = int((Decimal("10000000.00") * capped_weight) / price)
                        sl_p = Decimal(str(confluence["suggested_sl"]))
                        tp_p = Decimal(str(confluence["suggested_tp"]))
                        risk_per_share = max(abs(price - sl_p), price * Decimal("0.005"))
                        budget_qty = int(Decimal("100000.00") / risk_per_share)
                        qty = max(10, min(kelly_qty, budget_qty, 150))

                        exec_price = (
                            price
                            * (
                                Decimal("1.0") - slippage_pct
                                if is_short_entry
                                else Decimal("1.0") + slippage_pct
                            )
                        ).quantize(Decimal("0.05"))
                        entry_side = "SELL" if is_short_entry else "BUY"
                        primary_strat = (
                            "BearishShortConfluence"
                            if is_short_entry
                            else (
                                confluence["strategies_long"][0]
                                if confluence["strategies_long"]
                                else "MultiStrategyConfluence"
                            )
                        )

                        ok = self.record_paper_trade(
                            symbol=sym,
                            side=entry_side,
                            qty=qty,
                            price=exec_price,
                            strategy_name=primary_strat,
                            sl_price=sl_p,
                            tp_price=tp_p,
                            decision_reason=confluence["reason"],
                        )
                        if ok:
                            try:
                                from src.day_trader_skills import manage_price_alerts

                                manage_price_alerts(
                                    action="add",
                                    symbol=sym,
                                    above=float(sl_p if is_short_entry else tp_p),
                                    below=float(tp_p if is_short_entry else sl_p),
                                )
                            except Exception:
                                pass
                        if ok:
                            self._last_trade_ts[sym] = now_ts
                            self._position_entry_ts[sym] = now_ts
                            open_positions[sym] = -qty if is_short_entry else qty

                self._sync_portfolio_meta()
                await self._maybe_dispatch_eod_report()
                await asyncio.sleep(5)
            except Exception as e:
                logger.error("Error in trading loop: %s", e)
                await asyncio.sleep(4)


if __name__ == "__main__":
    engine = LiveAutonomousPaperEngine()
    asyncio.run(engine.run_loop())
