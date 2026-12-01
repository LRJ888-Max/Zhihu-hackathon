"""HTTP checks for the one-process local workbench entry point."""

import http.client
import json
import threading
import unittest
from functools import partial
from unittest.mock import patch

from F10.serve import APP_NAME, DIST, WorkbenchHandler, LocalServer, manifest_for, running_workbench


class LocalWorkbench(unittest.TestCase):
    def setUp(self):
        self.assertTrue((DIST/'rule-manifest.json').exists(), 'Build F11 before running this test')
        self.server = LocalServer(('127.0.0.1',0),partial(WorkbenchHandler,directory=str(DIST)))
        self.server.manifest = manifest_for(DIST)
        thread = threading.Thread(target=self.server.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.origin = f'http://127.0.0.1:{self.server.server_port}'

    def http(self, path, method='GET', body=None, origin=None):
        client = http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=2)
        try:
            headers = {'Origin':origin} if origin else {}
            client.request(method,path,body,headers)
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
