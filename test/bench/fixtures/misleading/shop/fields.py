"""Every setting a store file may carry: name, type, and the settings-file format that introduced it."""
from collections import namedtuple

Field = namedtuple("Field", "name kind since")

FIELDS = [
    Field("store_name", str, 1),
    Field("currency", str, 1),
    Field("free_shipping_over", float, 1),
    Field("tax_rate", float, 2),
    Field("rounding", str, 2),
]
