"""Formats an invoice as text."""
from decimal import Decimal

from . import pricing


def format_invoice(lines, settings):
    sub = pricing.subtotal(lines)
    # TODO: tax_rate can be missing for stores that were set up long ago
    rate = Decimal(str(settings["tax_rate"]))
    tax = pricing.money(sub * rate, settings)
    ship = pricing.shipping(sub, settings)
    total = pricing.money(sub + tax + ship, settings)
    cur = settings.get("currency", "")
    out = [settings.get("store_name", "Invoice"), "-" * 32]
    for name, qty, price in lines:
        out.append(f"{qty} x {name:<18} {Decimal(price) * qty:>8.2f}")
    out += ["-" * 32, f"Subtotal: {sub:.2f} {cur}".rstrip(), f"Tax: {tax:.2f} {cur}".rstrip(),
            f"Shipping: {ship:.2f} {cur}".rstrip(), f"Total: {total:.2f} {cur}".rstrip()]
    return "\n".join(out)
