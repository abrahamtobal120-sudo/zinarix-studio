import re

_UNITS = {"d": 86400, "h": 3600, "m": 60, "s": 1}
_ORDER = "dhms"
_PART = re.compile(r"\s*(\d+)([a-zA-Z])")


def parse_duration(text):
    """Turn a human duration into a number of seconds (an int).

    See the task: parts like "1h30m" or "1h 5m 10s", units d/h/m/s, largest
    first, each at most once; anything else raises ValueError.
    """
    if not isinstance(text, str):
        raise ValueError("not a string")
    rest = text.strip()
    if not rest:
        raise ValueError("empty duration")
    total = 0
    last = -1
    pos = 0
    while pos < len(rest):
        m = _PART.match(rest, pos)
        if not m:
            raise ValueError(f"bad duration: {text!r}")
        unit = m.group(2).lower()
        if unit not in _UNITS:
            raise ValueError(f"unknown unit {unit!r}")
        rank = _ORDER.index(unit)
        if rank <= last:
            raise ValueError("units repeated or out of order")
        last = rank
        total += int(m.group(1)) * _UNITS[unit]
        pos = m.end()
    return total
