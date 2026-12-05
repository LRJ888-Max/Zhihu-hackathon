"""Google OAuth and the Gmail API operations used by the inbox."""

import base64
import binascii
import email
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import re
import secrets
from concurrent.futures import ThreadPoolExecutor
from email import policy
from email.utils import getaddresses
from time import monotonic
from urllib.parse import parse_qs, urlencode, urlsplit

from F10.oauth_flow import cookie, cookie_name, read_cookie, redirect_to, retrieve, store
from F15.sessions import SessionExpired


PREFIX = '/gmail/oauth'
STATUS = PREFIX + '/status'
LOGIN = PREFIX + '/login'
CALLBACK = PREFIX + '/callback'
PROVIDER = 'gmail-oauth'
SCOPES = frozenset('https://www.googleapis.com/auth/gmail.' + scope for scope in ('readonly', 'compose'))
FLOW_TTL = 600
_flows = {}
GMAIL_API = '/gmail/v1/users/me'
MESSAGE_ID = re.compile(r'[A-Za-z0-9_-]{1,128}')


class GoogleError(OSError):
    def __init__(self, status, reason):
        super().__init__('Google request failed')
        self.status = status
        self.reason = reason


class ResponseTooLarge(ValueError):
    pass


def configuration():
    client_id = os.environ.get('GMAIL_OAUTH_CLIENT_ID', '').strip()
    client_secret = os.environ.get('GMAIL_OAUTH_CLIENT_SECRET', '').strip()
    redirect = os.environ.get('GMAIL_OAUTH_REDIRECT_URI', '').strip()
    try:
        target = urlsplit(redirect)
        target.port
        local = target.hostname in ('localhost', '127.0.0.1', '::1')
        if (not client_id or not client_secret or not target.hostname or target.username is not None
                or target.path != '/mail-api'+CALLBACK or target.query or target.fragment
                or not (target.scheme == 'https' or local and target.scheme == 'http')):
            return None
        if not local:
            try:
                ipaddress.ip_address(target.hostname)
            except ValueError:
                pass
            else:
                return None
    except ValueError:
        return None
    return client_id, client_secret, redirect, f'{target.scheme}://{target.netloc}'


def base64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode('ascii')


def request_json(host, path, *, form=None, token=None, payload=None, limit=32768):
    headers = {'Accept': 'application/json'}
    body = None
    if form is not None:
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
        body = urlencode(form).encode('ascii')
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(payload).encode('utf-8')
    if token is not None:
        headers['Authorization'] = 'Bearer ' + token
    client = http.client.HTTPSConnection(host, timeout=10)
    try:
        client.request('POST' if body is not None else 'GET', path, body, headers)
        response = client.getresponse()
        raw = response.read(limit+1)
        if len(raw) > limit:
            raise ResponseTooLarge()
        if response.status != 200:
            try:
                error = json.loads(raw)
            except (ValueError, RecursionError):
                error = None
            raise GoogleError(response.status, error.get('error') if isinstance(error, dict) else None)
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise OSError('Invalid Google response')
        return result
    except (json.JSONDecodeError, UnicodeError, RecursionError, http.client.HTTPException) as error:
        raise OSError('Invalid Google response') from error
    finally:
        client.close()


def exchange(config, **form):
    result = request_json('oauth2.googleapis.com','/token',
                          form={**form, 'client_id':config[0], 'client_secret':config[1]})
    token, ttl = result.get('access_token'), result.get('expires_in')
    if (not isinstance(token, str) or not token.isascii() or not 1 <= len(token) <= 4096
            or any(ord(char) < 33 or ord(char) == 127 for char in token) or type(ttl) is not int or ttl <= 0):
        raise OSError('Missing Google access token')
    return result, (token, monotonic() + ttl)


def provider_matches(account):
    return len(account) == 4 and account[2] == PROVIDER


def gmail_cookie(kind, config):
    return cookie_name('gmail', kind, config)


def session_token(handler, config=None):
    config = config or configuration()
    return read_cookie(handler, gmail_cookie('session', config)) if config else None


def clear_session_cookie():
    config = configuration()
    return cookie(gmail_cookie('session', config), '', 0) if config else None


def start(handler):
    config = configuration()
    if not config or handler.headers.get_all('Origin', []) != [config[3]] or not handler.origin_allowed():
        handler.send_error(403)
        return
    flow_cookie = gmail_cookie('flow', config)
    retrieve(_flows, read_cookie(handler, flow_cookie), consume=True)
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    flow = store(_flows, (state, verifier), FLOW_TTL)
    params = urlencode({
        'client_id':config[0], 'redirect_uri':config[2], 'response_type':'code',
        'scope':' '.join(sorted(SCOPES)), 'access_type':'offline', 'prompt':'consent', 'state':state,
        'code_challenge':base64url(hashlib.sha256(verifier.encode('ascii')).digest()), 'code_challenge_method':'S256',
    })
    redirect_to(handler, 'https://accounts.google.com/o/oauth2/v2/auth?'+params, cookie(flow_cookie, flow, FLOW_TTL))


def status(handler, sessions):
    config = configuration()
    account = None
    if current := session_token(handler, config):
        try:
            with sessions.access(current, touch=False) as session:
                address, _, _, client_id = oauth_account(sessions, session)
                if client_id != config[0]:
                    raise SessionExpired()
                account = {'address':address, 'canDraft':session.can_draft}
        except SessionExpired:
            pass
    handler.send_json({'configured':bool(config), 'account':account})


def callback(handler, request, sessions):
    config = configuration()
    if not config:
        redirect_to(handler, '/?gmail=unavailable#inquiries')
        return
    flow_cookie = gmail_cookie('flow', config)
    clear_flow = cookie(flow_cookie, '', 0)
    expected = retrieve(_flows, read_cookie(handler, flow_cookie), consume=True)
    def finish(outcome, *cookies):
        redirect_to(handler, f'/?gmail={outcome}#inquiries', clear_flow, *cookies)

    query = parse_qs(request.query, keep_blank_values=True)
    state, code = query.get('state', []), query.get('code', [])
    if not expected or len(state) != 1 or not state[0].isascii() or not hmac.compare_digest(expected[0], state[0]):
        finish('state')
        return
    if query.get('error') == ['access_denied']:
        finish('cancelled')
        return
    if len(code) != 1 or not 1 <= len(code[0]) <= 4096:
        finish('unavailable')
        return
    try:
        result, access = exchange(config, grant_type='authorization_code', code=code[0],
                                  code_verifier=expected[1], redirect_uri=config[2])
        if not isinstance(result.get('scope'), str) or not SCOPES.issubset(result['scope'].split()):
            finish('scope')
            return
        refresh = result.get('refresh_token')
        if not isinstance(refresh, str) or not refresh.isascii() or not 1 <= len(refresh) <= 4096:
            raise OSError('Missing Google refresh token')
        profile = gmail_request('/profile', access[0])
        address = profile.get('emailAddress')
        if not isinstance(address, str) or not re.fullmatch(r'[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+', address):
            raise OSError('Missing Gmail address')
        previous = session_token(handler, config)
        token = sessions.open((address, refresh, PROVIDER, config[0]), can_draft=True, oauth_token=access)
        if previous and previous != token:
            try:
                with sessions.access(previous, touch=False) as session:
                    oauth_account(sessions, session)
                    sessions.revoke(session)
            except SessionExpired:
                pass
    except (OSError, ValueError):
        finish('unavailable')
        return
    finish('connected', cookie(gmail_cookie('session', config), token, sessions.ttl))


def oauth_account(sessions, session):
    account = sessions.credentials(session)
    if not provider_matches(account):
        raise SessionExpired()
    return account


def access_token(sessions, session, *, retry=False):
    _, refresh, _, client_id = oauth_account(sessions, session)
    config = configuration()
    if not config or client_id != config[0]:
        raise SessionExpired()
    if session.oauth_token and not retry and session.oauth_token[1] > monotonic()+30:
        return session.oauth_token[0]
    try:
        _, session.oauth_token = exchange(config, grant_type='refresh_token', refresh_token=refresh)
    except GoogleError as error:
        if error.reason == 'invalid_grant':
            raise SessionExpired() from error
        raise
    return session.oauth_token[0]


def gmail_request(path, token, *, payload=None, limit=32768):
    return request_json('gmail.googleapis.com', GMAIL_API+path, token=token, payload=payload, limit=limit)


def call(sessions, session, action):
    try:
        return action(access_token(sessions, session))
    except GoogleError as error:
        if error.status != 401:
            raise
    try:
        return action(access_token(sessions, session,retry=True))
    except GoogleError as error:
        if error.status == 401:
            raise SessionExpired() from error
        raise


def reply_address(sender):
    addresses = getaddresses([sender])
    if len(addresses) == 1 and re.fullmatch(r'[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+', addresses[0][1]):
        return addresses[0][1]
    return None


def read_message(token, row, plain_text):
    uid = row['id']
    try:
        message = gmail_request(f'/messages/{uid}?format=raw&fields=raw,internalDate,threadId',token,limit=720000)
    except GoogleError as error:
        if error.status == 404:
            return None
        raise
    except ResponseTooLarge:
        return None
    raw = message.get('raw')
    if not isinstance(raw, str):
        return None
    try:
        mime = email.message_from_bytes(base64.b64decode(raw+'='*(-len(raw)%4),altchars=b'-_',validate=True),policy=policy.default)
        body = plain_text(mime)
    except (binascii.Error, ValueError, LookupError, TypeError):
        return None
    if not body:
        return None
    thread = message.get('threadId')
    stamp = message.get('internalDate')
    return {'uid':uid, 'subject':str(mime.get('Subject','')), 'from':str(mime.get('From','')),
            'date':str(mime.get('Date','')), 'body':body, 'messageId':str(mime.get('Message-ID','')),
            'inReplyTo':str(mime.get('In-Reply-To',''))[:2048], 'references':str(mime.get('References',''))[-8192:],
            'thread':thread if isinstance(thread,str) and MESSAGE_ID.fullmatch(thread) else None,
            'stamp':int(stamp) if isinstance(stamp,str) and stamp.isascii() and stamp.isdigit() and len(stamp)<=18 else 0}


def list_messages(sessions, session, plain_text, *, separate=False):
    def collect(token):
        response = gmail_request('/messages?labelIds=INBOX&maxResults=20&fields=messages(id)',token)
        rows = response.get('messages', [])
        if not isinstance(rows, list):
            raise OSError('Invalid Gmail message list')
        rows = [row for row in rows[:20] if isinstance(row,dict) and isinstance(row.get('id'),str) and MESSAGE_ID.fullmatch(row['id'])]
        with ThreadPoolExecutor(max_workers=4) as pool:
            records = list(pool.map(lambda row: session.messages.get(row['id']) or read_message(token,row,plain_text), rows))
        return {row['uid']:row for row in records if row}

    session.messages = call(sessions,session,collect)
    rows = sorted(session.messages.values(),key=lambda item:item['stamp'],reverse=True)
    def item_for(row):
        uid = row['uid']
        return {**{key:value for key,value in row.items() if key not in ('thread','stamp')},
                'replyAddress':reply_address(row['from']), 'processed':uid in session.written or uid in session.sent,
                'unconfirmed':uid in session.uncertain, 'sent':uid in session.sent, 'sendUnconfirmed':uid in session.send_uncertain}
    if separate:
        return {'items':[{**item_for(row),'threadId':row['thread'],'receivedAt':row['stamp'] or None} for row in rows]}
    threads = {}
    for row in rows:
        thread = row['thread'] or row['uid']
        if thread in threads:
            threads[thread]['threadSize'] += 1
        else:
            threads[thread] = {**item_for(row),'threadSize':1}
    return {'items':list(threads.values())}


def create_draft(sessions, session, uid, encoded, thread):
    message = {'raw':base64url(encoded)}
    if thread:
        message['threadId'] = thread
    session.uncertain.add(uid)
    sessions.persist(session)
    try:
        result = call(sessions,session,lambda token: gmail_request('/drafts',token,payload={'message':message}))
    except (GoogleError, SessionExpired) as error:
        if isinstance(error,SessionExpired) or 400 <= error.status < 500 and error.status != 408:
            session.uncertain.discard(uid)
            sessions.persist(session)
        raise
    if not isinstance(result.get('id'),str) or not result['id']:
        raise OSError('Missing Gmail draft confirmation')
    session.uncertain.discard(uid)
    session.written.add(uid)
    sessions.persist(session)
    return {'ok':True}


def send_reply(sessions, session, uid, encoded, thread):
    message = {'raw':base64url(encoded)}
    if thread:
        message['threadId'] = thread
    session.send_uncertain.add(uid)
    sessions.persist(session)
    try:
        result = call(sessions,session,lambda token: gmail_request('/messages/send',token,payload=message))
    except (GoogleError, SessionExpired) as error:
        if isinstance(error,SessionExpired) or 400 <= error.status < 500 and error.status != 408:
            session.send_uncertain.discard(uid)
            sessions.persist(session)
        raise
    if not isinstance(result.get('id'),str) or not MESSAGE_ID.fullmatch(result['id']):
        raise OSError('Missing Gmail send confirmation')
    session.send_uncertain.discard(uid)
    session.sent.add(uid)
    sessions.persist(session)
    return {'ok':True}
