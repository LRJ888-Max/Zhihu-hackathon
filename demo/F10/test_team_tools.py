import http.client
import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from unittest.mock import patch

from F10 import team_tools
from F10.serve import DIST, LocalServer, WorkbenchHandler


QUOTE = {'action':'preview', 'id':'INQ-test', 'query':'DEMO-TH01', 'quantity':3000,
         'currency':'USD', 'incoterm':'FOB', 'port':'Shanghai', 'destination':'美国'}
DRAFT = {'id':'POST-test', 'topic':'工作灯包装介绍', 'country':'VN', 'language':'English',
         'channel':'instagram', 'body':'Ask us about packaging and product details.', 'tags':'lighting'}


class TeamToolsHTTP(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict('os.environ', {'KANSHAN_ALLOWED_ORIGINS':''})
        self.env.start()
        self.addCleanup(self.env.stop)
        handler = partial(WorkbenchHandler, directory=DIST)
        self.server = LocalServer(('127.0.0.1', 0), handler)
        self.server.manifest = {'ruleCount':42, 'pendingRuleCount':42}
        self.port = self.server.server_address[1]
        self.origin = f'http://127.0.0.1:{self.port}'
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def http(self, path, data=None, origin=None):
        client = http.client.HTTPConnection('127.0.0.1', self.port, timeout=4)
        try:
            if data is None:
                client.request('GET', path)
            else:
                client.request('POST', path, json.dumps(data),
                               {'Origin':origin or self.origin, 'Content-Type':'application/json'})
            response = client.getresponse()
            body = response.read()
            return response.status, json.loads(body) if 'json' in response.getheader('Content-Type','') else None
        finally:
            client.close()

    def test_quote_catalogue_uses_public_preview_prices(self):
        path = '/mail-api/tools/quote'
        status, options = self.http(path, {'action': 'options'})
        self.assertEqual(status, 200)
        self.assertNotIn('trade_price_cny', json.dumps(options))
        self.assertEqual(options['tierCurrency'], 'USD')
        self.assertTrue(options['leadTime'])
        products = {row['sku']: row for row in options['items']}
        for sku in ('DEMO-TH01', 'DEMO-LD04'):
            product = products[sku]
            self.assertTrue(product['spec'])
            self.assertEqual(product['tiers'][0]['quantity'], product['moq'])
            for tier in product['tiers']:
                code, preview = self.http(path, {**QUOTE, 'query': sku, 'quantity': tier['quantity']})
                self.assertEqual(code, 200)
                self.assertEqual(preview['unit_price'], tier['price'])

    def test_quotes_recompute_before_confirm_and_expose_only_demo_output(self):
        path = '/mail-api/tools/quote'
        code, preview = self.http(path, QUOTE)
        self.assertEqual(code, 200)
        self.assertEqual(preview['status'], 'draft')
        self.assertTrue(preview['demo'])
        self.assertNotIn('item_snapshot', preview)
        self.assertNotIn('trade_price_cny', json.dumps(preview))
        confirm = {**QUOTE, 'action':'confirm', 'actor':'测试队员', 'snapshotHash':preview['snapshot_hash']}
        self.assertEqual(self.http(path, {**confirm, 'quantity':3001})[0], 400)
        status, receipt = self.http(path, confirm)
        self.assertEqual(status, 200)
        self.assertEqual(receipt['reference']['inquiry_id'], QUOTE['id'])
        self.assertEqual(receipt['reference']['total'], preview['total'])
        self.assertIn('DEMONSTRATION ONLY', receipt['sheet'])
        _, below = self.http(path, {**QUOTE,'quantity':3})
        self.assertEqual(below['status'], 'below_moq')
        self.assertIsNone(below['total'])
        _, manual = self.http(path, {**QUOTE,'incoterm':'CIF'})
        self.assertEqual(manual['status'], 'needs_human')
        self.assertIsNone(manual['unit_price'])

    def test_promotion_requires_guard_and_never_claims_an_external_post_is_verified(self):
        path = '/mail-api/tools/promotion'
        _, checked = self.http(path, {**DRAFT, 'action':'check'})
        self.assertTrue(checked['check']['ok'])
        self.assertTrue(checked['copy']['ok'])
        _, blocked = self.http(path, {**DRAFT, 'action':'check', 'body':'We guarantee delivery.'})
        self.assertFalse(blocked['check']['ok'])
        payload = {**DRAFT,'action':'record','digest':checked['card']['digest'], 'url':'https://www.instagram.com/p/Test/'}
        self.assertEqual(self.http(path, {**payload, 'body':'This draft has changed.'})[0],400)
        self.assertEqual(self.http(path, {**payload, 'url':'https://example.test/p/Test/'})[0],400)
        self.assertEqual(self.http(path, payload, origin='https://another.example')[0],403)
        code, reply = self.http(path, payload)
        self.assertEqual(code,200)
        self.assertEqual(reply['status'],'recorded_external')
        self.assertFalse(reply['verified_by_platform'])
        _, tracking = self.http(path, {'action':'tracking','id':DRAFT['id'],'channel':DRAFT['channel'],
                                      'landing':'https://example.test/items'})
        code, linked = self.http(path, {'action':'attribute','message':tracking['coupon'],
                                      'entries':[{'id':DRAFT['id'],'channel':DRAFT['channel']}]})
        self.assertEqual((code,linked['source']),(200,DRAFT['id']))
        exact = {'action':'attribute','message':tracking['sourceCode'],
                 'entries':[{'id':DRAFT['id'],'channel':DRAFT['channel']}]}
        self.assertEqual(self.http(path, exact)[1]['source'],DRAFT['id'])
        self.assertEqual(self.http(path, {**exact,'landing':tracking['url'].replace('utm_campaign=POST-test','utm_campaign=other')})[1]['source'],'unknown')
        _, absent = self.http(path, {'action':'attribute','message':tracking['coupon'],'entries':[]})
        self.assertEqual(absent['source'],'unknown')

    def test_slow_promotion_request_does_not_queue_health_or_other_users(self):
        started = threading.Event()
        release = threading.Event()
        handle = team_tools.promotion

        def held(data):
            if data.get('id') == 'POST-blocked':
                started.set()
                if not release.wait(3):
                    raise RuntimeError('test failed to release the promotion request')
            return handle(data)

        with patch.object(team_tools, 'promotion', held), ThreadPoolExecutor(max_workers=5) as pool:
            pending = pool.submit(self.http, '/mail-api/tools/promotion', {**DRAFT,'id':'POST-blocked','action':'check'})
            try:
                self.assertTrue(started.wait(2))
                health = pool.submit(self.http, '/health')
                one = pool.submit(self.http, '/mail-api/tools/quote', {**QUOTE,'id':'INQ-team-a','quantity':3000})
                two = pool.submit(self.http, '/mail-api/tools/quote', {**QUOTE,'id':'INQ-team-b','quantity':6000})
                self.assertEqual(health.result(timeout=2)[0],200)
                a, b = (future.result(timeout=2)[1] for future in (one,two))
                self.assertEqual((a['quote_id'],b['quote_id']),('INQ-team-a/v1','INQ-team-b/v1'))
                self.assertNotEqual(a['total'],b['total'])
                self.assertFalse(pending.done())
            finally:
                release.set()
            self.assertEqual(pending.result(timeout=3)[0],200)

    def test_promotion_translate_validates_language_and_returns_translated_copy(self):
        path = '/mail-api/tools/promotion'
        code, invalid = self.http(path, {'action':'translate','language':'Klingon','body':'便携工作灯'})
        self.assertEqual(code,400)
        self.assertIn('不支持',invalid['error'])

        fake_ok = {'status':'ok','output':json.dumps({'body':'Portable LED work light for wholesalers.','tags':'#LED #WorkLight'})}
        with patch.object(team_tools.text_model, 'complete_json', return_value=fake_ok):
            code, translated = self.http(path, {'action':'translate','language':'English','channel':'instagram',
                                                'body':'便携式LED工作灯，适合批发采购。','tags':'#工作灯'})
            self.assertEqual(code,200)
            self.assertEqual(translated['body'],'Portable LED work light for wholesalers.')
            self.assertEqual(translated['tags'],'#LED #WorkLight')
            self.assertEqual(translated['language'],'English')

        with patch.object(team_tools.text_model, 'complete_json', return_value={'status':'unavailable'}):
            code, down = self.http(path, {'action':'translate','language':'English','body':'便携式LED工作灯'})
            self.assertEqual(code,400)
            self.assertIn('不可用',down['error'])
