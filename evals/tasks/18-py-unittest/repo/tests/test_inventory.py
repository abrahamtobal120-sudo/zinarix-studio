import os
import sys
import unittest
from decimal import Decimal

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from inventory import Inventory, OutOfStock  # noqa: E402


class InventoryTest(unittest.TestCase):
    def setUp(self):
        self.inv = Inventory()
        self.inv.add("A1", 3, "2.50")
        self.inv.add("B2", 2, "0.35")

    def test_add_accumulates(self):
        self.inv.add("A1", 2, "2.50")
        self.assertEqual(self.inv.quantity("A1"), 5)

    def test_remove(self):
        self.inv.remove("A1", 2)
        self.assertEqual(self.inv.quantity("A1"), 1)

    def test_remove_more_than_stock_fails_and_keeps_stock(self):
        with self.assertRaises(OutOfStock):
            self.inv.remove("B2", 3)
        self.assertEqual(self.inv.quantity("B2"), 2)

    def test_remove_unknown(self):
        with self.assertRaises(KeyError):
            self.inv.remove("ZZ", 1)

    def test_total_value_keeps_cents(self):
        self.assertEqual(self.inv.total_value(), Decimal("8.20"))


if __name__ == "__main__":
    unittest.main()
