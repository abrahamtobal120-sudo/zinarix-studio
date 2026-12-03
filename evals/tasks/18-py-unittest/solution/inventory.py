from decimal import ROUND_HALF_UP, Decimal


class OutOfStock(Exception):
    pass


class Inventory:
    def __init__(self):
        self._items = {}

    def add(self, sku, qty, unit_price):
        if qty <= 0:
            raise ValueError("qty must be positive")
        item = self._items.setdefault(sku, {"qty": 0, "price": Decimal(str(unit_price))})
        item["qty"] += qty
        item["price"] = Decimal(str(unit_price))

    def remove(self, sku, qty):
        item = self._items.get(sku)
        if item is None:
            raise KeyError(sku)
        if qty > item["qty"]:
            raise OutOfStock(f"{sku}: only {item['qty']} left")
        item["qty"] -= qty

    def quantity(self, sku):
        return self._items.get(sku, {"qty": 0})["qty"]

    def total_value(self):
        """Value of everything in stock, rounded to cents."""
        total = Decimal(0)
        for item in self._items.values():
            total += item["qty"] * item["price"]
        return total.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
