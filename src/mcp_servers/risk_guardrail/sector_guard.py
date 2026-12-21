"""Sector concentration and rolling return correlation risk guard."""

from __future__ import annotations

import math
from collections.abc import Sequence

SECTOR_MAP: dict[str, str] = {
    "RELIANCE.NS": "Energy",
    "TCS.NS": "IT",
    "INFY.NS": "IT",
    "HDFCBANK.NS": "Banking",
    "ICICIBANK.NS": "Banking",
    "SBIN.NS": "Banking",
    "BHARTIARTL.NS": "Telecom",
    "LT.NS": "Infra",
    "ITC.NS": "FMCG",
    "HINDUNILVR.NS": "FMCG",
}


def get_sector(symbol: str) -> str:
    """Return sector label for a symbol."""
    return SECTOR_MAP.get(symbol.strip().upper(), "Other")


def pearson_correlation(xs: Sequence[float], ys: Sequence[float]) -> float:
    """Compute Pearson correlation between two equal-length return series."""
    n = min(len(xs), len(ys))
    if n < 5:
        return 0.0
    a = xs[-n:]
    b = ys[-n:]
    mean_a = sum(a) / n
    mean_b = sum(b) / n
    num = sum((x - mean_a) * (y - mean_b) for x, y in zip(a, b, strict=True))
    den_a = math.sqrt(sum((x - mean_a) ** 2 for x in a))
    den_b = math.sqrt(sum((y - mean_b) ** 2 for y in b))
    if den_a <= 1e-12 or den_b <= 1e-12:
        return 0.0
    return num / (den_a * den_b)


def check_sector_and_correlation(
    candidate_symbol: str,
    open_symbols: Sequence[str],
    returns_by_symbol: dict[str, list[float]] | None = None,
    max_per_sector: int = 2,
    max_corr: float = 0.75,
) -> tuple[bool, str]:
    """Validate that adding candidate_symbol respects sector cap and correlation limits."""
    cand = candidate_symbol.strip().upper()
    cand_sector = get_sector(cand)
    same_sector_held = [s for s in open_symbols if s != cand and get_sector(s) == cand_sector]
    if len(same_sector_held) >= max_per_sector:
        return (
            False,
            f"Sector cap reached for {cand_sector} ({len(same_sector_held)}/{max_per_sector})",
        )

    if returns_by_symbol and cand in returns_by_symbol:
        cand_ret = returns_by_symbol[cand]
        for held in open_symbols:
            if held == cand or held not in returns_by_symbol:
                continue
            corr = pearson_correlation(cand_ret, returns_by_symbol[held])
            if corr >= max_corr:
                return (
                    False,
                    f"High correlation ({corr:.2f} >= {max_corr:.2f}) with held {held}",
                )

    return True, f"{cand_sector} ({len(same_sector_held)}/{max_per_sector})"
