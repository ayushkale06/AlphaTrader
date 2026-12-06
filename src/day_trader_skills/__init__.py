"""Bridge for all 11 imported Day-Trader skills (.claude/skills/trader-*)."""

from src.day_trader_skills.bridge import (
    SKILL_REGISTRY,
    check_day_trader_risk,
    check_entry_setup,
    ensure_trader_workspace,
    get_analyst_facts,
    get_congress_trades,
    get_news_feed,
    list_installed_skills,
    manage_price_alerts,
    plan_exit_bracket,
    run_broker_tickets,
    run_market_scanner,
    run_timemachine_replay,
    size_position_budget,
)

__all__ = [
    "SKILL_REGISTRY",
    "check_day_trader_risk",
    "check_entry_setup",
    "ensure_trader_workspace",
    "get_analyst_facts",
    "get_congress_trades",
    "get_news_feed",
    "list_installed_skills",
    "manage_price_alerts",
    "plan_exit_bracket",
    "run_broker_tickets",
    "run_market_scanner",
    "run_timemachine_replay",
    "size_position_budget",
]
