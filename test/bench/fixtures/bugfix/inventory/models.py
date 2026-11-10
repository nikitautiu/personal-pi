from dataclasses import dataclass


@dataclass
class Item:
    name: str
    qty: int
    price_cents: int  # unit price in cents

    def line_total(self) -> int:
        return self.qty * self.price_cents
