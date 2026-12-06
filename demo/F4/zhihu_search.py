"""Look up supplemental Zhihu sources using public, rule-specific keywords."""

import http.client
import json
import os
import re
import time
from functools import lru_cache
from html import unescape
from pathlib import Path
from urllib.parse import urlencode, urlsplit


@lru_cache(maxsize=1)
def rule_queries():
    directory = Path(__file__).resolve().parents[1] / 'F3'
    queries = {}
    for name in ('payment', 'letter-of-credit', 'destination', 'fraud-signals', 'buyer', 'certification'):
        rules = json.loads((directory / (name + '.json')).read_text(encoding='utf-8'))
        queries.update({rule['id']: '外贸 ' + rule['signalDescription'] for rule in rules})
    queries.update({
        'PAY-01': '外贸 首单 60天账期 风险',
        'PAY-02': '外贸 付款水单 截图 发货 核实到账',
        'PAY-09': '外贸 支票骗局 未清算 先发货 超额付款',
        'PAY-10': '外贸 大额订单 PayPal 信用卡 拒付 签收凭证',
        'PORT-08': '美国进口 第三国转口 虚报原产地 实质性改变',
        'PORT-09': '美国进口 UFLPA 原材料 来源 供应链追溯',
        'PORT-10': '欧盟进口 EORI 海关申报 进口商 DDP',
        'CERT-05': '美国进口 FDA 证书 注册 批准 区别',
        'CERT-06': '欧盟 GPSR 第16条 欧盟境内责任人 进口商',
        'CERT-07': '菲律宾 DDP 双清包税 BPS PS ICC 强制认证目录',
        'SCAM-02': '外贸 邮箱 更换收款账户 诈骗 核实',
        'DOMAIN-01': '外贸 买家 免费邮箱 客户身份核实',
        'DOMAIN-02': '外贸 买家 官网无法访问 企业核实',
    })
    return queries


class SearchUnavailable(Exception):
    """An upstream error safe to expose as a status code."""


def request_search(query, secret):
    request = '/api/v1/content/zhihu_search?' + urlencode({'Query': query, 'Count': 5})
    headers = {
        'Authorization': 'Bearer ' + secret,
        'X-Request-Timestamp': str(int(time.time())),
        'Content-Type': 'application/json',
    }
    client = http.client.HTTPSConnection('developer.zhihu.com', timeout=8)
    try:
        client.request('GET', request, headers=headers)
        response = client.getresponse()
        if response.status == 429:
            raise SearchUnavailable('rateLimited')
        if response.status in (401, 403):
            raise SearchUnavailable('unauthorized')
        if response.status != 200:
            raise SearchUnavailable('unavailable')
        body = response.read(262145)
        if len(body) > 262144:
            raise SearchUnavailable('unavailable')
        return json.loads(body)
    except (OSError, http.client.HTTPException, ValueError, RecursionError) as exc:
        raise SearchUnavailable('unavailable') from exc
    finally:
        client.close()


def excerpt(value, limit):
    if not isinstance(value, str):
        return ''
    return ' '.join(re.sub(r'<[^>]*>', '', unescape(value)).split())[:limit]


def normalized_sources(items):
    sources = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        url = item.get('Url')
        if not isinstance(url, str) or not url.startswith('https://') or any(char.isspace() for char in url):
            continue
        try:
            parsed = urlsplit(url)
        except ValueError:
            continue
        if parsed.netloc in ('www.zhihu.com', 'zhihu.com'):
            answer = re.fullmatch(r'/(?:question/\d+/answer|en/answer)/(\d+)/?', parsed.path)
            article = re.fullmatch(r'/en/article/(\d+)/?', parsed.path)
        elif parsed.netloc == 'zhuanlan.zhihu.com':
            answer = None
            article = re.fullmatch(r'/p/(\d+)/?', parsed.path)
        else:
            continue
        title = excerpt(item.get('Title'), 180)
        if not title or not (answer or article):
            continue
        kind = 'answer' if answer else 'article'
        content_id = (answer or article)[1]
        edited_at = item.get('EditTime')
        sources.setdefault(kind + ':' + content_id, {
            'kind': kind,
            'contentId': content_id,
            'url': url,
            'title': title,
            'author': excerpt(item.get('AuthorName'), 80),
            'summary': excerpt(item.get('ContentText'), 260),
            'editedAt': edited_at if type(edited_at) is int and 0 < edited_at < 253402300800 else None,
        })
    return list(sources.values())[:5]


def search_sources(query, secret):
    response = request_search(query, secret)
    if not isinstance(response, dict):
        raise SearchUnavailable('unavailable')
    code = response.get('Code')
    if code in (30001, 30002):
        raise SearchUnavailable('rateLimited')
    if code == 20001:
        raise SearchUnavailable('unauthorized')
    payload = response.get('Data')
    if code != 0 or not isinstance(payload, dict) or not isinstance(payload.get('Items'), list):
        raise SearchUnavailable('unavailable')
    return normalized_sources(payload['Items'])


def search_evidence(data):
    rule_id = data.get('ruleId')
    if set(data) != {'ruleId'} or not isinstance(rule_id, str) or rule_id not in rule_queries():
        raise ValueError('invalidRule')
    secret = os.environ.get('ZHIHU_ACCESS_SECRET', '').strip()
    if not secret:
        return {'status': 'notConfigured'}
    return {'status': 'ok', 'items': search_sources(rule_queries()[rule_id], secret), 'searchedAt': int(time.time())}
