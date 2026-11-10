from .config import TIMEOUT_S, RETRIES


def handle(req):
    return {'service': 'mail', 'timeout': TIMEOUT_S, 'retries': RETRIES, 'req': req}
