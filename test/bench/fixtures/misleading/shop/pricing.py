"""Money arithmetic. Amounts are Decimals; nothing here formats text."""
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def money(amount, settings):
    """Round to cents the way the store wants it."""
    mode = ROUND_DOWN if settings.get("rounding", "half-up") == "down" else ROUND_HALF_UP
    return Decimal(amount).quantize(CENT, rounding=mode)


def subtotal(lines):
    """lines: [(name, quantity, unit price as text)]."""
    return sum((Decimal(price) * qty for _name, qty, price in lines), Decimal("0"))


def shipping(sub, settings):
    limit = settings.get("free_shipping_over")
    return Decimal("0") if limit is not None and sub >= Decimal(str(limit)) else Decimal("4.50")
