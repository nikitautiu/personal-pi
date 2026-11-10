from .models import Item


def parse_price(text: str) -> int:
    """'2.55' -> 255 cents."""
    return int(float(text.strip()) * 100)


def parse_line(line: str) -> Item:
    """'widget, 3, 2.55' -> Item('widget', 3, 255)"""
    name, qty, price = [p.strip() for p in line.split(",")]
    return Item(name, int(qty), parse_price(price))


def parse_order(text: str) -> list[Item]:
    return [parse_line(l) for l in text.splitlines() if l.strip() and not l.startswith("#")]
