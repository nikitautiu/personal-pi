"""Parsed settings files, kept per path until the file changes."""
import os

from . import schema

_parsed = {}   # path -> (mtime, settings)


def _read(path):
    raw = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.split("#", 1)[0].strip()
            if not line or "=" not in line:
                continue
            key, value = line.split("=", 1)
            raw[key.strip().lower()] = value.strip()
    return raw


def get_or_parse(path):
    mtime = os.stat(path).st_mtime_ns
    hit = _parsed.get(path)
    if hit and hit[0] == mtime:
        return hit[1]
    settings = schema.coerce(_read(path))
    _parsed[path] = (mtime, settings)
    return settings
