"""HTTP checks for the one-process local workbench entry point."""

import hmac
import hashlib
import base64
import email
import http.client
import json
import os
import threading
import unittest
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit
from email import policy
from email.message import EmailMessage

from F15 import server as mail
from F15 import gmail_oauth
from F15.test_server import webhook_payload, whatsapp_message

from F10 import serve
from F10.serve import APP_NAME, DIST, WorkbenchHandler, LocalServer, manifest_for, running_workbench
from F2 import model
from F2.model import FIELDS, request_payload
from zhihu import oauth


class DotenvConfiguration(unittest.TestCase):
    def test_environment_supplies_public_bind_address(self):
        with (patch.dict(os.environ, {'KANSHAN_HOST':'0.0.0.0','KANSHAN_PORT':'8791',
                                     'DEEPSEEK_API_KEY':'sk-test-placeholder'}, clear=True),
              patch('sys.argv', ['serve']),
              patch.object(serve, 'load_dotenv'),
              patch.object(serve, 'running_workbench', return_value=False),
              patch.object(serve, 'manifest_for'),
              patch.object(serve, 'LocalServer') as bind,
              patch.object(serve, 'threading'),
              patch('builtins.print') as output):
            serve.main()
            self.assertEqual(bind.call_args.args[0], ('0.0.0.0',8791))
            self.assertEqual(model.model_provider(), 'deepseek')
            output.assert_called_once_with('新版工作台 http://127.0.0.1:8791/', flush=True)

    def test_existing_workbench_displays_new_entry_without_binding(self):
        with (patch.dict(os.environ, {}, clear=True),
              patch('sys.argv', ['serve','--port','8796','--build']),
              patch.object(serve, 'load_dotenv'),
              patch.object(serve, 'running_workbench', return_value=True) as running,
              patch.object(serve, 'LocalServer') as bind,
              patch('builtins.print') as output):
            serve.main()
            running.assert_called_once_with('http://127.0.0.1:8796')
            bind.assert_not_called()
            output.assert_called_once_with('新版工作台已运行 http://127.0.0.1:8796/', flush=True)

    def test_parses_dotenv_and_preserves_nonempty_environment(self):
        with TemporaryDirectory() as directory, patch.dict(os.environ, {
            'DEEPSEEK_API_KEY': 'sk-test-environment',
            'KANSHAN_MODEL_PROVIDER': '',
        }, clear=True):
            path = Path(directory) / '.env'
            path.write_text(
                '\n  # COMMENT=ignored\nexport DEEPSEEK_API_KEY="sk-test-placeholder"\n'
                "KANSHAN_MODEL_PROVIDER = 'deepseek'\nDOUBLE=\"a=b\"\nPLAIN=value\n",
                encoding='utf-8-sig',
            )
            model.load_dotenv(path)
            self.assertEqual(dict(os.environ), {
                'DEEPSEEK_API_KEY': 'sk-test-environment',
                'KANSHAN_MODEL_PROVIDER': 'deepseek',
                'DOUBLE': 'a=b',
                'PLAIN': 'value',
            })

    def test_startup_loads_deepseek_without_prompt_and_honors_flags(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / '.env').write_text(
                'KANSHAN_MODEL_PROVIDER=deepseek\nDEEPSEEK_API_KEY=sk-test-placeholder\n',
                encoding='utf-8',
            )
            for flags, provider, ollama_model in (
                ([], 'deepseek', 'qwen2.5:0.5b'),
                (['--deepseek'], 'deepseek', 'qwen2.5:0.5b'),
                (['--model', 'test-model'], 'ollama', 'test-model'),
                (['--no-model'], None, ''),
            ):
                with (self.subTest(flags=flags),
                      patch.dict(os.environ, clear=True),
                      patch.object(model, '__file__', str(root / 'F2' / 'model.py')),
                      patch('sys.argv', ['serve', *flags]),
                      patch('sys.stdin.isatty', return_value=True),
                      patch.object(serve, 'getpass', side_effect=AssertionError('Unexpected key prompt')),
                      patch.object(serve, 'running_workbench', return_value=False),
                      patch.object(serve, 'manifest_for'),
                      patch.object(serve, 'LocalServer'),
                      patch.object(serve, 'threading'),
                      patch('builtins.print')):
                    serve.main()
                    self.assertEqual(model.model_provider(), provider)
                    self.assertEqual(os.environ['DEEPSEEK_API_KEY'], 'sk-test-placeholder')
                    self.assertEqual(os.environ['KANSHAN_OLLAMA_MODEL'], ollama_model)
                    if provider == 'deepseek':
                        self.assertEqual(model.model_status(), 'configured')


class ModelRequest(unittest.TestCase):
    def test_quote_schema_applies_to_four_extracted_fields(self):
        _, _, output, _ = request_payload({'operation':'extract','text':'Please quote 700 pieces with payment in advance.'})
        self.assertEqual(set(output['required']), set(FIELDS))
        for field, field_schema in output['properties'].items():
            if field in ('目的国', '数量', '贸易术语', '付款方式'):
                self.assertEqual(set(field_schema['required']), {'status', 'value', 'quotes', 'options'})
                self.assertEqual(field_schema['properties']['status']['enum'], ['extracted', 'missing', 'ambiguous'])
            else:
                self.assertEqual(field_schema, {'type': ['string', 'null']})


class LocalWorkbench(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'KANSHAN_TRUST_PROXY':'','KANSHAN_ALLOWED_ORIGINS':''}))
        self.enterContext(patch.object(mail, 'mail_sessions', mail.MailSessions()))
        auth_dir = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.object(mail, 'whatsapp_bridge', mail.WhatsAppBridge(auth_dir)))
        self.assertTrue((DIST/'rule-manifest.json').exists(), 'Build F11 before running this test')
        self.server = LocalServer(('127.0.0.1',0),partial(WorkbenchHandler,directory=str(DIST)))
        self.server.manifest = manifest_for(DIST)
        thread = threading.Thread(target=self.server.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.origin = f'http://127.0.0.1:{self.server.server_port}'

    def http(self, path, method='GET', body=None, origin=None, headers=None, capture_headers=False):
        client = http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=2)
        try:
            request_headers = dict(headers or {})
            if origin:
                request_headers['Origin'] = origin
            client.request(method,path,body,request_headers)
            response = client.getresponse()
            if capture_headers:
                return response.status, response.read(), response.headers
            return response.status,response.read()
        finally:
            client.close()

    def test_health_and_built_files_share_one_port(self):
        with (patch('F10.serve.model_provider',return_value='deepseek'),
              patch('F10.serve.model_status',return_value='configured')):
            self.assertTrue(running_workbench(self.origin))
            status, raw = self.http('/health')
            self.assertEqual(status,200)
            self.assertEqual(json.loads(raw),{'app':APP_NAME,'status':'ready',
                                              **self.server.manifest,'modelProvider':'deepseek','modelStatus':'configured'})
        self.assertEqual(self.http('/')[0],200)
        bundle = next((DIST/'assets').glob('*.js'))
        self.assertEqual(self.http('/assets/'+bundle.name)[0],200)
        self.assertEqual(self.http('/assets/')[0],404)
        self.assertEqual(self.http('/rule-manifest.json')[0],404)
        self.assertEqual(self.http('/F3/payment.json')[0],404)

    def test_zhihu_oauth_hides_unconfigured_login_and_checks_origin(self):
        with patch.dict(os.environ, {'ZHIHU_OAUTH_APP_ID':'','ZHIHU_OAUTH_APP_KEY':''}):
            status, body = self.http(oauth.STATUS)
            self.assertEqual((status,json.loads(body)),(200,{'configured':False,'user':None}))
            self.assertEqual(self.http(oauth.LOGIN,'POST',origin=self.origin)[0],403)
        config={'ZHIHU_OAUTH_APP_ID':'188','ZHIHU_OAUTH_APP_KEY':'fixture-app-key',
                'ZHIHU_OAUTH_REDIRECT_URI':'https://app.example.test'+oauth.CALLBACK}
        with patch.dict(os.environ,config):
            origin='https://app.example.test'
            self.assertEqual(self.http(oauth.LOGIN,'POST',origin='https://other.example.test')[0],403)
            status, _, headers=self.http(oauth.LOGIN,'POST',origin=origin,
                                         headers={'Host':'app.example.test'},capture_headers=True)
            self.assertEqual(status,303)
            self.assertIn('__Host-kanshan_zhihu_flow=',headers['Set-Cookie'])
            self.assertIn('Secure',headers['Set-Cookie'])
            self.assertIn('HttpOnly',headers['Set-Cookie'])

    def test_zhihu_oauth_requires_browser_state_and_keeps_provider_token_off_the_browser(self):
        config={'ZHIHU_OAUTH_APP_ID':'188','ZHIHU_OAUTH_APP_KEY':'fixture-app-key',
                'ZHIHU_OAUTH_REDIRECT_URI':self.origin+oauth.CALLBACK}
        with (patch.dict(os.environ,config),
              patch('zhihu.oauth.provider_json', side_effect=[
                  {'access_token':'provider-token','expires_in':3600},
                  {'uid':969570047710216200,'fullname':'知乎测试','email':'private@example.test'}]) as provider):
            status, _, start = self.http(oauth.LOGIN,'POST',origin=self.origin,capture_headers=True)
            self.assertEqual(status,303)
            query=parse_qs(urlsplit(start['Location']).query)
            self.assertEqual(query['redirect_uri'],[config['ZHIHU_OAUTH_REDIRECT_URI']])
            self.assertNotIn('fixture-app-key',start['Location'])
            flow=start['Set-Cookie'].split(';',1)[0]
            path=oauth.CALLBACK+'?'+urlencode({'authorization_code':'fixture-code','state':query['state'][0]})
            status, _, invalid=self.http(path,capture_headers=True)
            self.assertEqual((status,invalid['Location']),(303,'/?zhihu=state#inquiries'))
            provider.assert_not_called()
            status, _, callback = self.http(path,headers={'Cookie':flow},capture_headers=True)
            self.assertEqual((status,callback['Location']),(303,'/#inquiries'))
            session=next(line.split(';',1)[0] for line in callback.get_all('Set-Cookie') if 'kanshan_zhihu_session=' in line)
            self.assertNotIn('provider-token',session)
            sent=provider.call_args_list
            self.assertEqual(sent[0].args,('/access_token',))
            self.assertEqual(sent[0].kwargs['form']['code'],'fixture-code')
            self.assertEqual(sent[1].args,('/user',))
            self.assertEqual(sent[1].kwargs['token'],'provider-token')
            status, body=self.http(oauth.STATUS,headers={'Cookie':session})
            self.assertEqual((status,json.loads(body)),(200,{'configured':True,
                'user':{'id':'969570047710216200','name':'知乎测试'},'origin':self.origin}))
            _, _, duplicate=self.http(path,headers={'Cookie':flow},capture_headers=True)
            self.assertEqual(duplicate['Location'],'/?zhihu=state#inquiries')
            self.assertEqual(provider.call_count,2)
            self.assertEqual(self.http(oauth.LOGOUT,'POST',origin=self.origin,headers={'Cookie':session})[0],303)
            _, body=self.http(oauth.STATUS,headers={'Cookie':session})
            self.assertIsNone(json.loads(body)['user'])

    def test_gmail_oauth_connects_reads_and_creates_one_draft(self):
        prefix = '/mail-api' + gmail_oauth.PREFIX
        callback = self.origin + prefix + '/callback'
        config = {'GMAIL_OAUTH_CLIENT_ID':'google-fixture.apps.googleusercontent.com',
                  'GMAIL_OAUTH_CLIENT_SECRET':'google-fixture-secret','GMAIL_OAUTH_REDIRECT_URI':callback}
        message = EmailMessage()
        message['From'] = 'buyer@example.test'
        message['Subject'] = 'Request for quotation'
        message['Date'] = 'Fri, 04 Dec 2026 10:00:00 +0800'
        message['Message-ID'] = '<rfq@example.test>'
        message.set_content('Please quote 500 solar work lights.')
        scope = ' '.join(sorted(gmail_oauth.SCOPES))
        grants = []
        drafts = []
        sends = []
        def google(host,path,**params):
            if host == 'oauth2.googleapis.com':
                self.assertEqual(path,'/token')
                grants.append(params['form'])
                if len(grants)==1:
                    return {'access_token':'google-first-access','refresh_token':'google-refresh','expires_in':1,'scope':scope}
                return {'access_token':'google-renewed-access','expires_in':3600,'scope':scope}
            if path.endswith('/profile'):
                return {'emailAddress':'tester@gmail.com'}
            self.assertEqual(params['token'],'google-renewed-access')
            if '/messages?' in path:
                return {'messages':[{'id':uid} for uid in ('a123','c234','d345')]}
            for uid,thread in (('a123','b456'),('c234','b567'),('d345','b678')):
                if f'/messages/{uid}?' in path:
                    return {'raw':gmail_oauth.base64url(message.as_bytes()),'internalDate':'1780000000000','threadId':thread}
            if path.endswith('/drafts'):
                drafts.append(params['payload'])
                return {'id':'draft789'}
            if path.endswith('/messages/send'):
                sent = params['payload']
                sends.append(sent)
                if sent['threadId']=='b678':
                    raise OSError('fixture Gmail timeout')
                return {'id':'sent789'}
            self.fail(f'Unexpected Google path: {path}')
        with (patch.dict(os.environ,config),patch('F15.gmail_oauth.request_json', side_effect=google)):
            _, body = self.http(prefix+'/status')
            self.assertEqual(json.loads(body),{'configured':True,'account':None})
            self.assertEqual(self.http(prefix+'/login','POST',origin='https://other.example.test')[0],403)
            status, _, response = self.http(prefix+'/login','POST',origin=self.origin,capture_headers=True)
            self.assertEqual(status,303)
            auth = urlsplit(response['Location'])
            self.assertEqual(auth.netloc,'accounts.google.com')
            query = parse_qs(auth.query)
            self.assertNotIn('client_secret',query)
            self.assertEqual(query['redirect_uri'],[callback])
            self.assertEqual(set(query['scope'][0].split()),gmail_oauth.SCOPES)
            flow = response['Set-Cookie'].split(';',1)[0]
            path = prefix+'/callback?'+urlencode({'state':query['state'][0],'code':'google-fixture-code'})
            _, _, callback_response = self.http(path,headers={'Cookie':flow},capture_headers=True)
            self.assertEqual(callback_response['Location'],'/?gmail=connected#inquiries')
            challenge = gmail_oauth.base64url(hashlib.sha256(grants[0]['code_verifier'].encode()).digest())
            self.assertEqual(query['code_challenge'],[challenge])
            session = next(value for value in callback_response.get_all('Set-Cookie') if 'kanshan_gmail_session=' in value)
            self.assertIn('HttpOnly',session)
            self.assertNotIn('google-first-access',session)
            self.assertNotIn('google-refresh',session)
            cookie = session.split(';',1)[0]
            headers = {'Cookie':cookie,'X-Gmail-OAuth':'1'}
            _, body = self.http(prefix+'/status',headers=headers)
            self.assertEqual(json.loads(body)['account']['address'],'tester@gmail.com')
            self.assertEqual(self.http('/mail-api/list','POST','{}',self.origin,{'Cookie':cookie})[0],401)
            status, body = self.http('/mail-api/list','POST','{}',self.origin,headers)
            self.assertEqual(status,200)
            self.assertEqual(json.loads(body)['items'][0]['body'],'Please quote 500 solar work lights.')
            self.assertEqual([grant['grant_type'] for grant in grants],['authorization_code','refresh_token'])
            draft = json.dumps({'uid':'a123','body':'Please confirm the delivery date.'})
            self.assertEqual(self.http('/mail-api/draft','POST',draft,self.origin,headers)[0],200)
            self.assertEqual(self.http('/mail-api/draft','POST',draft,self.origin,headers)[0],400)
            self.assertEqual(len(drafts),1)
            self.assertEqual(drafts[0]['message']['threadId'],'b456')
            reply = {'uid':'c234','body':'Please confirm the delivery date.','address':'tester@gmail.com',
                     'recipient':'buyer@example.test','confirmed':True}
            def send(**changes):
                return self.http('/mail-api/send','POST',json.dumps({**reply,**changes}),self.origin,headers)
            for changes in ({'confirmed':False}, {'recipient':'other@example.test'}, {'address':'other@gmail.com'}, {'uid':'a123'}):
                self.assertEqual(send(**changes)[0],400)
            self.assertEqual(sends,[])
            self.assertEqual(self.http('/mail-api/send','POST',json.dumps(reply),'https://other.example.test',headers)[0],403)
            self.assertEqual(send()[0],200)
            self.assertEqual(send()[0],400)
            self.assertEqual(len(sends),1)
            self.assertEqual(sends[0]['threadId'],'b567')
            raw = sends[0]['raw']
            delivered = email.message_from_bytes(base64.urlsafe_b64decode(raw+'='*(-len(raw)%4)),policy=policy.default)
            self.assertEqual(delivered['From'],'tester@gmail.com')
            self.assertEqual(delivered['To'],'buyer@example.test')
            self.assertEqual(delivered['In-Reply-To'],'<rfq@example.test>')
            self.assertEqual(delivered['Subject'],'Re: Request for quotation')
            self.assertEqual(delivered.get_content().strip(),reply['body'])
            for _ in range(2):
                status,body = send(uid='d345')
                self.assertGreaterEqual(status,400)
                self.assertEqual(json.loads(body)['error'],'MAIL_SEND_UNCONFIRMED')
            self.assertEqual(len(sends),2)
            _, body = self.http('/mail-api/list','POST','{}',self.origin,headers)
            items = {item['uid']:item for item in json.loads(body)['items']}
            self.assertTrue(items['c234']['sent'])
            self.assertTrue(items['d345']['sendUnconfirmed'])
            self.assertEqual(items['c234']['replyAddress'],'buyer@example.test')
            status, _, disconnected = self.http('/mail-api/disconnect','POST','{}',self.origin,headers,capture_headers=True)
            self.assertEqual(status,200)
            self.assertIn('Max-Age=0',disconnected['Set-Cookie'])
            _, body = self.http(prefix+'/status',headers=headers)
            self.assertIsNone(json.loads(body)['account'])

    def test_gmail_oauth_rejects_mismatched_state_and_incomplete_scope(self):
        prefix = '/mail-api' + gmail_oauth.PREFIX
        config = {'GMAIL_OAUTH_CLIENT_ID':'fixture','GMAIL_OAUTH_CLIENT_SECRET':'fixture-secret',
                  'GMAIL_OAUTH_REDIRECT_URI':self.origin+prefix+'/callback'}
        with (patch.dict(os.environ,config),patch('F15.gmail_oauth.request_json',return_value={
                'access_token':'test-token', 'expires_in':3600, 'scope':'https://www.googleapis.com/auth/gmail.readonly'}) as google):
            _, _, start = self.http(prefix+'/login','POST',origin=self.origin,capture_headers=True)
            state = parse_qs(urlsplit(start['Location']).query)['state'][0]
            flow = start['Set-Cookie'].split(';',1)[0]
            _, _, invalid = self.http(prefix+'/callback?code=sample&state=other',headers={'Cookie':flow},capture_headers=True)
            self.assertEqual(invalid['Location'],'/?gmail=state#inquiries')
            _, _, repeated = self.http(prefix+'/callback?code=sample&state='+state,headers={'Cookie':flow},capture_headers=True)
            self.assertEqual(repeated['Location'],'/?gmail=state#inquiries')
            google.assert_not_called()
            _, _, start = self.http(prefix+'/login','POST',origin=self.origin,capture_headers=True)
            state = parse_qs(urlsplit(start['Location']).query)['state'][0]
            flow = start['Set-Cookie'].split(';',1)[0]
            _, _, denied = self.http(prefix+'/callback?code=sample&state='+state,headers={'Cookie':flow},capture_headers=True)
            self.assertEqual(denied['Location'],'/?gmail=scope#inquiries')
            google.assert_called_once()

    def test_zhihu_search_only_sends_rule_keywords_and_returns_official_sources(self):
        from urllib.parse import parse_qs, urlsplit

        answer = 'https://www.zhihu.com/question/12/answer/34'
        items = [
            {'Url': answer+'?utm_source=openapi', 'Title':'首单 <em>账期</em>', 'AuthorName':'答主',
             'ContentText':'<p>核对到账</p>', 'EditTime':1760000000},
            {'Url':answer, 'Title':'重复回答'},
            {'Url':'https://example.invalid/question/12/answer/35', 'Title':'非官方链接'},
        ]
        response = {'Code':0, 'Data':{'Items':items}}
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('F4.zhihu_search.http.client.HTTPSConnection') as connection):
            client = connection.return_value
            upstream = client.getresponse.return_value
            upstream.status = 200
            upstream.read.return_value = json.dumps(response).encode()
            status, body = self.http('/mail-api/zhihu/search', 'POST',
                                     json.dumps({'ruleId':'PAY-01'}), self.origin)
            self.assertEqual(status,200)
            result = json.loads(body)
            self.assertEqual(result['status'],'ok')
            self.assertEqual(len(result['items']),1)
            self.assertEqual(result['items'][0], {
                'kind':'answer', 'contentId':'34', 'url':answer+'?utm_source=openapi',
                'title':'首单 账期', 'author':'答主', 'summary':'核对到账', 'editedAt':1760000000,
            })
            self.assertNotIn(b'fixture-only-key',body)
            connection.assert_called_once_with('developer.zhihu.com',timeout=8)
            method, target = client.request.call_args.args
            self.assertEqual(method,'GET')
            self.assertEqual(parse_qs(urlsplit(target).query),{'Query':['外贸 首单 60天账期 风险'],'Count':['5']})
            self.assertEqual(client.request.call_args.kwargs['headers']['Authorization'],'Bearer fixture-only-key')

    def test_zhihu_search_handles_permissions_and_unavailable_results(self):
        path = '/mail-api/zhihu/search'
        payload = json.dumps({'ruleId':'SCAM-02'})
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':''}),
              patch('F4.zhihu_search.request_search') as upstream):
            self.assertEqual(self.http(path,'POST',payload,'https://example.invalid')[0],403)
            self.assertEqual(self.http(path,'POST',json.dumps({'ruleId':'unknown'}),self.origin)[0],400)
            self.assertEqual(self.http(path,'POST',json.dumps({'ruleId':'PAY-01','query':'private'}),self.origin)[0],400)
            status, body = self.http(path,'POST',payload,self.origin)
            self.assertEqual((status,json.loads(body)),(200,{'status':'notConfigured'}))
            upstream.assert_not_called()
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('F4.zhihu_search.request_search',return_value={'Code':30001})):
            status, body = self.http(path,'POST',payload,self.origin)
            self.assertEqual((status,json.loads(body)),(429,{'status':'rateLimited'}))
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('F4.zhihu_search.request_search',return_value={'Code':0,'Data':{'Items':[]}})):
            status, body = self.http(path,'POST',payload,self.origin)
            self.assertEqual(status,200)
            self.assertEqual(json.loads(body)['items'],[])

    def test_zhihu_answer_routes_only_the_review_and_question_to_zhida(self):
        path = '/mail-api/zhihu/answer'
        payload = {'question':'What should I verify?', 'mode':'ask', 'language':'en',
                   'review':{'付款方式':'Net 60', '风险等级':'yellow'}}
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('zhihu.answer.http.client.HTTPSConnection') as connection):
            client = connection.return_value
            upstream = client.getresponse.return_value
            upstream.status = 200
            upstream.read.return_value = b'{"choices":[{"message":{"content":"Confirm the credit terms."}}]}'
            self.assertEqual(self.http(path,'POST',json.dumps(payload),'https://example.invalid')[0],403)
            invalid = {**payload, 'review':{'buyerContact':'private@example.invalid'}}
            self.assertEqual(self.http(path,'POST',json.dumps(invalid),self.origin)[0],400)
            connection.assert_not_called()
            status, body = self.http(path,'POST',json.dumps(payload),self.origin)
            self.assertEqual((status,json.loads(body)),(200,{'status':'ok','answer':'Confirm the credit terms.'}))
            self.assertNotIn(b'fixture-only-key',body)
            method, target, raw, headers = client.request.call_args.args
            self.assertEqual((method,target),('POST','/v1/chat/completions'))
            self.assertEqual(headers['Authorization'],'Bearer fixture-only-key')
            self.assertTrue(headers['X-Request-Timestamp'].isdigit())
            sent = json.loads(raw)
            self.assertEqual((sent['model'],sent['stream']),('zhida-fast-1p5',False))
            self.assertIn('Answer in English only', sent['messages'][0]['content'])
            guidance, data = sent['messages'][1]['content'].split('\n',1)
            self.assertIn('Please answer in English only',guidance)
            self.assertEqual(json.loads(data),
                             {'review':{'paymentTerms':'Net 60','riskLevel':'yellow'}, 'question':payload['question']})
            for code, returned, reason in ((403,502,'unauthorized'),(429,429,'rateLimited')):
                with self.subTest(code=code):
                    upstream.status = code
                    status, body = self.http(path,'POST',json.dumps(payload),self.origin)
                    self.assertEqual((status,json.loads(body)),(returned,{'status':reason}))

    def test_zhihu_answer_retries_a_chinese_response_in_english(self):
        path = '/mail-api/zhihu/answer'
        payload = {'question':'What should I verify?', 'mode':'ask', 'language':'en',
                   'review':{'风险等级':'yellow'}}
        in_chinese = '请先核对银行是否确认到账，以及这是否是第一次合作。'
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('zhihu.answer.request_answer', side_effect=[in_chinese, 'Check the payment terms.']) as answer):
            status, body = self.http(path,'POST',json.dumps(payload),self.origin)
            self.assertEqual((status,json.loads(body)),(200,{'status':'ok','answer':'Check the payment terms.'}))
            self.assertEqual(answer.call_count,2)
            self.assertIn('complete English sentences',answer.call_args.args[0][0]['content'])
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('zhihu.answer.request_answer', return_value=in_chinese)):
            status, body = self.http(path,'POST',json.dumps(payload),self.origin)
            self.assertEqual((status,json.loads(body)),(502,{'status':'languageMismatch'}))

    def test_zhihu_answer_searches_posts_and_returns_clickable_sources(self):
        path = '/mail-api/zhihu/answer'
        payload = {'question':'有什么参考的文章？', 'mode':'ask', 'language':'zh',
                   'primaryRule':'PAY-01', 'review':{'目的国':'South Africa', '付款方式':'60-day payment terms after delivery',
                             '贸易术语':'CIF', '风险等级':'red'}}
        search_result = {'Code':0, 'Data':{'Items':[
            {'Url':'https://www.zhihu.com/question/100/answer/200', 'Title':'南非外贸客户账期怎么控',
             'AuthorName':'外贸老兵', 'ContentText':'先查 CIPC 注册信息再谈账期。', 'EditTime':1760000000},
            {'Url':'https://example.test/answer/200', 'Title':'非知乎链接'},
        ]}}
        translation = {'0': {'title':'Credit terms for South African buyers',
                             'author':'Waimao Laobing','summary':'Check CIPC registration first.'}}
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('F4.zhihu_search.request_search', return_value=search_result) as search_mock,
              patch('zhihu.answer.complete_json', return_value={'status':'ok','output':json.dumps(translation)}) as translate,
              patch('zhihu.answer.request_answer') as zhida):
            status, body = self.http(path, 'POST', json.dumps(payload), self.origin)
            self.assertEqual(status, 200)
            result = json.loads(body)
            self.assertEqual(result['kind'], 'search')
            self.assertEqual(len(result['sources']), 1)
            self.assertEqual(result['sources'][0]['url'], 'https://www.zhihu.com/question/100/answer/200')
            self.assertEqual(result['sources'][0]['title'], '南非外贸客户账期怎么控')
            self.assertEqual(result['sources'][0]['titleEn'], translation['0']['title'])
            self.assertEqual(result['sources'][0]['authorEn'], translation['0']['author'])
            self.assertEqual(result['sources'][0]['summaryEn'], translation['0']['summary'])
            submitted = translate.call_args.args[1]
            self.assertNotIn('South Africa', submitted)
            self.assertNotIn(result['sources'][0]['url'], submitted)
            search_mock.assert_called_once_with('外贸 首单 60天账期 风险', 'fixture-only-key')

            english = {**payload, 'mode':'search', 'language':'en',
                       'question':'Find relevant Zhihu posts or practical guides for this inquiry.'}
            translate.return_value = {'status':'ok','output':'{"0":{"title":"仍是中文"}}'}
            status, body = self.http(path, 'POST', json.dumps(english), self.origin)
            self.assertEqual(status,200)
            self.assertNotIn('titleEn', json.loads(body)['sources'][0])
            self.assertEqual(search_mock.call_args.args[0], '外贸 首单 60天账期 风险')
            self.assertEqual(json.loads(body)['sources'][0]['url'], result['sources'][0]['url'])

            targeted = {**payload, 'mode':'search', 'question':'帮我找关于 CIPC 的知乎帖子'}
            self.assertEqual(self.http(path, 'POST', json.dumps(targeted), self.origin)[0], 200)
            self.assertEqual(search_mock.call_args.args[0], '南非 CIPC 公司查册 企业信息')

            follow_up = {**payload, 'previous':{'question':'CIF 什么时候转移风险？', 'answer':'核对装运港。'}}
            search_mock.return_value = {'Code':0, 'Data':{'Items':[]}}
            status, body = self.http(path, 'POST', json.dumps(follow_up), self.origin)
            self.assertEqual((status,json.loads(body)),(200,{'status':'ok', 'kind':'search',
                             'query':'CIF Incoterms 2020 装船 风险转移', 'sources':[]}))
            search_mock.return_value = {'Code':30001}
            status, body = self.http(path, 'POST', json.dumps(payload), self.origin)
            self.assertEqual((status,json.loads(body)),(429,{'status':'rateLimited'}))
            zhida.assert_not_called()

    def test_same_origin_routes_model_and_mail(self):
        request = json.dumps({'operation':'extract','text':'Please quote 700 pieces with payment in advance.'})
        with patch('F15.server.run_model',return_value={'status':'ok','output':'fixture'}):
            status, raw = self.http('/mail-api/model','POST',request,self.origin)
            self.assertEqual((status,json.loads(raw)),(200,{'status':'ok','output':'fixture'}))
            self.assertEqual(self.http('/mail-api/model','POST',request,'http://127.0.0.1:9876')[0],403)
        self.assertEqual(self.http('/mail-api/list','POST','{}',self.origin)[0],401)
        self.assertEqual(self.http('/model','POST',request,self.origin)[0],404)

    def test_public_origin_and_trusted_proxy(self):
        route = '/mail-api/model'
        public_origin = 'https://kanshan.example.com'
        attacker = 'https://attacker.example'
        public = {'Host':'kanshan.example.com'}
        with patch('F15.server.run_model',return_value={'status':'ok'}):
            self.assertEqual(self.http(route,'POST','{}',public_origin,public)[0],200)
            spoofed = {**public,'X-Forwarded-Host':'attacker.example'}
            self.assertEqual(self.http(route,'POST','{}',attacker,spoofed)[0],403)
            self.assertEqual(self.http(route,'POST','{}',public_origin+'/path',public)[0],403)
            with patch.dict(os.environ, {'KANSHAN_TRUST_PROXY':'1'}):
                proxy = {'Host':'localhost:8791','X-Forwarded-Host':'kanshan.example.com, proxy.example'}
                self.assertEqual(self.http(route,'POST','{}',public_origin,proxy)[0],200)
                self.assertEqual(self.http(route,'POST','{}',attacker,proxy)[0],403)
            with patch.dict(os.environ, {'KANSHAN_ALLOWED_ORIGINS':public_origin+', https://another.example'}):
                self.assertEqual(self.http(route,'POST','{}',public_origin)[0],200)
                self.assertEqual(self.http(route,'POST','{}',self.origin)[0],403)

    def test_public_preflight_allows_whatsapp_token(self):
        origin = 'https://kanshan.example.com'
        client = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=2)
        self.addCleanup(client.close)
        client.request('OPTIONS','/mail-api/whatsapp/list',headers={'Origin':origin,'Host':'kanshan.example.com'})
        response = client.getresponse()
        self.assertEqual(response.status,204)
        self.assertEqual(response.getheader('Access-Control-Allow-Origin'),origin)
        self.assertIn('X-WA-Session',response.getheader('Access-Control-Allow-Headers'))

    def test_webhook_through_single_port(self):
        path = '/mail-api/whatsapp/webhook'
        query = {'hub.mode':'subscribe','hub.verify_token':'demo-token','hub.challenge':'001 + &'}
        with (patch.dict(os.environ, {'WHATSAPP_VERIFY_TOKEN':'demo-token','WHATSAPP_APP_SECRET':'demo-secret'}),
              patch.object(mail, 'whatsapp_messages', mail.deque(maxlen=50))):
            self.assertEqual(self.http(path+'?'+urlencode(query)),(200,b'001 + &'))
            self.assertEqual(self.http(path+'?'+urlencode({**query,'hub.verify_token':'incorrect'}))[0],403)
            body = json.dumps(webhook_payload(whatsapp_message('wamid.single-port'))).encode()
            signature = 'sha256='+hmac.new(b'demo-secret',body,'sha256').hexdigest()
            self.assertEqual(self.http(path,'POST',body)[0],403)
            status, raw = self.http(path,'POST',body,headers={'X-Hub-Signature-256':signature})
            self.assertEqual((status,json.loads(raw)),(200,{'ok':True,'received':1}))
            status, raw = self.http('/mail-api/whatsapp/list','POST','{}',self.origin)
            self.assertEqual(status,200)
            self.assertEqual(json.loads(raw)['items'][0]['uid'],'wamid.single-port')
