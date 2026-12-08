"""Broker adapter protocol with Paper default and Zerodha Kite Connect stub."""

from __future__ import annotations

import os
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol

import httpx


@dataclass(frozen=True)
class BrokerOrderRequest:
    """Normalized order payload across paper and live broker adapters."""

    symbol: str
    side: str
    quantity: int
    order_type: str = "MARKET"
    price: Decimal | None = None
    stop_loss: Decimal | None = None
    take_profit: Decimal | None = None


@dataclass(frozen=True)
class BrokerOrderResult:
    """Normalized execution result from a broker adapter."""

    accepted: bool
    broker_name: str
    broker_order_id: str
    status: str
    message: str


class BrokerAdapter(Protocol):
    """Protocol implemented by all paper and live broker adapters."""

    @property
    def broker_name(self) -> str: ...

    @property
    def is_live(self) -> bool: ...

    def place_order(self, order: BrokerOrderRequest) -> BrokerOrderResult: ...


class PaperBrokerAdapter:
    """Default ADR-002 compliant simulated paper execution adapter."""

    @property
    def broker_name(self) -> str:
        return "PAPER_MATCHING_ENGINE"

    @property
    def is_live(self) -> bool:
        return False

    def place_order(self, order: BrokerOrderRequest) -> BrokerOrderResult:
        """Accept paper order for local matching engine execution."""
        return BrokerOrderResult(
            accepted=True,
            broker_name=self.broker_name,
            broker_order_id=f"paper-{order.symbol}-{order.side}-{order.quantity}",
            status="FILLED",
            message="Executed in PaperMatchingEngine (zero real funds).",
        )


class KiteBrokerAdapter:
    """Zerodha Kite Connect v3 adapter (requires explicit LIVE_TRADING_ENABLED + keys)."""

    BASE_URL = "https://api.kite.trade"

    def __init__(
        self,
        api_key: str | None = None,
        access_token: str | None = None,
        live_enabled: bool | None = None,
    ) -> None:
        self.api_key = api_key or os.getenv("KITE_API_KEY", "")
        self.access_token = access_token or os.getenv("KITE_ACCESS_TOKEN", "")
        self.live_enabled = (
            live_enabled
            if live_enabled is not None
            else os.getenv("LIVE_TRADING_ENABLED", "false").lower() == "true"
        )

    @property
    def broker_name(self) -> str:
        return "ZERODHA_KITE_CONNECT"

    @property
    def is_live(self) -> bool:
        return bool(self.live_enabled and self.api_key and self.access_token)

    def place_order(self, order: BrokerOrderRequest) -> BrokerOrderResult:
        """Fail closed unless explicit live trading credentials and flag are enabled."""
        if not self.live_enabled:
            return BrokerOrderResult(
                accepted=False,
                broker_name=self.broker_name,
                broker_order_id="",
                status="BLOCKED",
                message="LIVE_TRADING_ENABLED is false (ADR-002 paper-only guard active).",
            )
        if not self.api_key or not self.access_token:
            return BrokerOrderResult(
                accepted=False,
                broker_name=self.broker_name,
                broker_order_id="",
                status="BLOCKED",
                message="Missing KITE_API_KEY or KITE_ACCESS_TOKEN.",
            )

        clean_sym = order.symbol.replace(".NS", "").upper()
        payload = {
            "tradingsymbol": clean_sym,
            "exchange": "NSE",
            "transaction_type": order.side.upper(),
            "order_type": order.order_type.upper(),
            "quantity": order.quantity,
            "product": "MIS",
            "validity": "DAY",
        }
        headers = {
            "X-Kite-Version": "3",
            "Authorization": f"token {self.api_key}:{self.access_token}",
        }
        with httpx.Client(timeout=8.0) as client:
            resp = client.post(f"{self.BASE_URL}/orders/regular", data=payload, headers=headers)
            data = resp.json()
            if resp.status_code == 200 and data.get("status") == "success":
                oid = str(data.get("data", {}).get("order_id", ""))
                return BrokerOrderResult(
                    accepted=True,
                    broker_name=self.broker_name,
                    broker_order_id=oid,
                    status="SUBMITTED",
                    message="Submitted to Zerodha Kite Connect.",
                )
            return BrokerOrderResult(
                accepted=False,
                broker_name=self.broker_name,
                broker_order_id="",
                status="REJECTED",
                message=str(data.get("message", f"HTTP {resp.status_code}")),
            )


def get_active_broker() -> BrokerAdapter:
    """Return KiteBrokerAdapter if live trading is explicitly enabled, else PaperBrokerAdapter."""
    if os.getenv("LIVE_TRADING_ENABLED", "false").lower() == "true":
        return KiteBrokerAdapter()
    return PaperBrokerAdapter()
