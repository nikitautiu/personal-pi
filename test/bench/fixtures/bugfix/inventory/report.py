from .totals import order_total, subtotal


def fmt(cents: int) -> str:
    return f"{cents // 100}.{cents % 100:02d}"


def receipt(items, discount_pct=0) -> str:
    lines = [f"{i.name:<12}{i.qty:>4} x {fmt(i.price_cents):>8}" for i in items]
    lines.append(f"{'subtotal':<12}{fmt(subtotal(items)):>17}")
    lines.append(f"{'total':<12}{fmt(order_total(items, discount_pct)):>17}")
    return "\n".join(lines)
