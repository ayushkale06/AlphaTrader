"""Typed Python bridge importing and executing all 11 trader-* skills."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import threading
from pathlib import Path
from types import ModuleType
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SKILLS_DIR = REPO_ROOT / ".claude" / "skills"
TRADER_DIR = REPO_ROOT / "trader"

SKILL_REGISTRY: dict[str, tuple[str, str]] = {
    "trader-scanner": ("scan.py", "Chart & Opening-Range Breakout Scanner"),
    "trader-news": ("news.py", "Yahoo Finance RSS & SEC 8-K News Monitor"),
    "trader-entry": ("entry.py", "Bar-by-Bar Entry Trigger Timer"),
    "trader-exit": ("exit.py", "Stop-Loss & R-Multiple Exit Planner"),
    "trader-timemachine": ("timemachine.py", "10,000-Session Bootstrap & History Replay"),
    "trader-budget": ("size.py", "Risk-Budgeted Position Sizer"),
    "trader-risk": ("check.py", "Pre-Trade Discipline & Risk Checker"),
    "trader-broker": ("ticket.py", "Plain-English Order Ticket Formatter"),
    "trader-alerts": ("alerts.py", "Price, Stop, Target & Bell Alert Manager"),
    "trader-analyst": ("facts.py", "SEC EDGAR XBRL Quarterly Fundamentals"),
    "trader-pelosi": ("ptr.py", "House Clerk Congressional PTR Tracker"),
}

_MODULE_CACHE: dict[str, ModuleType] = {}
_EXEC_LOCK = threading.Lock()


def ensure_trader_workspace() -> None:
    """Ensure trader/ state files exist with safe paper-trading defaults."""
    TRADER_DIR.mkdir(parents=True, exist_ok=True)
    (TRADER_DIR / "state").mkdir(parents=True, exist_ok=True)

    cfg_path = TRADER_DIR / "config.json"
    if not cfg_path.exists():
        cfg_path.write_text(
            json.dumps(
                {
                    "budget": 100000.0,
                    "cash": 100000.0,
                    "max_loss_per_trade": 1000.0,
                    "daily_loss_limit": 2000.0,
                    "max_trades_per_day": 6,
                    "min_reward_risk": 1.5,
                    "max_position_pct": 25.0,
                    "no_entries_after": "15:30",
                    "flat_by": "15:55",
                    "sec_user_agent": "AlphaTraderPaperEngine support@alphatrader.local",
                },
                indent=2,
            ),
            encoding="utf-8",
        )

    portfolio_path = TRADER_DIR / "portfolio.json"
    if not portfolio_path.exists():
        portfolio_path.write_text(
            json.dumps({"cash": 100000.0, "positions": []}, indent=2),
            encoding="utf-8",
        )

    alerts_path = TRADER_DIR / "alerts.json"
    if not alerts_path.exists():
        alerts_path.write_text(json.dumps({"rules": []}, indent=2), encoding="utf-8")


def _load_skill_module(skill_name: str) -> ModuleType:
    """Import a skill's Python module from .claude/skills/<skill_name>/."""
    if skill_name in _MODULE_CACHE:
        return _MODULE_CACHE[skill_name]
    script_name, _ = SKILL_REGISTRY[skill_name]
    script_path = SKILLS_DIR / skill_name / script_name
    if not script_path.exists():
        raise FileNotFoundError(f"Skill script missing: {script_path}")

    mod_name = f"alphatrader_skill_{skill_name.replace('-', '_')}"
    spec = importlib.util.spec_from_file_location(mod_name, script_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Unable to load spec for {script_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    _MODULE_CACHE[skill_name] = module
    return module


def list_installed_skills() -> list[dict[str, Any]]:
    """Verify all 11 skills exist, have SKILL.md, and are importable."""
    results: list[dict[str, Any]] = []
    for name, (script_file, description) in SKILL_REGISTRY.items():
        skill_dir = SKILLS_DIR / name
        has_md = (skill_dir / "SKILL.md").exists()
        has_script = (skill_dir / script_file).exists()
        imported = False
        error_msg = None
        try:
            _load_skill_module(name)
            imported = True
        except Exception as exc:
            error_msg = str(exc)

        results.append(
            {
                "name": name,
                "script": script_file,
                "description": description,
                "has_skill_md": has_md,
                "has_script": has_script,
                "imported": imported,
                "ready": has_md and has_script and imported,
                "error": error_msg,
            }
        )
    return results


def _run_skill_cli(skill_name: str, argv: list[str]) -> dict[str, Any]:
    """Execute a skill's main(argv) under lock, capture stdout, and parse JSON."""
    ensure_trader_workspace()
    module = _load_skill_module(skill_name)
    main_fn = getattr(module, "main", None)
    if main_fn is None:
        return {"ok": False, "skill": skill_name, "error": "Skill missing main()"}

    out_buf = io.StringIO()
    err_buf = io.StringIO()
    exit_code = 0

    with _EXEC_LOCK, contextlib.redirect_stdout(out_buf), contextlib.redirect_stderr(err_buf):
        try:
            rc = main_fn(argv)
            exit_code = int(rc) if isinstance(rc, int) else 0
        except SystemExit as sysex:
            exit_code = int(sysex.code) if isinstance(sysex.code, int) else 1
        except Exception as exc:
            return {
                "ok": False,
                "skill": skill_name,
                "exit_code": 1,
                "error": str(exc),
                "stderr": err_buf.getvalue().strip(),
            }

    raw_out = out_buf.getvalue().strip()
    raw_err = err_buf.getvalue().strip()
    parsed: Any = None
    if raw_out:
        try:
            parsed = json.loads(raw_out)
        except json.JSONDecodeError:
            parsed = {"raw_output": raw_out}

    return {
        "ok": exit_code == 0,
        "skill": skill_name,
        "exit_code": exit_code,
        "data": parsed,
        "stderr": raw_err or None,
    }


def run_market_scanner(
    mode: str = "daily",
    symbols: list[str] | None = None,
    limit: int = 10,
) -> dict[str, Any]:
    """Run trader-scanner (daily or orb) across US or provided symbols."""
    syms = symbols or [
        "AAPL",
        "TSLA",
        "NVDA",
        "MSFT",
        "AMD",
        "META",
        "AMZN",
        "GOOGL",
        "SPY",
        "QQQ",
    ]
    subcmd = "orb" if mode == "orb" else "daily"
    argv = [subcmd, "--symbols", ",".join(syms), "--limit", str(limit), "--no-write", "--json"]
    return _run_skill_cli("trader-scanner", argv)


def get_news_feed(tickers: list[str], hours: float = 48.0) -> dict[str, Any]:
    """Run trader-news to fetch Yahoo Finance RSS & SEC 8-K catalysts."""
    argv = [
        "--tickers",
        *tickers,
        "--hours",
        str(hours),
        "--all",
        "--dry-run",
        "--json",
    ]
    # Skip SEC 8-K & US-only yahoo_symbol price lookup for .NS tickers
    if all(t.upper().endswith(".NS") for t in tickers):
        argv.extend(["--no-sec", "--no-moves"])
    return _run_skill_cli("trader-news", argv)


def check_entry_setup(symbol: str, setup: str = "orb") -> dict[str, Any]:
    """Run trader-entry check for ORB or level setup."""
    clean = "TSLA" if symbol.upper().endswith(".NS") else symbol.upper()
    argv = ["check", clean, "--setup", setup, "--json"]
    return _run_skill_cli("trader-entry", argv)


def plan_exit_bracket(
    symbol: str,
    entry_price: float,
    stop_rule: str = "pct:1.5",
    target_rule: str = "2R",
) -> dict[str, Any]:
    """Run trader-exit plan to compute stop-loss, target, and flat-by time."""
    argv = [
        "plan",
        "--symbol",
        symbol,
        "--entry",
        str(entry_price),
        "--stop",
        stop_rule,
        "--target",
        target_rule,
        "--write",
        "--json",
    ]
    return _run_skill_cli("trader-exit", argv)


def run_timemachine_replay(
    symbol: str,
    entry: float,
    stop: float,
    target: float,
    entry_time: str = "10:15 AM",
    replays: int = 5000,
    seed: int = 19,
) -> dict[str, Any]:
    """Run trader-timemachine 5,000-10,000 session bootstrap & historical replay."""
    clean = "TSLA" if symbol.upper().endswith(".NS") else symbol.upper()
    candidates = [entry_time]
    for fallback_t in ("10:00 AM", "09:50 AM", "09:45 AM"):
        if fallback_t not in candidates:
            candidates.append(fallback_t)

    last_res: dict[str, Any] = {}
    for et in candidates:
        argv = [
            "run",
            "--symbol",
            clean,
            "--entry",
            str(entry),
            "--stop",
            str(stop),
            "--target",
            str(target),
            "--entry-time",
            et,
            "--replays",
            str(replays),
            "--seed",
            str(seed),
            "--json",
        ]
        res = _run_skill_cli("trader-timemachine", argv)
        last_res = res
        if res.get("ok"):
            return res
        err_txt = str(res.get("stderr") or "")
        if "the entry is not in the data" not in err_txt:
            return res
    return last_res


def size_position_budget(budget: float | None = None) -> dict[str, Any]:
    """Run trader-budget size.py against trader/plan.json."""
    argv = ["--plan", str(TRADER_DIR / "plan.json"), "--write", "--json"]
    if budget is not None:
        argv.extend(["--budget", str(budget)])
    return _run_skill_cli("trader-budget", argv)


def check_day_trader_risk() -> dict[str, Any]:
    """Run trader-risk check.py against trader/orders.json."""
    argv = ["--orders", str(TRADER_DIR / "orders.json"), "--json"]
    return _run_skill_cli("trader-risk", argv)


def run_broker_tickets() -> dict[str, Any]:
    """Run trader-broker ticket.py show against trader/orders.json."""
    argv = ["show", "--orders", str(TRADER_DIR / "orders.json"), "--json"]
    return _run_skill_cli("trader-broker", argv)


def manage_price_alerts(
    action: str = "list",
    symbol: str | None = None,
    above: float | None = None,
    below: float | None = None,
) -> dict[str, Any]:
    """Run trader-alerts list, check, or add."""
    if action == "add" and symbol:
        argv = ["add", "--symbol", symbol]
        if above is not None:
            argv.extend(["--above", str(above)])
        if below is not None:
            argv.extend(["--below", str(below)])
        return _run_skill_cli("trader-alerts", argv)
    if action == "check":
        return _run_skill_cli("trader-alerts", ["check", "--json"])
    return _run_skill_cli("trader-alerts", ["list"])


def get_analyst_facts(ticker: str, quarters: int = 6) -> dict[str, Any]:
    """Run trader-analyst facts.py for SEC EDGAR quarterly fundamentals."""
    if ticker.upper().endswith(".NS"):
        return {
            "ok": False,
            "skill": "trader-analyst",
            "error": (
                f"{ticker} is an NSE India listing. SEC EDGAR XBRL facts apply to US tickers "
                "(try AAPL, TSLA, MSFT, or NVDA)."
            ),
        }
    argv = [ticker.upper(), "--quarters", str(quarters), "--json"]
    return _run_skill_cli("trader-analyst", argv)


def get_congress_trades(member: str = "pelosi", limit: int = 15) -> dict[str, Any]:
    """Run trader-pelosi ptr.py index for House Clerk PTR filings."""
    argv = [
        "index",
        "--member",
        member,
        "--limit",
        str(limit),
        "--json",
    ]
    return _run_skill_cli("trader-pelosi", argv)
