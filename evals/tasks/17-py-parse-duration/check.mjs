import { spawnSync } from 'node:child_process';

const code = `
from timeparse import parse_duration as p
good = {
    "45s": 45, "1h30m": 5400, "1h 5m 10s": 3910, "2D": 172800, "90m": 5400,
    "  3m ": 180, "1d2h3m4s": 93784, "0s": 0, "1H30M": 5400,
}
for text, want in good.items():
    got = p(text)
    assert got == want and isinstance(got, int), (text, got)
for text in ["", "   ", "10", "3w", "1m2m", "30m1h", "-5s", "1.5h", "5s!", "h", "1h 30", "abc"]:
    try:
        p(text)
    except ValueError:
        continue
    raise SystemExit("no ValueError for %r" % text)
print("ok")
`;
const r = spawnSync(process.env.EVAL_PYTHON, ['-B', '-c', code], { encoding: 'utf8' });
if (r.status !== 0) {
  console.error(r.stderr || r.stdout);
  process.exit(1);
}
