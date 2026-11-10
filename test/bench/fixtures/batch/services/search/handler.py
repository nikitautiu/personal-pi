from .config import TIMEOUT_S, RETRIES


def handle(req):
    return {'service': 'search', 'timeout': TIMEOUT_S, 'retries': RETRIES, 'req': req}
