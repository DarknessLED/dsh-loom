"""Domain objects."""

from dataclasses import dataclass


@dataclass
class Line:
    sku: str
    qty: int
    unit_cents: int
