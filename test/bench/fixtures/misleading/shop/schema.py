"""Which settings a store may have, and their types. A settings file can carry anything (old exports are full of
junk keys); only what is listed here reaches the rest of the code."""

KNOWN = {
    "store_name": str,
    "currency": str,
    "free_shipping_over": float,
}


def coerce(raw):
    """raw: {key: text}. Returns {key: typed value} for the known keys; everything else is dropped."""
    out = {}
    for key, text in raw.items():
        kind = KNOWN.get(key)
        if kind is None:
            continue
        out[key] = kind(text)
    return out
