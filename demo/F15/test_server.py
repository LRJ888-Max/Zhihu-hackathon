"""Offline tests of the actual HTTP handlers, using an in-memory IMAP server."""
import email
import hmac
import http.client
import json
import os
import threading
import unittest
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from email import policy
from email.message import EmailMessage
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch
from urllib.parse import urlencode
from F15 import server
from F15.server import connection as imap_connection


class FakeMailbox:
    def __init__(self, buyer='buyer', quantity=700):
        self.folders = [br'(\HasNoChildren) "/" "Drafts"', br'(\Sent) "/" "Sent Messages"']
        self.saved = []
        self.inbox = {}
        for uid, subject, date, content in [
            (b'1', 'Quote', 'Mon, 30 Nov 2026 09:00:00 +0800', 'Please quote 500 pieces.'),
            (b'2', 'Re: Quote', 'Mon, 30 Nov 2026 10:00:00 +0800', f'<p>First order, {quantity} pieces.</p><script>ignore()</script>'),
        ]:
            message = EmailMessage()
            message['Subject'] = subject
            message['From'] = f'Buyer <{buyer}@example.test>'
            message['Date'] = date
            message['Message-ID'] = f'<{uid.decode()}@example.test>'
            message.set_content(content, subtype='html' if uid == b'2' else 'plain')
            self.inbox[uid] = message.as_bytes()

    def list(self):
        return 'OK', self.folders

    def select(self, folder, readonly):
        assert folder == 'INBOX' and readonly
        return 'OK', [b'2']

    def response(self, key):
        assert key == 'UIDVALIDITY'
        return key, [b'123']

    def uid(self, command, uid, query):
        if command == 'search':
            return 'OK', [b'1 2']
        assert 'BODY.PEEK' in query
        raw = self.inbox[uid]
        return 'OK', [(b'RFC822.SIZE '+str(len(raw)).encode(), raw)]

    def append(self, folder, flags, date, raw):
        self.saved.append((folder, flags, raw))
        return 'OK', [b'']


class QQFlow(unittest.TestCase):
    def setUp(self):
        environment = patch.dict(os.environ, {'QQ_MAIL_ADDRESS':'', 'QQ_MAIL_AUTH_CODE':''})
        environment.start()
        self.addCleanup(environment.stop)
        self.mailbox = FakeMailbox()
        self.other = FakeMailbox('other-buyer', 950)
        self.gmail = FakeMailbox('gmail-buyer', 850)
        self.gmail.folders = [br'(\HasNoChildren) "/" "[Gmail]/Drafts"']
        self.mailboxes = {'tester@qq.com':self.mailbox, 'other@qq.com':self.other, 'test-account@googlemail.com':self.gmail}
        self.revoked = set()
        self.now = 100
        self.sessions = server.MailSessions(ttl=60, clock=lambda: self.now)

        @contextmanager
        def connect(account):
            if account[1] == 'expired' or account[0].lower() in self.revoked:
                raise server.MailAuthError()
            yield self.mailboxes[account[0].lower()]

        patches = patch.multiple(server, connection=connect, mail_sessions=self.sessions)
        patches.start()
        self.addCleanup(patches.stop)
        self.server = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self, path, data=None, token=None, headers=None):
        headers = {'Origin':server.ORIGIN,'Content-Type':'application/json', **(headers or {})}
        if token:
            headers['X-Session'] = token
        client = http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=2)
        try:
            client.request('POST',path,json.dumps({} if data is None else data),headers)
            result = client.getresponse()
            return result.status, json.loads(result.read())
        finally:
            client.close()

    def connect(self, address='tester@qq.com'):
        status, result = self.request('/connect',{'address':address,'code':'mock-code'})
        self.assertEqual(status,200)
        return result

    def test_persistent_session_resumes_and_signout_survives_restart(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        vault = directory / '.mail-sessions.vault'
        clock = lambda: self.now
        first = server.MailSessions(storage_dir=directory, clock=clock, ttl=60)
        with patch.object(server, 'mail_sessions', first):
            token = self.connect()['token']
            self.assertNotIn(token.encode(), vault.read_bytes())
            self.assertNotIn(b'mock-code', vault.read_bytes())
            uid = self.request('/list', token=token)[1]['items'][0]['uid']
            self.assertEqual(self.request('/draft', {'uid':uid,'body':'Reply'}, token)[0],200)
        self.now += 50
        restored = server.MailSessions(storage_dir=directory, clock=clock, ttl=60)
        with patch.object(server, 'mail_sessions', restored):
            self.assertEqual(self.request('/session', token=token),
                             (200, {'ok':True,'address':'tester@qq.com','imapHost':'','canDraft':True}))
            self.assertEqual(restored.by_token[token].messages, {})
            self.now += 20
            listing = self.request('/list', token=token)
            self.assertEqual(listing[0],200)
            self.assertTrue(listing[1]['items'][0]['processed'])
            self.assertEqual(self.request('/disconnect', token=token),(200,{'ok':True}))
            self.assertEqual(self.request('/session', token=token),(401,{'error':'MAIL_SESSION_EXPIRED'}))
        restarted = server.MailSessions(storage_dir=directory, clock=clock, ttl=60)
        with patch.object(server, 'mail_sessions', restarted):
            self.assertEqual(self.request('/session', token=token)[0],401)
            self.assertEqual(restarted.records,{})
            expired = self.connect()['token']
        self.now += 60
        expired_store = server.MailSessions(storage_dir=directory, clock=clock, ttl=60)
        with patch.object(server, 'mail_sessions', expired_store):
            self.assertEqual(self.request('/session', token=expired)[0],401)
            self.assertEqual(json.loads(expired_store.cipher.decrypt(vault.read_bytes())),{})

    def test_public_autoconnect_never_uses_configured_mail(self):
        with patch.dict(os.environ, {'QQ_MAIL_ADDRESS':'tester@qq.com','QQ_MAIL_AUTH_CODE':'mock-code'}):
            for headers in ({'Host':'kanshan.example.com'}, {'X-Forwarded-For':'203.0.113.2'},
                            {'X-Real-IP':'203.0.113.2'}, {'Forwarded':'for=203.0.113.2'}):
                with self.subTest(headers=headers):
                    self.assertEqual(self.request('/connect', {'auto':True}, headers=headers),
                                     (200,{'configured':False}))
        self.assertEqual(self.sessions.by_token,{})

    def test_auto_connect_unconfigured(self):
        for env in ({}, {'QQ_MAIL_ADDRESS':'tester@qq.com'}, {'QQ_MAIL_AUTH_CODE':'mock-code'}):
            with self.subTest(env=env), patch.dict(os.environ, env, clear=True):
                with patch.object(server, 'connection') as connect:
                    self.assertEqual(self.request('/connect', {'auto':True}), (200, {'configured':False}))
                    connect.assert_not_called()

    def test_auto_connect_uses_configured_account_without_returning_code(self):
        with patch.dict(os.environ, {'QQ_MAIL_ADDRESS':' tester@qq.com ', 'QQ_MAIL_AUTH_CODE':'mock- code '}):
            status, result = self.request('/connect', {'auto':True})
        self.assertEqual(status, 200)
        self.assertTrue(result['token'])
        self.assertEqual(result, {
            'configured':True, 'address':'tester@qq.com', 'token':result['token'], 'canDraft':True,
        })
        self.assertNotIn('mock-code', json.dumps(result))
        with self.sessions.access(result['token']) as session:
            self.assertEqual(self.sessions.credentials(session), ('tester@qq.com', 'mock-code'))
        self.assertEqual(self.request('/list', token=result['token'])[0], 200)

    def test_gmail_route_and_application_password(self):
        for address, host in [('test-account@qq.com','imap.qq.com'), ('test-account@gmail.com','imap.gmail.com'),
                              ('test-account@googlemail.com','imap.gmail.com')]:
            with self.subTest(address=address), patch('F15.server.imaplib.IMAP4_SSL') as connect:
                with imap_connection((address, 'mock-code')) as inbox:
                    inbox.login.assert_called_once_with(address, 'mock-code')
                self.assertEqual(connect.call_args.args, (host, 993))
        self.assertEqual(self.request('/connect',{'provider':'qq','address':'test-account@gmail.com','code':'mock-code'})[0],400)
        self.assertEqual(self.request('/connect',{'provider':'gmail','address':'tester@qq.com','code':'mock-code'})[0],400)
        self.assertEqual(self.request('/connect',{'provider':'unknown','auto':True})[0],400)

    def test_gmail_auto_and_parallel_qq_drafts_are_isolated(self):
        with patch.dict(os.environ, {'QQ_MAIL_ADDRESS':'tester@qq.com', 'QQ_MAIL_AUTH_CODE':'mock-code',
                                    'GMAIL_ADDRESS':'test-account@googlemail.com','GMAIL_APP_PASSWORD':'mock- code'}, clear=True):
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(lambda provider: self.request('/connect',{'auto':True,'provider':provider}), ('qq','gmail')))
            for status, result in results:
                self.assertEqual(status,200)
                self.assertEqual(set(result),{'configured','address','token','canDraft'})
                self.assertTrue(result['configured'] and result['canDraft'])
            first, second = [result['token'] for _, result in results]
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(self.request('/connect',{'auto':True,'provider':'gmail'}),(200,{'configured':False}))
        with self.sessions.access(second) as session:
            self.assertEqual(self.sessions.credentials(session), ('test-account@googlemail.com', 'mock-code'))
        a, = self.request('/list',token=first)[1]['items']
        b, = self.request('/list',token=second)[1]['items']
        self.assertEqual(a['uid'], b['uid'])
        self.assertNotEqual(a['body'], b['body'])
        self.assertEqual(self.request('/draft',{'uid':b['uid'],'body':'Reply Gmail'},second),(200,{'ok':True}))
        self.assertEqual(self.gmail.saved[0][0], b'"[Gmail]/Drafts"')
        self.assertEqual(self.mailbox.saved, [])
        self.assertFalse(self.request('/list',token=first)[1]['items'][0]['processed'])
        self.assertEqual(self.request('/disconnect',token=first)[0],200)
        self.assertTrue(self.request('/list',token=second)[1]['items'][0]['processed'])
        self.gmail.folders += [br'(\Drafts) "/" "[Gmail]/Brouillons"']
        self.assertEqual(server.drafts_folder(self.gmail),b'"[Gmail]/Brouillons"')

    def test_netease_autodetection_id_before_reading_and_chinese_drafts(self):
        for domain, folder in (('163.com', b'&g0l6P3ux-'), ('126.com', b'&g0l6Pw-'), ('yeah.net', b'&g0l6P3ux-')):
            with self.subTest(domain=domain):
                mailbox = FakeMailbox()
                mailbox.folders = [b'(\\HasNoChildren) "/" "'+folder+b'"']
                login, check_id = Mock(), Mock()
                mailbox.login, mailbox._simple_command, mailbox.logout = login, check_id, Mock()
                events = Mock()
                events.attach_mock(login, 'login')
                events.attach_mock(check_id, 'id')
                mailbox.list = Mock(wraps=mailbox.list)
                mailbox.select = Mock(wraps=mailbox.select)
                events.attach_mock(mailbox.list, 'list')
                events.attach_mock(mailbox.select, 'select')
                address = 'sales@'+domain
                with (patch.object(server, 'connection', imap_connection),
                      patch.object(server, 'PublicIMAPS', return_value=mailbox) as dial):
                    status, result = self.request('/connect', {'provider':'custom','address':address,'code':'mock-code'})
                    self.assertEqual(status, 200)
                    self.assertTrue(result['canDraft'])
                    self.assertEqual(result['imapHost'], 'imap.'+domain)
                    self.assertEqual(dial.call_args.args, ('imap.'+domain, 993))
                    token = result['token']
                    with self.sessions.access(token) as session:
                        self.assertEqual(self.sessions.credentials(session), (address, 'mock-code', 'imap.'+domain))
                    status, listing = self.request('/list', token=token)
                    self.assertEqual(status, 200)
                    self.assertEqual(self.request('/draft', {'uid':listing['items'][0]['uid'],'body':'Reply'}, token),
                                     (200, {'ok':True}))
                self.assertEqual(mailbox.saved[0][0], b'"'+folder+b'"')
                self.assertEqual([call[0] for call in events.mock_calls],
                                 ['login', 'id', 'list', 'login', 'id', 'select', 'login', 'id', 'list'])
                login.assert_called_with(address, 'mock-code')
                check_id.assert_called_with('ID', '("name" "kanshan" "version" "1.0" "vendor" "kanshan")')

    def test_custom_auto_and_parallel_drafts_with_qq_and_gmail(self):
        # Use the QQ address again to verify that an explicit custom server has its own session.
        address = 'tester@qq.com'
        host = 'imap.export-company.com'
        company = FakeMailbox('enterprise-buyer', 650)
        company.login = Mock()
        company.logout = Mock()
        qq = self.connect()['token']
        gmail = self.connect('test-account@googlemail.com')['token']
        public = [(server.socket.AF_INET, server.socket.SOCK_STREAM, server.socket.IPPROTO_TCP, '', ('1.1.1.1', 993))]
        sockets = SimpleNamespace(socket=MagicMock(), getaddrinfo=Mock(return_value=public),
                                  SOCK_STREAM=server.socket.SOCK_STREAM)
        stream = sockets.socket.return_value.__enter__.return_value
        real_imaps = server.PublicIMAPS
        patched_connection = server.connection

        def connect(account):
            return imap_connection(account) if len(account) == 3 else patched_connection(account)

        def dial(host, port, *, timeout, ssl_context):
            endpoint = SimpleNamespace(host=host, port=port, ssl_context=ssl_context)
            real_imaps._create_socket(endpoint, timeout)
            return company

        with (patch.object(server, 'connection', connect),
              patch.object(server, 'socket', sockets),
              patch.object(server, 'PublicIMAPS', side_effect=dial),
              patch.object(server.ssl, 'create_default_context') as tls):
            with patch.dict(os.environ, {}, clear=True):
                self.assertEqual(self.request('/connect', {'auto':True, 'provider':'custom'}), (200, {'configured':False}))
            with patch.dict(os.environ, {'CUSTOM_MAIL_ADDRESS':address, 'CUSTOM_MAIL_AUTH_CODE':'demo pass',
                                         'CUSTOM_IMAP_HOST':'IMAP.EXPORT-COMPANY.COM:993'}, clear=True):
                status, session = self.request('/connect', {'auto':True, 'provider':'custom'})
            self.assertEqual(status, 200)
            token = session['token']
            self.assertEqual(session, {'configured':True,'address':address,'imapHost':host,'token':token,'canDraft':True})
            self.assertNotIn('demo pass', json.dumps(session))
            status, listing = self.request('/list', token=token)
            self.assertEqual(status, 200)
            item, = listing['items']
            self.assertIn('enterprise-buyer', item['from'])
            self.assertEqual(self.request('/draft', {'uid':item['uid'],'body':'Enterprise reply'}, token), (200, {'ok':True}))
            sockets.getaddrinfo.return_value = [(family, kind, proto, name, ('10.0.0.5', 993))
                                                for family, kind, proto, name, _ in public]
            self.assertEqual(self.request('/list', token=token), (400, {'error':'IMAP 服务器必须仅解析到公网单播 IP'}))
            self.assertEqual(stream.connect.call_count, 3)
            sockets.getaddrinfo.return_value = public
            for other in (qq, gmail):
                status, listing = self.request('/list', token=other)
                self.assertEqual(status, 200)
                self.assertFalse(listing['items'][0]['processed'])
            self.assertEqual(self.request('/disconnect', token=token)[0], 200)
            self.assertEqual(self.request('/list', token=qq)[0], 200)
            status, manual = self.request('/connect', {'provider':'custom','address':'sales@export-company.com',
                                                        'code':'demo pass','imapHost':host})
            self.assertEqual(status, 200)
            self.assertEqual(manual['imapHost'], host)
            company.login.assert_any_call('sales@export-company.com', 'demo pass')
        sockets.getaddrinfo.assert_called_with(host, 993, type=server.socket.SOCK_STREAM)
        self.assertEqual(sockets.getaddrinfo.call_count, 5)
        stream.connect.assert_called_with(('1.1.1.1', 993))
        tls.return_value.wrap_socket.assert_called_with(stream, server_hostname=host)
        company.login.assert_any_call(address, 'demo pass')
        _, _, raw = company.saved[0]
        draft = email.message_from_bytes(raw, policy=policy.default)
        self.assertEqual(str(draft['To']), 'enterprise-buyer@example.test')
        self.assertEqual(str(draft['Subject']), 'Re: Quote')
        self.assertEqual(draft.get_content().splitlines()[:3], ['Enterprise reply', '', '> First order, 650 pieces.'])

    def test_custom_host_validation_blocks_connections(self):
        data = {'provider':'custom','address':'sales@export-company.com','code':'mock-code'}
        sockets = Mock(wraps=server.socket)
        with patch.object(server, 'socket', sockets), patch.object(server, 'connection', imap_connection):
            for host in ('localhost', '127.0.0.1', '::1', '[::1]:993', 'imap.export-company.com:143',
                         'https://imap.export-company.com', 'user@imap.export-company.com'):
                with self.subTest(host=host), self.assertRaisesRegex(ValueError, '端口只能是 993'):
                    server.connect_mailbox({**data, 'imapHost':host})
            sockets.getaddrinfo.assert_not_called()
            for ip in ('192.168.1.10', '10.0.0.5', '169.254.169.254', '127.0.0.1', '::1',
                       '::ffff:10.0.0.5', 'fec0::1', '2002:a00:5::1', '224.0.0.1'):
                ipv6 = ':' in ip
                sockets.getaddrinfo.return_value = [
                    (sockets.AF_INET, sockets.SOCK_STREAM, sockets.IPPROTO_TCP, '', ('1.1.1.1',993)),
                    (sockets.AF_INET6 if ipv6 else sockets.AF_INET, sockets.SOCK_STREAM,
                     sockets.IPPROTO_TCP, '', (ip,993,0,0) if ipv6 else (ip,993))]
                with self.subTest(ip=ip), self.assertRaisesRegex(ValueError, '公网单播'):
                    server.connect_mailbox({**data, 'imapHost':'imap.export-company.com'})
            sockets.socket.assert_not_called()

    def test_custom_connection_hints_and_idna(self):
        data = {'provider':'custom', 'code':'mock-code'}
        for domain in ('outlook.com', 'hotmail.com', 'live.com', 'msn.com'):
            status, result = self.request('/connect', {**data, 'address':'sales@'+domain})
            self.assertEqual(status, 400)
            self.assertIn('微软个人 Outlook/Hotmail 已停用', result['error'])
        status, result = self.request('/connect', {**data, 'address':'sales@export-company.com'})
        self.assertEqual(status, 400)
        self.assertIn('请填写该企业邮箱的 IMAP 服务器地址', result['error'])
        self.assertEqual(server.custom_imap_host('export-company.com', 'IMAP.例子.com:993'), 'imap.xn--fsqu00a.com')

    def test_g21_g22(self):
        access = self.connect()
        self.assertTrue(access['canDraft'])
        token = access['token']
        status, result = self.request('/list',token=token)
        self.assertEqual(status,200)
        item, = result['items']
        self.assertEqual(item['threadSize'],2)
        self.assertFalse(item['processed'])
        self.assertEqual(item['body'],'First order, 700 pieces.')
        payload = {'uid':item['uid'],'body':'Thanks for your inquiry.'}
        self.assertEqual(self.request('/draft',payload,token)[0],200)
        self.assertEqual(self.request('/draft',payload,token)[0],400)
        (folder, flags, raw), = self.mailbox.saved
        self.assertEqual(folder,b'"Drafts"')
        self.assertIn('Draft',flags)
        draft = email.message_from_bytes(raw,policy=policy.default)
        self.assertEqual(draft['To'],'buyer@example.test')
        self.assertEqual(draft['In-Reply-To'],'<2@example.test>')
        self.assertIn('> First order, 700 pieces.',draft.get_content())
        self.assertTrue(self.request('/list',token=token)[1]['items'][0]['processed'])

    def test_expiry_and_missing_drafts(self):
        self.mailbox.folders = []
        old = self.connect()
        self.assertFalse(old['canDraft'])
        current = self.connect()
        self.assertEqual(self.request('/list',token=old['token'])[0],401)
        token = current['token']
        status, result = self.request('/list',token=token)
        self.assertEqual(status,200)
        self.assertEqual(self.request('/draft',{'uid':result['items'][0]['uid'],'body':'Reply'},token)[0],400)
        self.assertEqual(self.mailbox.saved,[])
        self.assertEqual(self.request('/disconnect',token=token)[0],200)
        self.assertEqual(self.request('/list',token=token)[0],401)

    def test_lost_append_response_cannot_repeat(self):
        token = self.connect()['token']
        item = self.request('/list',token=token)[1]['items'][0]
        payload = {'uid':item['uid'],'body':'Reply'}
        with patch.object(self.mailbox,'append',side_effect=TimeoutError) as append:
            self.assertEqual(self.request('/draft',payload,token)[0],400)
            self.assertEqual(self.request('/draft',payload,token)[0],400)
            self.assertEqual(self.request('/disconnect',token=token)[0],200)
            token = self.connect('Tester@qq.com')['token']
            self.assertTrue(self.request('/list',token=token)[1]['items'][0]['unconfirmed'])
            self.assertEqual(self.request('/draft',payload,token)[0],400)
            self.assertEqual(append.call_count,1)
        self.assertTrue(self.request('/list',token=token)[1]['items'][0]['unconfirmed'])

    def test_two_mailboxes_can_reuse_uid_and_remain_isolated(self):
        first = self.connect()['token']
        second = self.connect('other@qq.com')['token']
        self.assertEqual(self.request('/draft',{'uid':'123:2','body':'Reply'},token=second)[0],400)
        a, = self.request('/list',token=first)[1]['items']
        b, = self.request('/list',token=second)[1]['items']
        self.assertEqual(a['uid'],b['uid'])
        self.assertNotEqual(a['from'],b['from'])
        self.assertEqual(a['body'],'First order, 700 pieces.')
        self.assertEqual(b['body'],'First order, 950 pieces.')
        self.assertEqual(self.request('/draft',{'uid':a['uid'],'body':'Reply A'},token=first)[0],200)
        self.assertFalse(self.request('/list',token=second)[1]['items'][0]['processed'])
        self.assertEqual(self.request('/draft',{'uid':b['uid'],'body':'Reply B'},token=second)[0],200)
        self.assertEqual(self.request('/disconnect',token=first)[0],200)
        self.assertEqual(self.request('/list',token=first)[0],401)
        self.assertEqual(self.request('/list',token=second)[0],200)
        a_draft = email.message_from_bytes(self.mailbox.saved[0][2],policy=policy.default)
        b_draft = email.message_from_bytes(self.other.saved[0][2],policy=policy.default)
        self.assertEqual(str(a_draft['From']),'tester@qq.com')
        self.assertEqual(str(b_draft['From']),'other@qq.com')
        self.assertEqual(str(b_draft['To']),'other-buyer@example.test')
        self.assertIn('950 pieces',b_draft.get_content())
        self.assertNotIn('700 pieces',b_draft.get_content())

    def test_stalled_read_does_not_block_another_mailbox(self):
        first = self.connect()['token']
        second = self.connect('other@qq.com')['token']
        entered, release = threading.Event(), threading.Event()
        original_select = self.mailbox.select

        def stalled_select(*args,**kwargs):
            entered.set()
            if not release.wait(2):
                raise TimeoutError()
            return original_select(*args,**kwargs)

        with patch.object(self.mailbox,'select',side_effect=stalled_select):
            with ThreadPoolExecutor(max_workers=2) as pool:
                waiting = pool.submit(self.request,'/list',token=first)
                try:
                    self.assertTrue(entered.wait(1))
                    other = pool.submit(self.request,'/list',token=second)
                    self.assertEqual(other.result(timeout=1)[0],200)
                    self.assertFalse(waiting.done())
                finally:
                    release.set()
                self.assertEqual(waiting.result(timeout=2)[0],200)

    def test_expired_or_revoked_session_drops_credentials_and_cache(self):
        first = self.connect()['token']
        self.assertEqual(self.request('/list',token=first)[0],200)
        with self.sessions.access(first) as live:
            self.assertIsInstance(live.sealed_account,bytes)
            self.assertNotIn(b'mock-code',live.sealed_account)
            self.assertEqual(self.sessions.credentials(live),('tester@qq.com','mock-code'))
        self.now += 60
        self.sessions.expire()
        self.assertIsNone(live.sealed_account)
        self.assertEqual(live.messages,{})
        self.assertEqual(self.request('/list',token=first),(401,{'error':'MAIL_SESSION_EXPIRED'}))
        again = self.connect()['token']
        self.revoked.add('tester@qq.com')
        self.assertEqual(self.request('/list',token=again),(401,{'error':'MAIL_SESSION_EXPIRED'}))
        self.assertNotIn(again,self.sessions.by_token)

    def test_failed_reauthorization_preserves_valid_session(self):
        token = self.connect()['token']
        self.assertEqual(self.request('/connect',{'address':'tester@qq.com','code':'expired'}),(400,{'error':'MAIL_AUTH_FAILED'}))
        self.assertEqual(self.request('/list',token=token)[0],200)

    def test_simultaneous_draft_requests_append_once(self):
        token = self.connect()['token']
        item = self.request('/list',token=token)[1]['items'][0]
        payload = {'uid':item['uid'],'body':'Reply'}
        with ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [pool.submit(self.request,'/draft',payload,token) for _ in range(2)]
            self.assertEqual(sorted(job.result(timeout=2)[0] for job in jobs),[200,400])
        self.assertEqual(len(self.mailbox.saved),1)


    def test_domain_separates_dns_failure_and_timeout(self):
        with patch('F13.probe.getaddrinfo', side_effect=server.socket.gaierror(server.socket.EAI_NONAME, 'name not found')):
            self.assertEqual(self.request('/domain', {'domain':'buyer.example.test'}), (200,{'status':'unreachable'}))
        public = [(2,1,6,'',('93.184.215.14',443))]
        with patch('F13.probe.getaddrinfo', return_value=public):
            with patch('F13.probe.create_connection',side_effect=TimeoutError):
                self.assertEqual(self.request('/domain', {'domain':'buyer.example.test'}), (200,{'status':'unknown'}))
        private = [(2,1,6,'',('127.0.0.1',443))]
        with patch('F13.probe.getaddrinfo', return_value=private):
            with patch('F13.probe.create_connection') as connect:
                self.assertEqual(self.request('/domain', {'domain':'buyer.example.test'}), (200,{'status':'unknown'}))
                connect.assert_not_called()

    def test_local_model_endpoint_without_mail_session(self):
        data = {'operation':'extract','text':'We need 800 pieces with payment before shipment.'}
        with patch('F2.model.os.environ', {'KANSHAN_OLLAMA_MODEL':''}):
            self.assertEqual(self.request('/model',data),(200,{'status':'unavailable'}))
        self.assertEqual(self.request('/model',{**data,'text':'We need 800 pieces. Contact buyer@example.test.'}),
                         (400,{'status':'unavailable'}))
        with patch('F15.server.run_model',return_value={'status':'ok','output':'{}'}) as call:
            self.assertEqual(self.request('/model',data),(200,{'status':'ok','output':'{}'}))
            call.assert_called_once_with(data)

    def test_deepseek_uses_authorized_json_endpoint_after_input_validation(self):
        from io import BytesIO

        data = {'operation':'extract','text':'We need 800 pieces with payment before shipment.'}
        output = '{"数量":"800"}'
        response = json.dumps({'choices':[{'message':{'content':output}}]}).encode()
        with patch('F2.model.os.environ', {'KANSHAN_MODEL_PROVIDER':'deepseek', 'DEEPSEEK_API_KEY':'synthetic'}):
            with patch('F2.model.deepseek_opener.open', return_value=BytesIO(response)) as call:
                self.assertEqual(self.request('/model',data), (200,{'status':'ok','output':output,'provider':'deepseek'}))
                self.assertEqual(self.request('/model',{**data,'text':'Please use buyer@example.test for 800 pieces.'}),
                                 (400,{'status':'unavailable'}))
                call.assert_called_once()
        request = call.call_args.args[0]
        self.assertEqual(request.full_url, 'https://api.deepseek.com/chat/completions')
        self.assertEqual(request.get_header('Authorization'), 'Bearer synthetic')
        payload = json.loads(request.data)
        self.assertEqual(payload['model'], 'deepseek-flash')
        self.assertEqual(payload['response_format'], {'type':'json_object'})
        self.assertIn(data['text'], payload['messages'][1]['content'])


def webhook_payload(*messages):
    return {'object':'whatsapp_business_account','entry':[{'changes':[{'field':'messages','value':{
        'contacts':[{'wa_id':'27825550198','profile':{'name':'Demo Buyer'}}],
        'messages':list(messages),
    }}]}]}


def whatsapp_message(uid, timestamp='1764655200'):
    return {'id':uid,'from':'27825550198','timestamp':timestamp,
            'type':'text','text':{'body':'Please quote 500 solar work lights.'}}


class WhatsAppFlow(unittest.TestCase):
    def setUp(self):
        self.auth_dir = Path(self.enterContext(TemporaryDirectory()))
        self.bridge = server.WhatsAppBridge(self.auth_dir)
        self.enterContext(patch.object(server, 'whatsapp_bridge', self.bridge))
        self.launch = self.enterContext(patch.object(server.subprocess, 'Popen',
                                                   side_effect=AssertionError('Real bridge launched in a unit test')))
        environment = patch.dict(os.environ, {'WHATSAPP_VERIFY_TOKEN':'test-verify-token','WHATSAPP_APP_SECRET':'test-app-secret'})
        environment.start()
        self.addCleanup(environment.stop)
        messages = patch.object(server, 'whatsapp_messages', server.deque(maxlen=50))
        messages.start()
        self.addCleanup(messages.stop)
        self.server = server.ThreadingHTTPServer(('127.0.0.1',0), server.Handler)
        threading.Thread(target=self.server.serve_forever,daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def http(self, path, method='GET', body=None, headers=None):
        with_connection = http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=2)
        try:
            with_connection.request(method,path,body,headers or {})
            response = with_connection.getresponse()
            return response.status,response.getheader('Content-Type'),response.read()
        finally:
            with_connection.close()

    def test_subscription_handshake(self):
        query = {'hub.mode':'subscribe','hub.verify_token':'test-verify-token','hub.challenge':'+test & challenge'}
        path = '/whatsapp/webhook?'
        self.assertEqual(self.http(path+urlencode(query)),(200,'text/plain; charset=utf-8',b'+test & challenge'))
        for changes in ({'hub.verify_token':'wrong'}, {'hub.mode':'invalid'}, {'hub.challenge':''}):
            self.assertEqual(self.http(path+urlencode({**query, **changes}))[0],403)

    def test_signed_receive_replay_and_origin_protected_list(self):
        path = '/whatsapp/webhook'
        message = whatsapp_message('wamid.fixture')
        message['text']['body'] += '\x00'+'x'*5000
        body = json.dumps(webhook_payload(message, {'id':'image','type':'image'})).encode()
        signature = 'sha256='+hmac.new(b'test-app-secret',body,'sha256').hexdigest()
        for headers in ({}, {'X-Hub-Signature-256':'sha256='+'0'*64}):
            self.assertEqual(self.http(path,'POST',body,headers)[0],403)
        headers = {'X-Hub-Signature-256':signature}
        for received in (1,0):
            status, _, raw = self.http(path,'POST',body,headers)
            self.assertEqual((status,json.loads(raw)),(200,{'ok':True,'received':received}))
        self.assertEqual(self.http('/whatsapp/list','POST','{}')[0],403)
        status, _, raw = self.http('/whatsapp/list','POST','{}',{'Origin':server.ORIGIN})
        self.assertEqual(status,200)
        result = json.loads(raw)
        self.assertEqual(set(result),{'items','webhookPath','verifyConfigured','secretConfigured',
                                      'bridgeStatus','qrDataUrl','account','bridgeError'})
        self.assertEqual(result['bridgeStatus'],'disconnected')
        self.assertEqual(result['webhookPath'],'/mail-api/whatsapp/webhook')
        self.assertTrue(result['verifyConfigured'] and result['secretConfigured'])
        self.assertEqual(result['items'], [])
        item, = server.whatsapp_messages
        self.assertEqual((item['name'],item['phone'],item['whatsapp']),('Demo Buyer','+27825550198','27825550198'))
        self.assertEqual(len(item['body']),5000)
        self.assertNotIn('\x00',item['body'])

    def test_unsigned_loopback_policy_and_simulate(self):
        body = json.dumps(webhook_payload(whatsapp_message('wamid.local')))
        path = '/whatsapp/webhook'
        with patch.dict(os.environ, {'WHATSAPP_APP_SECRET':''}):
            self.assertEqual(self.http(path,'POST',body)[0],403)
            headers = {'X-Whatsapp-Verify-Token':'test-verify-token'}
            self.assertEqual(self.http(path,'POST',body,headers)[0],200)
            with patch.object(server, 'LOOPBACK', ('::1',)):
                self.assertEqual(self.http(path,'POST',body,headers)[0],403)
                self.assertEqual(self.http('/whatsapp/simulate','POST','{}',{'Origin':server.ORIGIN})[0],200)
        self.assertEqual(self.http('/whatsapp/simulate','POST','{}')[0],403)
        status, _, raw = self.http('/whatsapp/simulate','POST','{}',{'Origin':server.ORIGIN})
        self.assertEqual(status,200)
        result = json.loads(raw)
        self.assertEqual(result['items'][0]['uid'],result['simulatedUid'])
        self.assertEqual(result['items'][0]['source'],'demo')
        self.assertIn('CIF Durban',result['items'][0]['body'])
        self.assertEqual(self.request_whatsapp('list')['items'], [])

    def test_queue_retains_latest_fifty_in_timestamp_order(self):
        messages = [whatsapp_message(f'wamid.{i}',str(i)) for i in reversed(range(55))]
        payload = webhook_payload(*messages, messages[0])
        self.assertEqual(server.receive_whatsapp(payload),55)
        self.assertEqual([item['uid'] for item in server.whatsapp_messages],
                         [f'wamid.{i}' for i in reversed(range(5,55))])

    def request_whatsapp(self, path, expected=200, token=None):
        headers = {'Origin':server.ORIGIN, 'Host':'kanshan.example.com'}
        if token:
            headers['X-WA-Session'] = token
        status, _, raw = self.http('/whatsapp/'+path, 'POST', '{}', headers)
        self.assertEqual(status, expected)
        return json.loads(raw)

    def test_qr_lifecycle_merges_history_and_live_with_existing_sources(self):
        qr = 'data:image/png;base64,cXItZml4dHVyZQ=='
        credentials = self.auth_dir/'creds.json'

        def command(action):
            if action == 'connect':
                self.bridge._event({'type':'status', 'status':'qr', 'qrDataUrl':qr})
            else:
                credentials.unlink()
                self.bridge._event({'type':'status', 'status':'disconnected', 'command':'disconnect'})
            return True

        def emit(event):
            with self.bridge.changed:
                self.bridge._event(event)

        with patch.object(self.bridge, '_send', side_effect=command) as send:
            self.assertEqual(self.http('/whatsapp/qr/start','POST','{}')[0],403)
            started = self.request_whatsapp('qr/start')
            token = started['waSessionToken']
            self.assertNotIn(token, (self.auth_dir/'owner.json').read_text(encoding='utf-8'))
            self.assertEqual((started['bridgeStatus'], started['qrDataUrl']), ('qr', qr))
            self.assertIsNone(self.request_whatsapp('list')['qrDataUrl'])
            self.request_whatsapp('qr/start',409)
            credentials.touch()
            whatsapp = {'id':'qr.history', 'fromName':'Buyer A', 'phone':'+27825550198',
                        'body':'Please send the quotation.', 'date':'2025-12-02T06:00:00.150Z'}
            live = {**whatsapp, 'id':'qr.live', 'phone':'', 'date':'2025-12-02T06:00:30.001Z'}
            emitted_account = {'name':'QA', 'phone':'+27825550198'}
            emit({'type':'status', 'status':'connected', 'account':emitted_account})
            server.receive_whatsapp(webhook_payload(whatsapp_message('wamid.fixture')))
            emit({'type':'messages', 'history':True, 'items':[whatsapp]})
            emit({'type':'messages', 'items':[live, whatsapp, live]})
            listing = self.request_whatsapp('list',token=token)
            self.assertEqual((listing['bridgeStatus'], listing['qrDataUrl'], listing['account']),
                             ('connected', None, emitted_account))
            items = listing['items']
            self.assertEqual([item['id'] for item in items], ['qr.live','qr.history'])
            self.assertEqual([item['source'] for item in items], ['qr','qr'])
            self.assertEqual((items[0]['phone'],items[0]['whatsapp']), ('',''))
            self.assertEqual((items[1]['fromName'],items[1]['whatsapp']), ('Buyer A','27825550198'))
            for other in (None,'wrong-token'):
                self.request_whatsapp('qr/start',409,token=other)
                self.request_whatsapp('qr/disconnect',403,token=other)
                public = self.request_whatsapp('list',token=other)
                self.assertEqual(public['items'], [])
                self.assertEqual((public['bridgeStatus'], public['qrDataUrl'], public['account']),
                                 ('occupied',None,None))
            simulated = self.request_whatsapp('simulate',token='wrong-token')
            self.assertEqual({item['source'] for item in simulated['items']},{'demo'})
            self.assertEqual([item['source'] for item in self.request_whatsapp('list',token=token)['items']], ['qr','qr'])
            stopped = self.request_whatsapp('qr/disconnect',token=token)
            self.assertEqual((stopped['bridgeStatus'], stopped['qrDataUrl'], stopped['account']),
                             ('disconnected', None, None))
            self.assertFalse(credentials.exists())
            self.assertFalse((self.auth_dir/'owner.json').exists())
            self.assertFalse(any(item['source']=='qr' for item in server.whatsapp_messages))
            emit({'type':'messages', 'items':[live]})
            self.assertFalse(any(item['source']=='qr' for item in server.whatsapp_messages))
            second = self.request_whatsapp('qr/start')
            self.assertNotEqual(second['waSessionToken'],token)
            self.assertEqual(second['qrDataUrl'],qr)
            self.assertIsNone(self.request_whatsapp('list',token=token)['qrDataUrl'])
            self.assertEqual([entry.args for entry in send.call_args_list], [('connect',),('disconnect',),('connect',)])
        self.launch.assert_not_called()

    def test_list_resumes_only_with_saved_credentials(self):
        with patch.object(self.bridge,'_send',return_value=True):
            token = self.request_whatsapp('qr/start')['waSessionToken']
        (self.auth_dir/'creds.json').touch()
        restarted = server.WhatsAppBridge(self.auth_dir)
        with (patch.object(server,'whatsapp_bridge',restarted),
              patch.object(restarted,'_send',return_value=True) as send):
            self.assertEqual(self.request_whatsapp('list')['bridgeStatus'],'occupied')
            send.assert_not_called()
            self.assertEqual(self.request_whatsapp('list',token=token)['bridgeStatus'],'connecting')
            self.request_whatsapp('list',token=token)
            send.assert_called_once_with('connect')

    def test_waiting_qr_can_be_replaced_after_timeout(self):
        with (patch.object(self.bridge,'_send',return_value=True),
              patch.object(server,'monotonic',return_value=100) as clock):
            first = self.request_whatsapp('qr/start')['waSessionToken']
            clock.return_value = 189
            self.request_whatsapp('qr/start',409)
            clock.return_value = 191
            second = self.request_whatsapp('qr/start')['waSessionToken']
            self.assertFalse(self.bridge.is_owner(first))
            self.assertTrue(self.bridge.is_owner(second))

    def test_qr_reservation_can_be_recovered_without_start_response(self):
        browser_token = 'A'*43
        other_browser = 'B'*43
        qr = 'data:image/png;base64,cXItZml4dHVyZQ=='
        def command(action):
            self.assertEqual(action,'connect')
            self.bridge._event({'type':'status','status':'qr','qrDataUrl':qr})
            return True
        with patch.object(self.bridge,'_send',side_effect=command) as send:
            self.request_whatsapp('qr/start',token=browser_token)
            other = self.request_whatsapp('qr/start',409,token=other_browser)
            self.assertIsNone(other['qrDataUrl'])
            self.assertEqual(self.request_whatsapp('list',token=browser_token)['qrDataUrl'],qr)
            send.assert_called_once_with('connect')

    def test_history_cap_across_chunks_keeps_the_latest_twenty_five(self):
        with patch.object(self.bridge,'_send',return_value=True):
            token = self.request_whatsapp('qr/start')['waSessionToken']
        for times in (range(16), range(16,32)):
            server.receive_bridge_messages({'type':'messages', 'history':True, 'items':[
                {'id':str(i), 'body':'historical inquiry', 'date':f'2025-12-02T06:00:{i:02}Z'} for i in times
            ]})
        self.assertEqual([item['id'] for item in self.request_whatsapp('list',token=token)['items']],
                         [str(i) for i in reversed(range(7,32))])


if __name__ == '__main__':
    unittest.main()
