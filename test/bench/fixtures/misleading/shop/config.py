"""Store settings."""
from . import cache


def load(path):
    """The settings of the store whose file is at `path`."""
    return dict(cache.get_or_parse(path))
