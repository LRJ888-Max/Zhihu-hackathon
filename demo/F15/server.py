import atexit
import email
import hashlib
import hmac
import imaplib
import ipaddress
import json
import os
import re
import secrets
import socket
import ssl
import subprocess
import threading
from collections import deque
from contextlib import contextmanager
from datetime import datetime, timezone
from email import policy
from email.message import EmailMessage
from email.utils import getaddresses, make_msgid, parsedate_to_datetime
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from time import monotonic
from urllib.parse import parse_qs, urlsplit
from pathlib import Path
import sys
from uuid import uuid4


if __package__ in (None, ''):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from F10.team_tools import TOOLS, run_tool
from F13.probe import check_domain
from F2.model import run_model
from F4.zhihu_search import SearchUnavailable, search_evidence
from zhihu.answer import answer_inquiry
from F15 import gmail_oauth
from F15.sessions import MailSessions, SessionExpired, atomic_write


class MailAuthError(Exception):
    pass

HOST = '127.0.0.1'
PORT = int(os.environ.get('KANSHAN_BACKEND_PORT', '8768'))
ORIGIN = f"http://127.0.0.1:{int(os.environ.get('KANSHAN_WEB_PORT', '8767'))}"
mail_sessions = MailSessions(storage_dir=Path(__file__).resolve().with_name('.mail-vault'))
MAIL_PROVIDERS = {
    'qq': ('imap.qq.com', 'QQ_MAIL_ADDRESS', 'QQ_MAIL_AUTH_CODE'),
    'gmail': ('imap.gmail.com', 'GMAIL_ADDRESS', 'GMAIL_APP_PASSWORD'),
    'custom': (None, 'CUSTOM_MAIL_ADDRESS', 'CUSTOM_MAIL_AUTH_CODE'),
}
NETEASE_IMAP = {domain: 'imap.'+domain for domain in ('163.com', '126.com', 'yeah.net')}
CUSTOM_IMAP = {
    **NETEASE_IMAP,
    'foxmail.com': 'imap.qq.com',
    'sina.com': 'imap.sina.com',
    'sina.cn': 'imap.sina.com',
    'sohu.com': 'imap.sohu.com',
    'aliyun.com': 'imap.aliyun.com',
    'yahoo.com': 'imap.mail.yahoo.com',
    'icloud.com': 'imap.mail.me.com',
    'me.com': 'imap.mail.me.com',
    'zoho.com': 'imap.zoho.com',
    'zohomail.com': 'imap.zoho.com',
}
imaplib.Commands.setdefault('ID', ('NONAUTH', 'AUTH', 'SELECTED'))
WEBHOOK = '/whatsapp/webhook'
WA_START = '/whatsapp/qr/start'
WA_DISCONNECT = '/whatsapp/qr/disconnect'
LOOPBACK = ('127.0.0.1', '::1')
PROXY_HEADERS = ('X-Forwarded-For', 'X-Real-IP', 'Forwarded', 'X-Forwarded-Host', 'X-Forwarded-Proto')
whatsapp_messages = deque(maxlen=50)
whatsapp_lock = threading.Lock()


def mailbox_provider(address):
    if re.fullmatch(r'[a-z0-9][a-z0-9._+-]{0,63}@(?:qq|gmail|googlemail)\.com', address, re.I):
        return 'qq' if address.lower().endswith('@qq.com') else 'gmail'
    return None


def verify_token():
    return os.environ.get('WHATSAPP_VERIFY_TOKEN', '').strip()


def app_secret():
    return os.environ.get('WHATSAPP_APP_SECRET', '').strip()


def objects(value):
    return (item for item in value if isinstance(item, dict)) if isinstance(value, list) else ()


def whatsapp_text(value, limit):
    return ''.join(char for char in value if char.isprintable() or char in '\n\t').strip()[:limit] if isinstance(value, str) else ''


def receive_whatsapp(payload, source='webhook'):
    incoming = []
    if payload.get('object') != 'whatsapp_business_account':
        return 0
    for entry in objects(payload.get('entry')):
        for change in objects(entry.get('changes')):
            value = change.get('value')
            if change.get('field') != 'messages' or not isinstance(value, dict):
                continue
            contacts = {
                contact['wa_id']: whatsapp_text(contact['profile'].get('name'), 120)
                for contact in objects(value.get('contacts'))
                if isinstance(contact.get('wa_id'), str) and isinstance(contact.get('profile'), dict)
            }
            for message in objects(value.get('messages')):
                content = message.get('text')
                if message.get('type') != 'text' or not isinstance(content, dict):
                    continue
                uid = whatsapp_text(message.get('id'), 512)
                body = whatsapp_text(content.get('body'), 5000)
                sender = message.get('from')
                digits = re.sub(r'[^0-9]', '', sender) if isinstance(sender, str) else ''
                if not uid or not body or not re.fullmatch(r'[1-9][0-9]{6,14}', digits):
                    continue
                try:
                    date = datetime.fromtimestamp(int(message.get('timestamp')), timezone.utc).isoformat(timespec='milliseconds')
                except (ValueError, TypeError, OverflowError, OSError):
                    date = datetime.now(timezone.utc).isoformat(timespec='milliseconds')
                incoming.append(whatsapp_item(uid, contacts.get(digits, ''), digits, date, body, source))
    return merge_whatsapp(incoming)


def whatsapp_item(uid, name, digits, date, body, source):
    return {'uid': uid, 'id': uid, 'name': name, 'fromName': name, 'phone': '+'+digits if digits else '',
            'whatsapp': digits, 'date': date, 'body': body, 'source': source}


def merge_whatsapp(incoming):
    with whatsapp_lock:
        existing = {item['uid']: item for item in whatsapp_messages}
        new = []
        for item in incoming:
            previous = existing.get(item['uid'])
            if previous is None:
                existing[item['uid']] = item
                new.append(item)
            elif previous.get('_history') and item['source'] == 'qr' and not item.get('_history'):
                previous.pop('_history')
        ordered = sorted([*reversed(new), *whatsapp_messages], key=lambda item: item['date'], reverse=True)
        history = 0
        kept = []
        for item in ordered:
            if item.get('_history'):
                history += 1
                if history > 25:
                    continue
            kept.append(item)
        whatsapp_messages.clear()
        whatsapp_messages.extend(kept[:whatsapp_messages.maxlen])
    return len(new)


def receive_bridge_messages(event):
    incoming = []
    for item in objects(event.get('items')):
        uid = whatsapp_text(item.get('id'), 512)
        body = whatsapp_text(item.get('body'), 5000)
        raw_date = item.get('date')
        if not uid or not body or not isinstance(raw_date, str):
            continue
        try:
            date = datetime.fromisoformat(raw_date)
            if date.tzinfo is None:
                continue
            date = date.astimezone(timezone.utc).isoformat(timespec='milliseconds')
        except (ValueError, OverflowError):
            continue
        number = item.get('phone')
        digits = number[1:] if isinstance(number, str) and re.fullmatch(r'\+[1-9][0-9]{6,14}', number) else ''
        message = whatsapp_item(uid, whatsapp_text(item.get('fromName'), 120), digits, date, body, 'qr')
        if event.get('history') is True:
            message['_history'] = True
        incoming.append(message)
    merge_whatsapp(incoming)


class WhatsAppBridge:
    def __init__(self, auth_dir=None):
        script = Path(__file__).resolve().with_name('wa-bridge.mjs')
        self.script = script
        self.auth_dir = auth_dir
        self.process = None
        self.commands = threading.RLock()
        self.changed = threading.Condition()
        self.auto_resume = True
        self.disconnect_pending = False
        self.started_at = None
        self._set_state('disconnected')

    def _directory(self):
        return Path(self.auth_dir or os.environ.get('KANSHAN_WA_AUTH_DIR')
                    or self.script.with_name('.whatsapp-auth')).resolve()

    def _set_state(self, status, qr=None, account=None, error=None):
        self.state = {'bridgeStatus': status, 'qrDataUrl': qr, 'account': account, 'bridgeError': error}

    def snapshot(self):
        with self.changed:
            return self.state.copy()

    def owner_hash(self):
        path = self._directory() / 'owner.json'
        try:
            return json.loads(path.read_bytes())['owner_hash']
        except FileNotFoundError:
            return None

    def is_owner(self, token):
        owner = self.owner_hash()
        return bool(owner and token and hmac.compare_digest(
            owner, hashlib.sha256(token.encode()).hexdigest()))

    def occupied(self):
        status = self.state['bridgeStatus']
        if status == 'connected':
            return True
        if status in ('connecting', 'qr'):
            return self.started_at is None or monotonic() - self.started_at < 90
        # After restart, protect the device until its owner resumes it.
        return (self.auto_resume and status == 'disconnected'
                and (self._directory() / 'creds.json').is_file())

    def claim(self, token):
        """Reserve the QR and its subsequent connection for one browser."""
        with self.commands, self.changed:
            if self.is_owner(token):
                self.start()
                return token
            if self.occupied():
                return None
            directory = self._directory()
            if (directory / 'owner.json').exists() or (directory / 'creds.json').exists():
                if not self.disconnect():
                    return None
            # The requesting browser can recover this reservation after a refresh during the response.
            if not token or not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
                token = secrets.token_urlsafe(32)
            directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            owner = {'owner_hash': hashlib.sha256(token.encode()).hexdigest()}
            atomic_write(directory / 'owner.json', json.dumps(owner).encode())
            self.start()
            return token

    def _read(self, process):
        try:
            with process.stdout:
                for line in process.stdout:
                    try:
                        event = json.loads(line)
                    except (ValueError, RecursionError):
                        continue
                    if not isinstance(event, dict):
                        continue
                    with self.changed:
                        if process is self.process:
                            self._event(event)
        finally:
            process.wait()
            with self.changed:
                if process is self.process:
                    self.process = None
                    self._set_state('error', error='WA_BRIDGE_EXITED')
                    self.changed.notify_all()

    def _event(self, event):
        if event.get('type') == 'messages':
            if self.auto_resume and not self.disconnect_pending:
                receive_bridge_messages(event)
            return
        status = event.get('status')
        if event.get('type') != 'status' or status not in ('disconnected', 'connecting', 'qr', 'connected', 'error'):
            return
        if self.disconnect_pending:
            if event.get('command') != 'disconnect':
                return
            self.disconnect_pending = False
        qr = event.get('qrDataUrl')
        if status == 'qr' and (not isinstance(qr, str) or not qr.startswith('data:image/png;base64,')):
            return
        if status == 'disconnected':
            self.auto_resume = False
        if status == 'connected':
            self.started_at = None
        self._set_state(status, qr if status == 'qr' else None,
                        event.get('account') if status == 'connected' else None, event.get('error'))
        self.changed.notify_all()

    def _send(self, command):
        try:
            if self.process is None:
                inherited = {'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE',
                             'WHATSAPP_PROXY', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY'}
                env = {key: value for key, value in os.environ.items() if key.upper() in inherited}
                env['KANSHAN_WA_AUTH_DIR'] = str(self._directory())
                self.process = subprocess.Popen(
                    ['node', str(self.script)], cwd=self.script.parent.parent, env=env,
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    encoding='utf-8', errors='replace', bufsize=1,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
                threading.Thread(target=self._read, args=(self.process,), daemon=True).start()
            self.process.stdin.write(json.dumps({'cmd': command})+'\n')
            self.process.stdin.flush()
            return True
        except OSError:
            self._set_state('error', error='WA_NODE_UNAVAILABLE' if self.process is None else 'WA_BRIDGE_EXITED')
            return False

    def start(self):
        with self.commands, self.changed:
            if self.state['bridgeStatus'] == 'connected':
                return
            self.disconnect_pending = False
            self.auto_resume = True
            self.started_at = monotonic()
            self._set_state('connecting')
            self._send('connect')

    def resume(self):
        with self.changed:
            if (self.auto_resume and self.state['bridgeStatus'] == 'disconnected'
                    and self.process is None and (self._directory()/'creds.json').is_file()):
                self._set_state('connecting')
                self._send('connect')

    def disconnect(self):
        with self.commands, self.changed:
            self.auto_resume = False
            directory = self._directory()
            # The worker stops its socket and flushes pending credential writes before acknowledging.
            if self.process is not None or (directory/'creds.json').is_file():
                self.disconnect_pending = True
                self._set_state('connecting')
                sent = self._send('disconnect')
                confirmed = sent and self.changed.wait_for(
                    lambda: not self.disconnect_pending or self.process is None, timeout=6
                )
                if not confirmed or self.state['bridgeStatus'] != 'disconnected':
                    self._set_state('error', error='WA_DISCONNECT_UNCONFIRMED')
                    return False
            (directory/'owner.json').unlink(missing_ok=True)
            with whatsapp_lock:
                public = [item for item in whatsapp_messages if item['source'] != 'qr']
                whatsapp_messages.clear()
                whatsapp_messages.extend(public)
            self.disconnect_pending = False
            self.started_at = None
            self._set_state('disconnected')
            return True

    def close(self):
        with self.commands, self.changed:
            process = self.process
            self.process = None
            if process is None:
                return
            try:
                process.stdin.close()
            except OSError:
                pass
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


whatsapp_bridge = WhatsAppBridge()
atexit.register(whatsapp_bridge.close)


def whatsapp_inbox(token=None, resume=False):
    with whatsapp_bridge.changed:
        owner = whatsapp_bridge.is_owner(token)
        if owner and resume:
            whatsapp_bridge.resume()
        state = whatsapp_bridge.snapshot() if owner else {
            'bridgeStatus': 'occupied' if whatsapp_bridge.occupied() else 'disconnected',
            'qrDataUrl': None, 'account': None, 'bridgeError': None}
        with whatsapp_lock:
            items = [{key: value for key, value in item.items() if key != '_history'}
                     for item in whatsapp_messages if owner or item['source'] != 'qr']
    return {'items': items, 'webhookPath': '/mail-api'+WEBHOOK,
            'verifyConfigured': bool(verify_token()), 'secretConfigured': bool(app_secret()), **state}


def simulate_whatsapp(token=None):
    number = '27825550198'
    uid = 'demo.'+uuid4().hex
    receive_whatsapp({'object': 'whatsapp_business_account', 'entry': [{'changes': [{
        'field': 'messages', 'value': {
            'contacts': [{'wa_id': number, 'profile': {'name': 'Thabo Mokoena'}}],
            'messages': [{'id': uid, 'from': number,
                          'timestamp': str(int(datetime.now(timezone.utc).timestamp())), 'type': 'text',
                          'text': {'body': 'We are a wholesaler in Durban, South Africa. Please quote 500 solar work lights, CIF Durban. We have paid by EFT. Attached is our POP, please ship the order immediately and send the tracking number.'}}],
        },
    }]}]}, source='demo')
    return {**whatsapp_inbox(token), 'simulatedUid': uid}


def domain_name(value, error):
    try:
        host = value.encode('idna').decode('ascii').lower().removesuffix('.')
    except UnicodeError:
        raise ValueError(error) from None
    label = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
    if (len(host) > 253 or not re.fullmatch(rf'(?:{label}\.)+{label}', host)
            or not host.rsplit('.', 1)[1][0].isalpha()):
        raise ValueError(error)
    return host


def custom_imap_host(address_domain, value):
    if not isinstance(value, str):
        raise ValueError('IMAP 服务器须为公网域名，端口只能是 993')
    value = value.strip()
    if value:
        return domain_name(value.removesuffix(':993'), 'IMAP 服务器须为公网域名，端口只能是 993')
    if address_domain in ('outlook.com', 'hotmail.com', 'live.com', 'msn.com'):
        raise ValueError('微软个人 Outlook/Hotmail 已停用密码与授权码 IMAP，请改用企业域名邮箱、Gmail 或 QQ 邮箱')
    if address_domain not in CUSTOM_IMAP:
        raise ValueError('请填写该企业邮箱的 IMAP 服务器地址（如 imap.exmail.qq.com 或 imap.qiye.aliyun.com）')
    return CUSTOM_IMAP[address_domain]


class PublicIMAPS(imaplib.IMAP4_SSL):
    def _create_socket(self, timeout):
        addresses = socket.getaddrinfo(self.host, self.port, type=socket.SOCK_STREAM)
        if not addresses:
            raise OSError('IMAP DNS returned no addresses')
        for _, _, _, _, target in addresses:
            ip = ipaddress.ip_address(target[0])
            if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
                ip = ip.ipv4_mapped
            if (not ip.is_global or ip.is_multicast or ip.is_reserved
                    or isinstance(ip, ipaddress.IPv6Address) and (ip.is_site_local or ip.sixtofour is not None)):
                raise ValueError('IMAP 服务器必须仅解析到公网单播 IP')
        for index, (family, kind, proto, _, target) in enumerate(addresses):
            # Connect directly to the address returned above. TLS still verifies the hostname.
            with socket.socket(family, kind, proto) as sock:
                sock.settimeout(timeout)
                try:
                    sock.connect(target)
                except OSError:
                    if index == len(addresses)-1:
                        raise
                    continue
                return self.ssl_context.wrap_socket(sock, server_hostname=self.host)


@contextmanager
def connection(account):
    if len(account) == 3:
        host = account[2]
        client = PublicIMAPS(host, 993, timeout=15, ssl_context=ssl.create_default_context())
    else:
        host = MAIL_PROVIDERS[mailbox_provider(account[0])][0]
        client = imaplib.IMAP4_SSL(host, 993, timeout=15, ssl_context=ssl.create_default_context())
    try:
        try:
            client.login(account[0], account[1])
        except imaplib.IMAP4.error as exc:
            raise MailAuthError from exc
        if host in NETEASE_IMAP.values():
            try:
                client._simple_command('ID', '("name" "kanshan" "version" "1.0" "vendor" "kanshan")')
            except imaplib.IMAP4.abort:
                raise
            except imaplib.IMAP4.error:
                pass
        yield client
    finally:
        try:
            client.logout()
        except (OSError, imaplib.IMAP4.error):
            try:
                client.shutdown()
            except OSError:
                pass


class MailText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = None

    def handle_starttag(self, tag, attrs):
        if tag in ('script','style','head'):
            self.skip = tag
        if not self.skip and tag in ('br','p','div','tr','li'):
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if self.skip == tag:
            self.skip = None

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def plain_text(message):
    part = message.get_body(preferencelist=('plain','html'))
    if part is None:
        return ''
    content = part.get_content()
    if part.get_content_type() == 'text/html':
        parser = MailText()
        parser.feed(content)
        content = ''.join(parser.parts)
    return content.strip()[:5000]


def drafts_folder(client):
    status, folders = client.list()
    if status != 'OK':
        raise ValueError('无法查询草稿箱')
    flagged = []
    named = []
    for line in folders:
        if not isinstance(line, bytes):
            continue
        flags = {flag.lower() for flag in line.partition(b')')[0].lstrip(b'(').split()}
        if b'\\noselect' in flags:
            continue
        # Recognize standard folder names when the server omits the special-use flag.
        match = re.match(rb'^\([^)]*\)\s+(?:NIL|"(?:[^"\\]|\\.)*")\s+("(?:(?:[^"\\]|\\.)*)"|[^\s]+)$', line)
        if not match:
            continue
        name = match.group(1)
        plain_name = name[1:-1] if name.startswith(b'"') and name.endswith(b'"') else name
        if b'\\drafts' in flags:
            flagged.append(name)
        if (plain_name.lower() in (b'drafts', b'[gmail]/drafts')
                or plain_name in (b'&g0l6Pw-', b'&g0l6P3ux-')):
            named.append(name)
    candidates = flagged or named
    if len(candidates) == 1:
        return candidates[0]
    raise ValueError('无法唯一识别草稿箱，请勿写入')


def connect_mailbox(data):
    auto = data.get('auto') is True
    provider = data.get('provider')
    if provider is not None and provider not in ('qq', 'gmail', 'custom'):
        raise ValueError('请选择 QQ 邮箱、Gmail 或其他 / 企业邮箱')
    if auto:
        provider = provider or 'qq'
        _, address_key, code_key = MAIL_PROVIDERS[provider]
        address = os.environ.get(address_key, '')
        code = os.environ.get(code_key, '')
    else:
        address, code = data.get('address'), data.get('code')
    imap_host = os.environ.get('CUSTOM_IMAP_HOST', '') if auto and provider == 'custom' else data.get('imapHost', '')
    hint = {'qq': '请输入 QQ 邮箱和授权码', 'gmail': '请输入 Gmail 地址和 Google 应用专用密码',
            'custom': '请输入企业或其他邮箱地址及授权码 / 邮箱密码'}.get(
        provider, '请输入 QQ 邮箱或 Gmail 地址及对应的邮箱授权凭证')
    if not isinstance(address, str) or not isinstance(code, str):
        raise ValueError(hint)
    address = address.strip()
    if provider != 'custom':
        code = ''.join(code.split())
    if auto and (not address or not code.strip()):
        return {'configured': False}
    if not code.strip() or len(code) > 256:
        raise ValueError(hint)
    if provider == 'custom':
        local, marker, domain = address.rpartition('@')
        if (not marker or not re.fullmatch(r'[a-z0-9][a-z0-9._+-]{0,63}', local, re.I | re.ASCII)
                or not code.isascii() or any(ord(char) < 32 or ord(char) == 127 for char in code)):
            raise ValueError(hint)
        domain = domain_name(domain, hint)
        address = local+'@'+domain
        host = custom_imap_host(domain, imap_host)
        account = (address, code, host)
    else:
        detected = mailbox_provider(address)
        if not detected or (provider and detected != provider) or imap_host:
            raise ValueError(hint)
        account = (address, code)
    with connection(account) as client:
        try:
            drafts_folder(client)
        except ValueError:
            can_draft = False
        else:
            can_draft = True
    result = {'token': mail_sessions.open(account, can_draft=can_draft),
              'canDraft': can_draft, 'address': address}
    if provider == 'custom':
        result['imapHost'] = host
    if auto:
        result['configured'] = True
    return result


def list_messages(session, *, separate=False):
    account = mail_sessions.credentials(session)
    if gmail_oauth.provider_matches(account):
        return gmail_oauth.list_messages(mail_sessions, session, plain_text, separate=separate)
    with connection(account) as client:
        status, _ = client.select('INBOX', readonly=True)
        if status != 'OK':
            raise ValueError('无法读取收件箱')
        status, rows = client.uid('search', None, 'ALL')
        if status != 'OK':
            raise ValueError('无法读取邮件列表')
        uid_validity = client.response('UIDVALIDITY')[1][0]
        if not uid_validity:
            raise ValueError('无法确认收件箱版本')
        found = {}
        threads = {}
        for uid in reversed(rows[0].split()[-20:]):
            status, data = client.uid('fetch', uid, '(RFC822.SIZE BODY.PEEK[]<0.524288>)')
            if status != 'OK':
                continue
            entry = next((x for x in data if isinstance(x, tuple)), None)
            if entry is None:
                continue
            header, raw = entry
            size = re.search(rb'RFC822\.SIZE (\d+)', header)
            if not size or int(size[1]) > len(raw):
                continue
            msg = email.message_from_bytes(raw, policy=policy.default)
            body = plain_text(msg)
            if not body:
                continue
            key = uid_validity.decode()+':'+uid.decode()
            subject = str(msg.get('Subject', ''))
            sender = str(msg.get('From', ''))
            date = str(msg.get('Date', ''))
            try:
                stamp = parsedate_to_datetime(date).timestamp()
            except (TypeError, ValueError, OverflowError):
                stamp = None
            reply_subject = re.sub(r'^(?:(?:re|fw|fwd|回复|转发)\s*[:：]\s*)+', '', subject, flags=re.I)
            addresses = getaddresses([sender])
            thread = (addresses[0][1].lower(), reply_subject.casefold()) if reply_subject and len(addresses) == 1 and addresses[0][1] else None
            previous = threads.get(thread) if thread and stamp is not None else None
            if not separate and previous and abs(previous[0]-stamp) <= 14 * 86400:
                found[previous[1]]['threadSize'] += 1
                continue
            found[key] = {'uid': key, 'subject': subject, 'from': sender, 'date': date, 'body': body,
                          'messageId': str(msg.get('Message-ID', '')),
                          'inReplyTo': str(msg.get('In-Reply-To', ''))[:2048],
                          'references': str(msg.get('References', ''))[-8192:], 'processed': key in session.written,
                          'unconfirmed': key in session.uncertain, 'threadSize': 1}
            if thread and stamp is not None:
                threads[thread] = (stamp, key)
    session.messages = found
    return {'items': list(found.values())}


def reply_message(session, uid, body):
    if not isinstance(uid, str) or uid not in session.messages or not isinstance(body, str) or not body.strip() or len(body) > 10000:
        raise ValueError('请选择已读取的邮件并提供草稿')
    source = session.messages[uid]
    addresses = getaddresses([source['from']])
    if len(addresses) != 1 or not addresses[0][1]:
        raise ValueError('无法确定回复收件人')
    account = mail_sessions.credentials(session)
    msg = EmailMessage()
    msg['From'] = account[0]
    msg['To'] = addresses[0][1]
    msg['Subject'] = 'Re: ' + source['subject'].removeprefix('Re: ')
    if source['messageId']:
        msg['In-Reply-To'] = source['messageId']
        msg['References'] = source['messageId']
    msg['Message-ID'] = make_msgid()
    return msg, source, account


def send_gmail_reply(session, data):
    if set(data) != {'uid', 'body', 'address', 'recipient', 'confirmed'} or data['confirmed'] is not True:
        raise ValueError('MAIL_SEND_CONFIRMATION_REQUIRED')
    uid, body = data['uid'], data['body']
    msg, source, account = reply_message(session, uid, body)
    if not session.can_draft or not gmail_oauth.provider_matches(account):
        raise ValueError('MAIL_GMAIL_REQUIRED')
    if data['address'] != account[0] or data['recipient'] != gmail_oauth.reply_address(source['from']) or not data['recipient']:
        raise ValueError('MAIL_SEND_RECIPIENT_CHANGED')
    if uid in session.sent:
        raise ValueError('MAIL_ALREADY_SENT')
    if uid in session.send_uncertain:
        raise ValueError('MAIL_SEND_UNCONFIRMED')
    if uid in session.written or uid in session.uncertain:
        raise ValueError('MAIL_SEND_CHECK_DRAFT')
    msg.set_content(body)
    return gmail_oauth.send_reply(mail_sessions, session, uid, msg.as_bytes(policy=policy.SMTP), source['thread'])


def save_draft(session, uid, body):
    msg, source, account = reply_message(session, uid, body)
    if uid in session.sent or uid in session.send_uncertain:
        raise ValueError('MAIL_SEND_CHECK_SENT')
    if uid in session.written or uid in session.uncertain:
        raise ValueError('该邮件的草稿已处理或待确认，请先检查邮箱草稿箱')
    quoted = '\n'.join('> '+line for line in source['body'].splitlines())
    msg.set_content(body+'\n\n'+quoted)
    encoded = msg.as_bytes(policy=policy.SMTP)
    if gmail_oauth.provider_matches(account):
        return gmail_oauth.create_draft(mail_sessions, session, uid, encoded, source['thread'])
    with connection(account) as client:
        folder = drafts_folder(client)
        # A missing APPEND response does not prove the write failed.
        session.uncertain.add(uid)
        mail_sessions.persist(session)
        status, _ = client.append(folder, r'(\Draft)', None, encoded)
        session.uncertain.discard(uid)
        if status != 'OK':
            mail_sessions.persist(session)
            raise ValueError('邮箱未接受草稿写入，请检查草稿箱')
        session.written.add(uid)
        mail_sessions.persist(session)
    return {'ok': True}


class Handler(BaseHTTPRequestHandler):
    origin = ORIGIN

    def log_message(self, format, *args):
        pass

    def origin_allowed(self):
        return self.headers.get('Origin') == self.origin

    def direct_local(self):
        if self.client_address[0] not in LOOPBACK or any(name in self.headers for name in PROXY_HEADERS):
            return False
        host = self.headers.get('Host', '')
        return bool(re.fullmatch(r'(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?', host, re.I))

    def send_cors(self):
        self.send_header('Vary', 'Origin')
        if self.origin_allowed():
            self.send_header('Access-Control-Allow-Origin', self.headers['Origin'])

    def send_json(self, result, status=200, *, set_cookie=None):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        if set_cookie:
            self.send_header('Set-Cookie', set_cookie)
        self.send_cors()
        self.end_headers()
        self.wfile.write(json.dumps(result, ensure_ascii=False).encode())

    def do_OPTIONS(self):
        if not self.origin_allowed():
            self.send_error(403)
            return
        self.send_response(204)
        self.send_cors()
        self.send_header('Access-Control-Allow-Methods', 'POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Session, X-WA-Session, X-Gmail-OAuth')
        self.end_headers()

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == gmail_oauth.STATUS:
            gmail_oauth.status(self, mail_sessions)
            return
        if url.path == gmail_oauth.CALLBACK:
            gmail_oauth.callback(self, url, mail_sessions)
            return
        if url.path != WEBHOOK:
            self.send_error(404)
            return
        query = parse_qs(url.query)
        mode = query.get('hub.mode')
        tokens = query.get('hub.verify_token', [])
        challenges = query.get('hub.challenge', [])
        expected = verify_token()
        if (mode != ['subscribe'] or len(tokens) != 1 or len(challenges) != 1 or not expected
                or not hmac.compare_digest(tokens[0].encode(), expected.encode())):
            self.send_error(403)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(challenges[0].encode())

    def webhook_authorized(self, raw_body):
        secret = app_secret()
        if secret:
            signature = self.headers.get('X-Hub-Signature-256', '')
            expected = 'sha256='+hmac.new(secret.encode(), raw_body, 'sha256').hexdigest()
            return hmac.compare_digest(signature.encode(), expected.encode())
        token = verify_token()
        supplied = self.headers.get('X-Whatsapp-Verify-Token', '')
        return self.direct_local() and bool(token) and hmac.compare_digest(supplied.encode(), token.encode())

    def do_POST(self):
        path = urlsplit(self.path).path
        if path == gmail_oauth.LOGIN:
            gmail_oauth.start(self)
            return
        if path != WEBHOOK and not self.origin_allowed():
            self.send_error(403)
            return
        if path not in TOOLS and path not in ('/connect', '/disconnect', '/session', '/list', '/draft', '/send', '/model', '/domain', '/zhihu/search',
                        '/zhihu/answer', WEBHOOK, '/whatsapp/list', '/whatsapp/simulate', WA_START, WA_DISCONNECT):
            self.send_error(404)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length <= 0 or length > 65536:
                raise ValueError()
            raw_body = self.rfile.read(length)
            if path == WEBHOOK and not self.webhook_authorized(raw_body):
                self.send_error(403)
                return
            data = json.loads(raw_body)
            if not isinstance(data, dict):
                raise ValueError()
        except (ValueError, RecursionError):
            self.send_json({'error':'无效的请求'}, 400)
            return

        status = 200
        wa_token = self.headers.get('X-WA-Session')
        gmail_session = self.headers.get('X-Gmail-OAuth') == '1'
        cleared_cookie = None
        if gmail_session and path == '/disconnect':
            cleared_cookie = gmail_oauth.clear_session_cookie()
        try:
            if path == WEBHOOK:
                result = {'ok': True, 'received': receive_whatsapp(data)}
            elif path == '/whatsapp/list':
                result = whatsapp_inbox(wa_token, resume=True)
            elif path == WA_START:
                with whatsapp_bridge.commands:
                    token = whatsapp_bridge.claim(wa_token)
                    result = whatsapp_inbox(token)
                    if token:
                        result['waSessionToken'] = token
                    else:
                        status = 409
                        result.update(bridgeStatus='occupied', error='WA_OCCUPIED')
            elif path == WA_DISCONNECT:
                with whatsapp_bridge.commands:
                    if not (whatsapp_bridge.is_owner(wa_token) or self.direct_local()):
                        status, result = 403, {'error':'WA_NOT_OWNER'}
                    elif whatsapp_bridge.disconnect():
                        result = whatsapp_inbox()
                    else:
                        status, result = 503, {'error':'WA_DISCONNECT_UNCONFIRMED'}
            elif path == '/whatsapp/simulate':
                result = simulate_whatsapp(wa_token)
            elif path == '/model':
                result = run_model(data)
            elif path == '/domain':
                result = {'status':check_domain(data.get('domain'))}
            elif path == '/zhihu/search':
                result = search_evidence(data)
            elif path == '/zhihu/answer':
                result = answer_inquiry(data)
            elif path in TOOLS:
                status, result = run_tool(path, data)
            elif path == '/connect':
                result = ({'configured': False} if data.get('auto') is True and not self.direct_local()
                          else connect_mailbox(data))
            else:
                token = gmail_oauth.session_token(self) if gmail_session else self.headers.get('X-Session')
                with mail_sessions.access(token) as session:
                    account = mail_sessions.credentials(session)
                    if gmail_session != gmail_oauth.provider_matches(account):
                        raise SessionExpired()
                    try:
                        if path == '/disconnect':
                            mail_sessions.revoke(session)
                            result = {'ok':True}
                        elif path == '/session':
                            result = {'ok': True, 'address': account[0], 'canDraft': session.can_draft,
                                      'imapHost': account[2] if len(account) == 3 else ''}
                        elif path == '/list':
                            result = list_messages(session,separate=data.get('separate') is True)
                        elif path == '/send':
                            result = send_gmail_reply(session,data)
                        else:
                            result = save_draft(session,data.get('uid'),data.get('body'))
                    except (MailAuthError, SessionExpired):
                        mail_sessions.revoke(session)
                        raise
        except SearchUnavailable as exc:
            status, result = 429 if str(exc) == 'rateLimited' else 502, {'status':str(exc)}
        except Exception as exc:
            status = 400
            if path == '/model':
                result = {'status':'unavailable'}
            elif path == '/zhihu/search':
                status, result = ((400, {'status':'invalidRule'}) if isinstance(exc, ValueError)
                                  else (500, {'status':'unavailable'}))
            elif path == '/zhihu/answer':
                status, result = ((400, {'status':'invalidRequest'}) if isinstance(exc, ValueError)
                                  else (500, {'status':'unavailable'}))
            elif isinstance(exc, SessionExpired) or (isinstance(exc, MailAuthError) and path != '/connect'):
                status, result = 401, {'error':'MAIL_SESSION_EXPIRED'}
            elif isinstance(exc, MailAuthError):
                result = {'error':'MAIL_AUTH_FAILED'}
            elif isinstance(exc, gmail_oauth.GoogleError) and 400 <= exc.status < 500 and exc.status != 408:
                result = {'error':'MAIL_SEND_FAILED' if path == '/send' else 'MAIL_OPERATION_FAILED'}
            elif isinstance(exc, ValueError):
                result = {'error':str(exc)}
            elif path == '/draft':
                result = {'error':'MAIL_DRAFT_UNCONFIRMED'}
            elif path == '/send':
                result = {'error':'MAIL_SEND_UNCONFIRMED'}
            elif path in TOOLS:
                status, result = 503, {'error':'业务模块暂时不可用，请稍后重试。'}
            elif isinstance(exc, (socket.timeout, TimeoutError, OSError, ssl.SSLError, imaplib.IMAP4.error)):
                result = {'error':'MAIL_SERVER_UNAVAILABLE'}
            else:
                result = {'error':'MAIL_OPERATION_FAILED'}
        try:
            self.send_json(result,status,set_cookie=cleared_cookie)
        except (BrokenPipeError, ConnectionResetError):
            pass


class LocalServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


if __name__ == '__main__':
    threading.Thread(target=mail_sessions.expire_forever, daemon=True).start()
    LocalServer((HOST, PORT), Handler).serve_forever()
