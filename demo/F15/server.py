import email
import imaplib
import json
import os
import re
import socket
import ssl
import threading
from contextlib import contextmanager
from email import policy
from email.message import EmailMessage
from email.utils import getaddresses, make_msgid, parsedate_to_datetime
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from pathlib import Path
import sys


if __package__ in (None, ''):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from F13.probe import check_domain
from F2.model import run_model
from F15.sessions import MailSessions, SessionExpired


class MailAuthError(Exception):
    pass

HOST = '127.0.0.1'
PORT = int(os.environ.get('KANSHAN_BACKEND_PORT', '8768'))
ORIGIN = f"http://127.0.0.1:{int(os.environ.get('KANSHAN_WEB_PORT', '8767'))}"
mail_sessions = MailSessions()


@contextmanager
def connection(account):
    client = imaplib.IMAP4_SSL('imap.qq.com', 993, timeout=15, ssl_context=ssl.create_default_context())
    try:
        try:
            client.login(*account)
        except imaplib.IMAP4.error as exc:
            raise MailAuthError from exc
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
        # QQ 邮箱使用根目录 Drafts；禁止将用户自建的子文件夹当作草稿箱。
        match = re.match(rb'^\([^)]*\)\s+(?:NIL|"(?:[^"\\]|\\.)*")\s+("(?:(?:[^"\\]|\\.)*)"|[^\s]+)$', line)
        if not match:
            continue
        name = match.group(1)
        plain_name = name[1:-1] if name.startswith(b'"') and name.endswith(b'"') else name
        if b'\\drafts' in flags:
            flagged.append(name)
        if plain_name.lower() == b'drafts':
            named.append(name)
    if len(flagged) > 1 or len(named) > 1:
        raise ValueError('无法唯一识别草稿箱，请勿写入')
    if flagged and named and flagged[0] != named[0]:
        raise ValueError('草稿箱标记与名称不一致，请勿写入')
    if flagged:
        return flagged[0]
    if named:
        return named[0]
    raise ValueError('无法唯一识别草稿箱，请勿写入')


def connect_mailbox(data):
    auto = data.get('auto') is True
    if auto:
        address = os.environ.get('QQ_MAIL_ADDRESS', '')
        code = os.environ.get('QQ_MAIL_AUTH_CODE', '')
    else:
        address, code = data.get('address'), data.get('code')
    if not isinstance(address, str) or not isinstance(code, str):
        raise ValueError('请输入 QQ 邮箱和授权码')
    address = address.strip()
    code = ''.join(code.split())
    if auto and (not address or not code):
        return {'configured': False}
    if not re.fullmatch(r'[a-z0-9][a-z0-9._+-]{0,63}@qq\.com', address, re.I) or not 1 <= len(code) <= 256:
        raise ValueError('请输入 QQ 邮箱和授权码')
    account = (address, code)
    with connection(account) as client:
        try:
            drafts_folder(client)
        except ValueError:
            can_draft = False
        else:
            can_draft = True
    result = {'token': mail_sessions.open(account), 'canDraft': can_draft}
    if auto:
        result.update(configured=True, address=address)
    return result


def list_messages(session):
    with connection(mail_sessions.credentials(session)) as client:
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
            if previous and abs(previous[0]-stamp) <= 14 * 86400:
                found[previous[1]]['threadSize'] += 1
                continue
            found[key] = {'uid': key, 'subject': subject, 'from': sender, 'date': date, 'body': body,
                          'messageId': str(msg.get('Message-ID', '')), 'processed': key in session.written,
                          'unconfirmed': key in session.uncertain, 'threadSize': 1}
            if thread and stamp is not None:
                threads[thread] = (stamp, key)
    session.messages = found
    return {'items': list(found.values())}


def save_draft(session, uid, body):
    if not isinstance(uid, str) or uid not in session.messages or not isinstance(body, str) or not body.strip() or len(body) > 10000:
        raise ValueError('请选择已读取的邮件并提供草稿')
    if uid in session.written or uid in session.uncertain:
        raise ValueError('该邮件的草稿已处理或待确认，请先检查邮箱草稿箱')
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
    quoted = '\n'.join('> '+line for line in source['body'].splitlines())
    msg.set_content(body+'\n\n'+quoted)
    encoded = msg.as_bytes(policy=policy.SMTP)
    with connection(account) as client:
        folder = drafts_folder(client)
        # A missing APPEND response does not prove the write failed.
        session.uncertain.add(uid)
        status, _ = client.append(folder, r'(\Draft)', None, encoded)
        session.uncertain.discard(uid)
        if status != 'OK':
            raise ValueError('QQ 未接受草稿写入，请检查草稿箱')
        session.written.add(uid)
    return {'ok': True}


class Handler(BaseHTTPRequestHandler):
    origin = ORIGIN

    def log_message(self, format, *args):
        pass

    def send_json(self, result, status=200):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        if self.headers.get('Origin') == self.origin:
            self.send_header('Access-Control-Allow-Origin', self.origin)
        self.end_headers()
        self.wfile.write(json.dumps(result, ensure_ascii=False).encode())

    def do_OPTIONS(self):
        if self.headers.get('Origin') != self.origin:
            self.send_error(403)
            return
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', self.origin)
        self.send_header('Access-Control-Allow-Methods', 'POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Session')
        self.end_headers()

    def do_POST(self):
        if self.headers.get('Origin') != self.origin:
            self.send_error(403)
            return
        path = urlsplit(self.path).path
        if path not in ('/connect', '/disconnect', '/list', '/draft', '/model', '/domain'):
            self.send_error(404)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length <= 0 or length > 65536:
                raise ValueError()
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError()
        except ValueError:
            self.send_json({'error':'无效的请求'}, 400)
            return

        status = 200
        try:
            if path == '/model':
                result = run_model(data)
            elif path == '/domain':
                result = {'status':check_domain(data.get('domain'))}
            elif path == '/connect':
                result = connect_mailbox(data)
            else:
                with mail_sessions.access(self.headers.get('X-Session')) as session:
                    try:
                        if path == '/disconnect':
                            mail_sessions.revoke(session)
                            result = {'ok':True}
                        elif path == '/list':
                            result = list_messages(session)
                        else:
                            result = save_draft(session,data.get('uid'),data.get('body'))
                    except MailAuthError:
                        mail_sessions.revoke(session)
                        raise
        except Exception as exc:
            status = 400
            if path == '/model':
                result = {'status':'unavailable'}
            elif isinstance(exc, SessionExpired) or (isinstance(exc, MailAuthError) and path != '/connect'):
                status, result = 401, {'error':'MAIL_SESSION_EXPIRED'}
            elif isinstance(exc, MailAuthError):
                result = {'error':'MAIL_AUTH_FAILED'}
            elif isinstance(exc, ValueError):
                result = {'error':str(exc)}
            elif path == '/draft':
                result = {'error':'MAIL_DRAFT_UNCONFIRMED'}
            elif isinstance(exc, (socket.timeout, TimeoutError, OSError, ssl.SSLError, imaplib.IMAP4.error)):
                result = {'error':'MAIL_SERVER_UNAVAILABLE'}
            else:
                result = {'error':'MAIL_OPERATION_FAILED'}
        try:
            self.send_json(result,status)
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
