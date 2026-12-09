"""Unit tests for sector guard, broker adapters, and walk-forward optimizer."""

from __future__ import annotations

from src.backtesting.walk_forward import run_walk_forward_optimization
from src.brokers import BrokerOrderRequest, KiteBrokerAdapter, PaperBrokerAdapter
from src.mcp_servers.risk_guardrail.sector_guard import check_sector_and_correlation


def test_sector_cap_and_correlation_guard() -> None:
    """Enforce max 2 per sector and < 0.75 pairwise return correlation."""
    ok, _ = check_sector_and_correlation(
        "SBIN.NS",
        open_symbols=["HDFCBANK.NS", "ICICIBANK.NS"],
    )
    assert ok is False

    # Identical return series should be blocked by correlation guard
    rets = {
        "RELIANCE.NS": [0.01, -0.005, 0.008, 0.012, -0.004, 0.007],
        "TCS.NS": [0.01, -0.005, 0.008, 0.012, -0.004, 0.007],
    }
    corr_ok, corr_msg = check_sector_and_correlation(
        "TCS.NS",
        open_symbols=["RELIANCE.NS"],
        returns_by_symbol=rets,
        max_corr=0.75,
    )
    assert corr_ok is False
    assert "correlation" in corr_msg.lower()

    # Different sector & uncorrelated should pass
    ok_pass, _ = check_sector_and_correlation("ITC.NS", open_symbols=["RELIANCE.NS"])
    assert ok_pass is True


def test_broker_adapters_paper_and_kite_fail_closed() -> None:
    """Paper adapter fills; Kite adapter blocks when live_enabled is False."""
    req = BrokerOrderRequest(symbol="RELIANCE.NS", side="BUY", quantity=10)
    paper = PaperBrokerAdapter()
    res = paper.place_order(req)
    assert res.accepted is True
    assert res.status == "FILLED"

    kite = KiteBrokerAdapter(api_key="", access_token="", live_enabled=False)
    k_res = kite.place_order(req)
    assert k_res.accepted is False
    assert k_res.status == "BLOCKED"


def test_walk_forward_optimization_produces_windows() -> None:
    """Walk-forward optimizer evaluates rolling train/test windows."""
    closes = [100.0 + (i * 0.25) + ((i % 7) - 3) * 0.6 for i in range(180)]
    res = run_walk_forward_optimization(closes, train_bars=90, test_bars=30)
    assert res["status"] == "COMPLETED"
    windows = res["windows"]
    assert isinstance(windows, list)
    assert len(windows) >= 2
