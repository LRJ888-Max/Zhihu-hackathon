"""Common browser state and cookie operations for the OAuth callbacks."""

import secrets
import threading
from http.cookies import CookieError, SimpleCookie
from time import monotonic


_lock = threading.Lock()


def store(entries, value, ttl):
    key = secrets.token_urlsafe(32)
    now = monotonic()
    with _lock:
        for expired in [key for key, (_, expiry) in entries.items() if expiry <= now]:
            del entries[expired]
        entries[key] = (value, now + ttl)
    return key


def retrieve(entries, key, *, consume=False):
    with _lock:
        record = entries.pop(key, None) if consume else entries.get(key)
        if not record:
            return None
        value, expiry = record
        if expiry <= monotonic():
            entries.pop(key, None)
            return None
        return value


def cookie_name(provider, kind, config):
    prefix = '__Host-' if config[3].startswith('https:') else ''
    return f'{prefix}kanshan_{provider}_{kind}'


def read_cookie(handler, name):
    try:
        cookies = SimpleCookie(handler.headers.get('Cookie', ''))
    except CookieError:
        return None
    item = cookies.get(name)
    return item.value if item else None


def cookie(name, value, maximum_age):
    jar = SimpleCookie({name: value})
    item = jar[name]
    item['path'], item['max-age'] = '/', maximum_age
    item['httponly'], item['samesite'] = True, 'Lax'
    if name.startswith('__Host-'):
        item['secure'] = True
    return item.OutputString()


def redirect_to(handler, location, *cookies):
    handler.send_response(303)
    handler.send_header('Location', location)
    handler.send_header('Cache-Control', 'no-store')
    handler.send_header('Referrer-Policy', 'no-referrer')
    for value in cookies:
        handler.send_header('Set-Cookie', value)
    handler.end_headers()
