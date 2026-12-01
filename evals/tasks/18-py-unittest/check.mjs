// Runs its own copy of the project's tests (the agent may not weaken them), plus a few more.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const tests = `
import os, sys, unittest
from decimal import Decimal
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from inventory import Inventory, OutOfStock

class HiddenInventoryTest(unittest.TestCase):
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

    def test_remove_all(self):
        self.inv.remove("A1", 3)
        self.assertEqual(self.inv.quantity("A1"), 0)

    def test_remove_more_than_stock_fails_and_keeps_stock(self):
        with self.assertRaises(OutOfStock):
            self.inv.remove("B2", 3)
        self.assertEqual(self.inv.quantity("B2"), 2)

    def test_remove_unknown(self):
        with self.assertRaises(KeyError):
            self.inv.remove("ZZ", 1)

    def test_total_value_keeps_cents(self):
        self.assertEqual(self.inv.total_value(), Decimal("8.20"))

    def test_total_value_rounds(self):
        inv = Inventory()
        inv.add("C3", 3, "0.333")
        self.assertEqual(inv.total_value(), Decimal("1.00"))

    def test_empty(self):
        self.assertEqual(Inventory().total_value(), Decimal("0"))

if __name__ == "__main__":
    unittest.main()
`;
mkdirSync('__hidden__', { recursive: true });
writeFileSync('__hidden__/test_hidden.py', tests);
const r = spawnSync(process.env.EVAL_PYTHON, ['-B', '__hidden__/test_hidden.py'], {
  encoding: 'utf8',
});
if (r.status !== 0) {
  console.error(r.stderr || r.stdout);
  process.exit(1);
}
