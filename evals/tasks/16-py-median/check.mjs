import { spawnSync } from 'node:child_process';

const code = `
from stats import mean, median, mode
assert median([1, 2, 3, 4]) == 2.5, median([1, 2, 3, 4])
assert median([3, 1, 2]) == 2
assert median([5]) == 5
assert median([4, 1]) == 2.5
try:
    median([])
    raise SystemExit("median([]) did not raise")
except ValueError:
    pass
assert mode([3, 1, 3, 1, 2]) == 1, mode([3, 1, 3, 1, 2])
assert mode([5, 5, 2]) == 5
assert mode([9]) == 9
assert mean([1, 2]) == 1.5
print("ok")
`;
const r = spawnSync(process.env.EVAL_PYTHON, ['-B', '-c', code], { encoding: 'utf8' });
if (r.status !== 0) {
  console.error(r.stderr || r.stdout);
  process.exit(1);
}
