"""Unit tests verifying all 11 imported Day-Trader skills and pipeline."""

from __future__ import annotations

from src.day_trader_skills import (
    SKILL_REGISTRY,
    check_day_trader_risk,
    get_analyst_facts,
    list_installed_skills,
    manage_price_alerts,
    plan_exit_bracket,
    run_broker_tickets,
    size_position_budget,
)


def test_all_eleven_skills_imported_and_ready() -> None:
    """Every skill in SKILL_REGISTRY must have SKILL.md, script, and import cleanly."""
    skills = list_installed_skills()
    assert len(skills) == 11
    assert len(SKILL_REGISTRY) == 11
    for item in skills:
        assert item["has_skill_md"] is True, f"Missing SKILL.md for {item['name']}"
        assert item["has_script"] is True, f"Missing script for {item['name']}"
        assert item["imported"] is True, f"Import failed for {item['name']}: {item['error']}"
        assert item["ready"] is True


def test_offline_trade_pipeline_exit_budget_risk_broker_alerts() -> None:
    """Exit -> Budget -> Risk -> Broker -> Alerts pipeline must execute cleanly."""
    exit_res = plan_exit_bracket(
        symbol="RELIANCE.NS",
        entry_price=1400.0,
        stop_rule="pct:1.5",
        target_rule="2R",
    )
    assert exit_res["ok"] is True
    assert exit_res["data"] is not None

    budget_res = size_position_budget(budget=100000.0)
    assert budget_res["ok"] is True
    assert budget_res["data"] is not None

    risk_res = check_day_trader_risk()
    assert "data" in risk_res

    ticket_res = run_broker_tickets()
    assert ticket_res["data"] is not None

    alerts_res = manage_price_alerts(action="list")
    assert alerts_res["data"] is not None


def test_analyst_nse_symbol_returns_helpful_message() -> None:
    """SEC EDGAR analyst should gracefully explain NSE symbols are US-only."""
    res = get_analyst_facts("RELIANCE.NS")
    assert res["ok"] is False
    assert "NSE India" in str(res["error"])
