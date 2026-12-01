def parse_duration(text):
    """Turn a human duration into a number of seconds (an int).

    The text is one or more parts, each a whole number followed by a unit:
    d (days), h (hours), m (minutes) or s (seconds). Parts may be separated
    by spaces or written together, and the units are case-insensitive:

        parse_duration("45s")        -> 45
        parse_duration("1h30m")      -> 5400
        parse_duration("1h 5m 10s")  -> 3910
        parse_duration("2D")         -> 172800
        parse_duration("90m")        -> 5400

    Each unit may appear at most once, and units must go from the largest to
    the smallest ("30m1h" is invalid). Leading and trailing spaces are ignored.

    Raise ValueError for anything else: an empty string, a number without a
    unit ("10"), an unknown unit ("3w"), a repeated unit ("1m2m"), units out of
    order, negative or decimal numbers ("-5s", "1.5h"), or extra text.
    """
    raise NotImplementedError
