"""Offline tests of the actual HTTP handlers, using an in-memory IMAP server."""
import email
import http.client
import json
import os
import threading
import unittest
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from email import policy
from email.message import EmailMessage
from unittest.mock import patch
from F15 import server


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
        self.mailboxes = {'tester@qq.com':self.mailbox, 'other@qq.com':self.other}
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

    def request(self, path, data=None, token=None):
        headers = {'Origin':server.ORIGIN,'Content-Type':'application/json'}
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


if __name__ == '__main__':
    unittest.main()
