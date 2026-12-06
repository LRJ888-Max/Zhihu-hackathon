"""Request-scoped adapters for the promotion and quotation workbench pages."""

from datetime import datetime
import json
import re

from F19 import attribution, content
from F2 import model as text_model
from F21 import quote


TOOLS = {'/tools/promotion', '/tools/quote'}
TRANSLATE_LANGUAGES = {'English', '中文', 'Tiếng Việt', 'Español', 'Français', 'Português'}
TRANSLATE_PROMPT = (
    '你是外贸宣传文案翻译助手。将用户提供的发布文案与话题标签忠实翻译为指定目标语言。'
    '严格要求：1. 只做忠实翻译和自然表达，严禁编造价格、折扣、交期、认证资质、网址、联系方式或绝对化承诺；'
    '2. 保留原文中的商品型号、规格、数量和来源码；'
    '3. 话题标签按目标语言翻译或保留常用外贸标签并以空格隔开，原文无标签则返回空字符串；'
    '4. 仅输出符合 JSON Schema 的 JSON 对象。'
)
IDENTIFIER = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,63}')
QUOTE_FIELDS = ('status', 'issues', 'demo', 'quote_id', 'quote_version', 'sku', 'name', 'quantity', 'moq',
                'incoterm', 'port', 'port_defaulted', 'currency', 'unit_price', 'total', 'moq_option',
                'lead_time_days', 'lead_time_basis', 'sample', 'fx', 'quoted_on', 'valid_until', 'snapshot_hash')


def string(data, key, limit, *, optional=False):
    value = data.get(key, '')
    if not isinstance(value, str) or len(value) > limit or (not optional and not value.strip()):
        raise ValueError(f'请检查 {key}，最多 {limit} 个字符。')
    return value.strip()


def identifier(data, key):
    value = string(data, key, 64)
    if not IDENTIFIER.fullmatch(value):
        raise ValueError('编号格式无效。')
    return value


def channels(data):
    value = data.get('channel')
    if value not in content.CHANNELS:
        raise ValueError('请选择支持的发布渠道。')
    return value


def build_draft(data):
    tags = string(data, 'tags', 400, optional=True).split()
    return content.ContentDraft(
        identifier(data, 'id'), string(data, 'topic', 160), string(data, 'country', 80),
        string(data, 'language', 30), channels(data), body=string(data, 'body', 6000),
        hashtags=tags, origin='regional_kb',
    )


def draft_sources(data):
    entries = data.get('entries')
    if not isinstance(entries, list) or len(entries) > 100 or any(not isinstance(row, dict) for row in entries):
        raise ValueError('来源记录格式无效，最多核对 100 条。')
    return [(identifier(row, 'id'), channels(row)) for row in entries]


def promotion(data):
    action = data.get('action')
    if action == 'options':
        markets = content.load_markets()
        return {'markets': [{'id': row['id'], 'name': row['nameZh']} for row in markets['markets']],
                'channels': content.CHANNEL_LABELS}
    if action == 'brief':
        return content.build_brief(string(data, 'topic', 160), string(data, 'country', 80),
                                   string(data, 'language', 30), channels(data), content.load_markets())
    if action == 'translate':
        language = string(data, 'language', 30)
        if language not in TRANSLATE_LANGUAGES:
            raise ValueError('不支持的目标文案语言。')
        body = string(data, 'body', 6000)
        tags = string(data, 'tags', 400, optional=True)
        channel_key = data.get('channel')
        channel_label = content.CHANNEL_LABELS.get(channel_key, '') if isinstance(channel_key, str) else ''
        output = text_model.schema({'body': {'type': 'string'}, 'tags': {'type': 'string'}})
        user = text_model.wrapped_json('copy', {'target_language': language, 'channel': channel_label, 'body': body, 'tags': tags})
        result = text_model.complete_json(TRANSLATE_PROMPT, user, output, max_tokens=1800, timeout=22)
        if result.get('status') != 'ok':
            raise ValueError('翻译服务暂时不可用，请确认模型配置后重试。')
        try:
            translated = json.loads(result.get('output', ''))
        except ValueError as error:
            raise ValueError('翻译结果格式异常，请重试。') from error
        if not isinstance(translated, dict) or not isinstance(translated.get('body'), str) or not translated['body'].strip():
            raise ValueError('翻译结果为空，请重试。')
        translated_tags = translated.get('tags', '')
        if not isinstance(translated_tags, str):
            translated_tags = ''
        return {'body': translated['body'].strip()[:6000], 'tags': translated_tags.strip()[:400], 'language': language}
    if action == 'tracking':
        draft_id, channel = identifier(data, 'id'), channels(data)
        landing = string(data, 'landing', 500)
        return {'url': attribution.tracking_link(landing, draft_id, channel),
                'qrUrl': attribution.qr_link(landing, draft_id, channel),
                'sourceCode': attribution.source_code(draft_id, channel), 'coupon': attribution.coupon_code(draft_id)}
    if action == 'attribute':
        book = attribution.code_book(draft_sources(data))
        message = string(data, 'message', 5000, optional=True)
        landing = string(data, 'landing', 2000, optional=True)
        if not message and not landing:
            raise ValueError('请输入买家消息、来源码或落地页地址。')
        return attribution.attribute_lead(message, book, landing or None)
    if action == 'manual':
        ids = [draft_id for draft_id, _ in draft_sources(data)]
        return attribution.register_manual(identifier(data, 'id'), ids, note=string(data, 'note', 200, optional=True))
    if action not in ('check', 'record'):
        raise ValueError('宣传获客操作无效。')
    draft = build_draft(data)
    checked = content.check_draft(draft, content.load_markets())
    if action == 'check':
        return {'check': checked, 'copy': content.prepare_copy(draft), 'card': content.confirmation_card(draft)}
    if not checked['ok'] or data.get('digest') != draft.card_digest():
        raise ValueError('请重新核对当前文案后登记外部链接。')
    receipt = content.record_external(draft, string(data, 'url', 500))
    if not receipt['ok']:
        raise ValueError(receipt['reason'])
    return receipt


def quotation(data):
    action = data.get('action')
    params = quote.load_params()
    catalog = quote.load_catalog()
    # This public flow uses a dated demonstration scenario and a fictional catalog.
    scenario = content.load_markets()['version']
    if not params.get('demo') or not catalog.get('demo'):
        raise ValueError('公网演示只能使用演示参数和商品目录。')
    if action == 'options':
        items = []
        currency = params['currency']
        for item in catalog['items']:
            sku = item['sku']
            moq = quote.moq_of(item, params)
            fixed_tiers = item.get('fob_tiers')
            thresholds = ([row['min'] for row in fixed_tiers.get(currency, [])] if fixed_tiers
                          else [quantity for quantity, _ in params['tier_discounts']])
            tiers = []
            if not fixed_tiers or thresholds:
                for quantity in sorted({moq, *(value for value in thresholds if value > moq)}):
                    result = quote.compute_quote('DEMO-CATALOG', sku, quantity, currency=currency,
                                                 params=params, catalog=catalog, today=scenario)
                    if result['unit_price'] is not None:
                        tiers.append({'quantity': quantity, 'price': result['unit_price']})
            items.append({'sku': sku, 'name': item['name'], 'name_en': item['name_en'],
                          'spec': item['spec'], 'moq': moq, 'tiers': tiers})
        return {'items': items, 'tierCurrency': currency, 'leadTime': params['lead_time'],
                'currencies': params['currencies'], 'ports': params['ports'], 'scenario': scenario}
    if action not in ('preview', 'confirm'):
        raise ValueError('报价操作无效。')
    quantity = data.get('quantity')
    version = data.get('version', 1)
    if quantity is not None and (type(quantity) is not int or not 1 <= quantity <= 10_000_000):
        raise ValueError('报价数量必须是 1 至 10,000,000 的整数。')
    if type(version) is not int or not 1 <= version <= 10_000:
        raise ValueError('报价版本无效。')
    result = quote.compute_quote(identifier(data, 'id'), string(data, 'query', 180), quantity,
                                 destination=string(data, 'destination', 80, optional=True),
                                 port=string(data, 'port', 40, optional=True) or None,
                                 incoterm=string(data, 'incoterm', 10), currency=string(data, 'currency', 10),
                                 params=params, catalog=catalog, today=scenario, quote_version=version)
    if action == 'preview':
        return {key: result[key] for key in QUOTE_FIELDS}
    if data.get('snapshotHash') != result['snapshot_hash']:
        raise ValueError('报价条件已有变化，请重新试算。')
    actor = string(data, 'actor', 60)
    confirmed = quote.confirm_quote(result, actor, accept_stale_fx=data.get('acceptStaleFx') is True,
                                    now=datetime.fromisoformat(scenario))
    sheet = 'DEMONSTRATION ONLY · NOT A COMMERCIAL OFFER\n\n' + quote.quote_sheet_text(confirmed, 'en')
    return {'reference': quote.order_ref(confirmed), 'sheet': sheet, 'demo': True}


def run_tool(path, data):
    try:
        result = promotion(data) if path == '/tools/promotion' else quotation(data)
    except (ValueError, quote.QuoteError) as error:
        return 400, {'error': str(error)}
    return 200, result
