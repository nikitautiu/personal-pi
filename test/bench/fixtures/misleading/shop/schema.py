"""Which settings reach the rest of the code. A settings file can carry anything (old exports are full of junk
keys, and newer files carry settings an older build must not half-understand); only fields this build reads pass."""
from .fields import FIELDS
from .version import SUPPORTED_FORMAT

KNOWN = {f.name: f.kind for f in FIELDS if f.since <= SUPPORTED_FORMAT}


def coerce(raw):
    """raw: {key: text}. Returns {key: typed value} for the known keys; everything else is dropped."""
    out = {}
    for key, text in raw.items():
        kind = KNOWN.get(key)
        if kind is None:
            continue
        out[key] = kind(text)
    return out
