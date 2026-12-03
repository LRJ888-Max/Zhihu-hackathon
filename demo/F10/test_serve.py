"""HTTP checks for the one-process local workbench entry point."""

import hmac
import http.client
import json
import os
import threading
import unittest
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlencode

from F15 import server as mail
from F15.test_server import webhook_payload, whatsapp_message

from F10 import serve
from F10.serve import APP_NAME, DIST, WorkbenchHandler, LocalServer, manifest_for, running_workbench
from F2 import model
from F2.model import FIELDS, request_payload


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
              patch('builtins.print')):
            serve.main()
            self.assertEqual(bind.call_args.args[0], ('0.0.0.0',8791))
            self.assertEqual(model.model_provider(), 'deepseek')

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

    def http(self, path, method='GET', body=None, origin=None, headers=None):
        client = http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=2)
        try:
            request_headers = dict(headers or {})
            if origin:
                request_headers['Origin'] = origin
            client.request(method,path,body,request_headers)
            response = client.getresponse()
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
            self.assertEqual(json.loads(sent['messages'][1]['content']),
                             {'询盘体检':payload['review'], '问题':payload['question']})
            for code, returned, reason in ((403,502,'unauthorized'),(429,429,'rateLimited')):
                with self.subTest(code=code):
                    upstream.status = code
                    status, body = self.http(path,'POST',json.dumps(payload),self.origin)
                    self.assertEqual((status,json.loads(body)),(returned,{'status':reason}))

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
        with (patch.dict(os.environ, {'ZHIHU_ACCESS_SECRET':'fixture-only-key'}),
              patch('F4.zhihu_search.request_search', return_value=search_result) as search_mock,
              patch('zhihu.answer.request_answer') as zhida):
            status, body = self.http(path, 'POST', json.dumps(payload), self.origin)
            self.assertEqual(status, 200)
            result = json.loads(body)
            self.assertEqual(result['kind'], 'search')
            self.assertEqual(len(result['sources']), 1)
            self.assertEqual(result['sources'][0]['url'], 'https://www.zhihu.com/question/100/answer/200')
            search_mock.assert_called_once_with('外贸 首单 60天账期 风险', 'fixture-only-key')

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
