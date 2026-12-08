"""Out-of-sample Walk-Forward Strategy Optimizer for EMA/RSI parameters."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class WalkForwardWindowResult:
    """Single rolling train/test window metrics."""

    window_index: int
    best_fast_ema: int
    best_slow_ema: int
    in_sample_return_pct: float
    out_of_sample_return_pct: float
    out_of_sample_sharpe: float


def _ema(series: Sequence[float], period: int) -> list[float]:
    k = 2.0 / (period + 1)
    out: list[float] = []
    cur = series[0]
    for idx, price in enumerate(series):
        cur = price if idx == 0 else price * k + cur * (1.0 - k)
        out.append(cur)
    return out


def _simulate_ema_segment(
    closes: Sequence[float], fast: int, slow: int, fee_bps: float = 12.0
) -> tuple[float, float]:
    """Simulate long-only EMA crossover on a price slice and return (return_pct, sharpe)."""
    if len(closes) < slow + 3:
        return 0.0, 0.0
    f_ema = _ema(closes, fast)
    s_ema = _ema(closes, slow)
    equity = 1.0
    in_pos = False
    entry = 0.0
    bar_rets: list[float] = []
    fee_mult = fee_bps / 10000.0

    for i in range(slow, len(closes)):
        p = closes[i]
        prev_p = closes[i - 1]
        if in_pos and prev_p > 0:
            bar_rets.append((p - prev_p) / prev_p)
        else:
            bar_rets.append(0.0)

        if not in_pos and f_ema[i] > s_ema[i]:
            in_pos = True
            entry = p * (1.0 + fee_mult)
        elif in_pos and f_ema[i] < s_ema[i]:
            in_pos = False
            exit_p = p * (1.0 - fee_mult)
            if entry > 0:
                equity *= exit_p / entry

    if in_pos and entry > 0:
        equity *= (closes[-1] * (1.0 - fee_mult)) / entry

    ret_pct = (equity - 1.0) * 100.0
    if len(bar_rets) < 2:
        return round(ret_pct, 2), 0.0
    mean_r = sum(bar_rets) / len(bar_rets)
    var_r = sum((r - mean_r) ** 2 for r in bar_rets) / len(bar_rets)
    std_r = math.sqrt(var_r)
    sharpe = (mean_r / std_r) * math.sqrt(252.0) if std_r > 1e-12 else 0.0
    return round(ret_pct, 2), round(sharpe, 2)


def run_walk_forward_optimization(
    closes: Sequence[float],
    train_bars: int = 90,
    test_bars: int = 30,
    candidates: Sequence[tuple[int, int]] = ((5, 15), (9, 21), (12, 26), (14, 34)),
) -> dict[str, object]:
    """Run rolling in-sample selection and out-of-sample verification."""
    if len(closes) < train_bars + test_bars:
        return {
            "status": "INSUFFICIENT_DATA",
            "windows": [],
            "avg_in_sample_pct": 0.0,
            "avg_out_of_sample_pct": 0.0,
            "avg_oos_sharpe": 0.0,
            "overfit_decay_pct": 0.0,
            "verdict": "Need at least 120 bars for walk-forward verification.",
        }

    windows: list[WalkForwardWindowResult] = []
    idx = 0
    win_num = 1
    while idx + train_bars + test_bars <= len(closes):
        train_slice = closes[idx : idx + train_bars]
        test_slice = closes[idx + train_bars : idx + train_bars + test_bars]

        best_pair = candidates[0]
        best_is_ret = -1e9
        for fast, slow in candidates:
            is_ret, _ = _simulate_ema_segment(train_slice, fast, slow)
            if is_ret > best_is_ret:
                best_is_ret = is_ret
                best_pair = (fast, slow)

        oos_ret, oos_sharpe = _simulate_ema_segment(test_slice, best_pair[0], best_pair[1])
        windows.append(
            WalkForwardWindowResult(
                window_index=win_num,
                best_fast_ema=best_pair[0],
                best_slow_ema=best_pair[1],
                in_sample_return_pct=best_is_ret,
                out_of_sample_return_pct=oos_ret,
                out_of_sample_sharpe=oos_sharpe,
            )
        )
        idx += test_bars
        win_num += 1

    avg_is = round(sum(w.in_sample_return_pct for w in windows) / len(windows), 2)
    avg_oos = round(sum(w.out_of_sample_return_pct for w in windows) / len(windows), 2)
    avg_sh = round(sum(w.out_of_sample_sharpe for w in windows) / len(windows), 2)
    decay = round(avg_is - avg_oos, 2)
    verdict = "ROBUST_OOS" if avg_oos >= 0 and avg_sh >= 0.5 else "HIGH_OVERFIT_RISK"

    return {
        "status": "COMPLETED",
        "windows": [
            {
                "window": w.window_index,
                "best_params": f"EMA {w.best_fast_ema}/{w.best_slow_ema}",
                "in_sample_pct": w.in_sample_return_pct,
                "out_of_sample_pct": w.out_of_sample_return_pct,
                "oos_sharpe": w.out_of_sample_sharpe,
            }
            for w in windows
        ],
        "avg_in_sample_pct": avg_is,
        "avg_out_of_sample_pct": avg_oos,
        "avg_oos_sharpe": avg_sh,
        "overfit_decay_pct": decay,
        "verdict": verdict,
    }
