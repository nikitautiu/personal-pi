from .models import Item


def subtotal(items: list[Item]) -> int:
    return sum(i.line_total() for i in items)


def apply_discount(cents: int, discount_pct: float) -> int:
    """discount_pct is a percentage, e.g. 10 for 10 %. Result rounded to the nearest cent."""
    return round(cents * (1 - discount_pct))


def order_total(items: list[Item], discount_pct: float = 0) -> int:
    return apply_discount(subtotal(items), discount_pct)
