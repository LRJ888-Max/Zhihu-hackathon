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
