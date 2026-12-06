"""Server-side Zhihu sign-in for the workbench."""

import hmac
import http.client
import json
import os
import secrets
from urllib.parse import parse_qs, urlencode, urlsplit

from F10.oauth_flow import cookie, cookie_name, read_cookie, redirect_to, retrieve, store


PREFIX = '/mail-api/zhihu/oauth'
CALLBACK = PREFIX + '/callback'
STATUS = PREFIX + '/status'
LOGIN = PREFIX + '/login'
LOGOUT = PREFIX + '/logout'
HOST = 'openapi.zhihu.com'
FLOW_TTL = 600

_flows = {}
_sessions = {}


def windows_app_key(app_id):
    if os.name != 'nt' or not app_id:
        return ''
    try:
        import win32cred
        from pywintypes import error
    except ImportError:
        return ''
    try:
        credential = win32cred.CredRead('InquiryDesk:ZhihuOAuth:'+app_id, win32cred.CRED_TYPE_GENERIC)
    except error as exc:
        if exc.winerror in (1168, 1312):
            return ''
        raise
    return credential['CredentialBlob'].decode('utf-16-le').strip()


def configuration():
    app_id = os.environ.get('ZHIHU_OAUTH_APP_ID', '').strip()
    app_key = os.environ.get('ZHIHU_OAUTH_APP_KEY', '').strip() or windows_app_key(app_id)
    redirect = os.environ.get('ZHIHU_OAUTH_REDIRECT_URI', '').strip()
    try:
        target = urlsplit(redirect)
        local = target.scheme == 'http' and target.hostname in ('localhost', '127.0.0.1', '::1')
        if (not app_id or not app_key or not target.hostname or target.username is not None
                or target.path != CALLBACK or target.fragment
                or not (target.scheme == 'https' or local)):
            return None
        target.port
    except ValueError:
        return None
    return app_id, app_key, redirect, f'{target.scheme}://{target.netloc}'


def zhihu_cookie(kind, config):
    return cookie_name('zhihu', kind, config)


def provider_json(path, *, form=None, token=None):
    headers = {'Accept': 'application/json'}
    body = None
    if form is not None:
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
        body = urlencode(form).encode('ascii')
    if token is not None:
        headers['Authorization'] = 'Bearer ' + token
    client = http.client.HTTPSConnection(HOST, timeout=8)
    try:
        client.request('POST' if form is not None else 'GET', path, body, headers)
        response = client.getresponse()
        raw = response.read(32769)
        if response.status != 200 or len(raw) > 32768:
            raise ValueError('Zhihu OAuth response')
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise ValueError('Zhihu OAuth object expected')
        if result.get('code') == 20000 and isinstance(result.get('data'), dict):
            return result['data']
        return result
    finally:
        client.close()


AVATAR_KEYS = {'avatar_path', 'avatar', 'avatar_url', 'avatarurl', 'avatar_url_template', 'authoravatar', 'headimgurl', 'picture', 'portrait', 'icon'}


def safe_avatar_url(profile):
    for key, value in profile.items():
        if key.lower() in AVATAR_KEYS and isinstance(value, str):
            url = value.strip().replace('{size}', 'l')
            if not url or len(url) > 2048 or any(c.isspace() for c in url):
                continue
            if url.startswith('//'):
                url = 'https:' + url
            elif url.startswith('http://'):
                url = 'https://' + url[7:]
            elif key.lower() == 'avatar_path' and ':' not in url and '..' not in url:
                url = 'https://picx.zhimg.com/' + url.lstrip('/')
            parsed = urlsplit(url)
            if parsed.scheme == 'https' and parsed.hostname:
                return url
    return ''


def fetch_account(config, code):
    app_id, app_key, redirect, _ = config
    result = provider_json('/access_token', form={
        'app_id': app_id, 'app_key': app_key, 'grant_type': 'authorization_code', 'redirect_uri': redirect, 'code': code,
    })
    token, ttl = result.get('access_token'), result.get('expires_in')
    if (not isinstance(token, str) or not token or len(token) > 4096 or any(c.isspace() for c in token)
            or type(ttl) is not int or ttl <= 0):
        raise ValueError('Zhihu OAuth token missing')
    profile = provider_json('/user', token=token)
    uid, name = profile.get('uid'), profile.get('fullname')
    if type(uid) is not int or uid <= 0 or not isinstance(name, str) or not name.strip():
        raise ValueError('Zhihu OAuth identity missing')
    account = {'id': str(uid), 'name': name.strip()[:100]}
    avatar = safe_avatar_url(profile)
    if avatar:
        account['avatar'] = avatar
    return account, ttl


def handle_get(handler, request):
    config = configuration()
    if request.path == STATUS:
        account = retrieve(_sessions, read_cookie(handler, zhihu_cookie('session', config))) if config else None
        payload = {'configured': bool(config), 'user': account}
        if config:
            payload['origin'] = config[3]
        handler.send_json(payload)
        return
    if not config:
        redirect_to(handler, '/?zhihu=unavailable#inquiries')
        return
    query = parse_qs(request.query, keep_blank_values=True)
    flow = read_cookie(handler, zhihu_cookie('flow', config))
    state, code = query.get('state', []), query.get('authorization_code', [])
    clear_flow = cookie(zhihu_cookie('flow', config), '', 0)
    expected = retrieve(_flows, flow, consume=True)
    if (not expected or len(state) != 1 or not state[0].isascii()
            or not hmac.compare_digest(expected, state[0])):
        redirect_to(handler, '/?zhihu=state#inquiries', clear_flow)
        return
    if len(code) != 1 or not 1 <= len(code[0]) <= 4096:
        redirect_to(handler, '/?zhihu=cancelled#inquiries', clear_flow)
        return
    try:
        account, ttl = fetch_account(config, code[0])
    except (ValueError, OSError, http.client.HTTPException, RecursionError):
        redirect_to(handler, '/?zhihu=unavailable#inquiries', clear_flow)
        return
    retrieve(_sessions, read_cookie(handler, zhihu_cookie('session', config)), consume=True)
    session = store(_sessions, account, ttl)
    redirect_to(handler, '/#inquiries', clear_flow, cookie(zhihu_cookie('session', config), session, ttl))


def handle_post(handler, path):
    config = configuration()
    if not config or handler.headers.get_all('Origin', []) != [config[3]] or not handler.origin_allowed():
        handler.send_error(403)
        return
    if path == LOGOUT:
        retrieve(_sessions, read_cookie(handler, zhihu_cookie('session', config)), consume=True)
        retrieve(_flows, read_cookie(handler, zhihu_cookie('flow', config)), consume=True)
        redirect_to(handler, '/#inquiries', cookie(zhihu_cookie('session', config), '', 0), cookie(zhihu_cookie('flow', config), '', 0))
        return
    retrieve(_flows, read_cookie(handler, zhihu_cookie('flow', config)), consume=True)
    state = secrets.token_urlsafe(32)
    flow = store(_flows, state, FLOW_TTL)
    params = urlencode({'redirect_uri': config[2], 'app_id': config[0], 'response_type': 'code', 'state': state})
    redirect_to(handler, f'https://{HOST}/authorize?{params}', cookie(zhihu_cookie('flow', config), flow, FLOW_TTL))
