import {destinations} from './destinations.js';
import {inquiryLanguage} from '../F6/language.js';

export const fields = ['目的国','买家身份','品类','数量','贸易术语','付款方式','认证要求','目的港','异常信号','买家意图'];

const paymentPattern = /(?:\bnet[\s-]*\d{1,3}(?:\s+days?)?\b|\b(?:D\s*\/\s*A|D\s*\/\s*P|L\s*\/\s*C|T\s*\/\s*T|O\s*\/\s*A)\b(?:\s+(?:at\s+\d{1,3}\s+days?|at sight|in advance))?|\b(?:letter of credit|bank transfer|wire transfer|open account|PayPal|cash in advance|documents against (?:payment|acceptance)|payment before shipment|payment in advance)\b|\b\d{1,3}\s*% deposit(?:\s*[,，]\s*balance before shipment)?|\b\d{1,3}[- ]days?\s+payment terms(?:\s+after (?:delivery|shipment))?|\b\d{1,3}\s+days?\s+after (?:delivery|shipment)\b|(?:货到|到货|发货|装船|交货)后\s*\d{1,3}\s*天(?:内)?\s*(?:付款|支付|结算)|(?<!\d)\d{1,3}\s*天\s*(?:账期|赊账)|(?:即期|远期)?信用证|电汇|付款交单|承兑交单|赊销|发货前(?:付清|付款|支付)|款到发货|\b(?:pago a|paiement à|pagamento em)\s+\d{1,3}\s+(?:días|jours|dias)\b(?:\s+(?:después de la entrega|después del envío|après la livraison|après l.expédition|após a entrega|após o envio))?|\b(?:transferencia bancaria|transferência bancária|virement bancaire|carta de crédito|lettre de crédit)\b|(?:\d{1,3}\s*%\s*)?定金(?:[，,]\s*(?:余款|尾款)发货前付清)?)/giu;
const units = '(?:pcs?\\b|pieces?\\b|units?\\b|sets?\\b|pairs?\\b|cartons?\\b|unidades?\\b|piezas?\\b|pièces?\\b|unités?\\b|peças?\\b|caixas?\\b|cajas?\\b|个|件|套|条|双|箱|只|台)';
const number = '(?:\\d{1,3}(?:[ ,]\\d{3})+|\\d+)';

const intentPatterns = [
  ['样品',/sample|muestra|échantillon|amostra|打样|样品|寄样/i],
  ['报价单',/quotation|cotización|cotação|\bdevis\b|send me a quote|proforma|报价单|形式发票/i],
  ['交期',/lead\s*time|delivery time|plazo de entrega|délai de livraison|prazo de entrega|交期|货期/i],
  ['问价',/\bquote\b|\bprice\b|报价|多少钱|什么价/i],
  ['目录',/\bcatalog(?:ue)?\b|catálogo|产品目录/i]
];

function unique(values) {
  return [...new Set(values)];
}

function quantity(text) {
  if (['es','fr','pt'].includes(inquiryLanguage(text))) text = text.replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?![\d.,])/g, value=>value.replaceAll('.',','));
  const pattern = new RegExp('(?:^|(?<=[^\\d.,]))('+number+')\\s*'+units, 'gi');
  const requested = new Map();
  for (const match of text.matchAll(pattern)) {
    const before = text.slice(Math.max(0,match.index-26),match.index);
    const after = text.slice(match.index+match[0].length);
    if (/(?:\bMOQ|起订量|最小起订量)\s*(?:(?:is|of|为|是|[:=])\s*)?$/i.test(before)) continue;
    if (/^\s*(?:个)?(?:样品|samples?\b)/i.test(after)) continue;
    const key = match[1].replace(/[ ,]/g,'');
    if (!requested.has(key)) requested.set(key,match[1].replaceAll(' ',','));
  }
  if (requested.size) return [...requested.values()];
  const labeled = new RegExp('(?:\\bqty\\.?|\\bquantity|采购数量|订单数量)\\s*[:=：]\\s*('+number+')(?!\\d|[.,]\\d)','gi');
  return unique([...text.matchAll(labeled)].map(match=>match[1].replaceAll(' ',',')));
}

function payment(text) {
  const matches = [...text.matchAll(paymentPattern)].filter(match => {
    const before = text.slice(Math.max(0,match.index-36),match.index);
    const after = text.slice(match.index+match[0].length);
    if (/^\s*(?:is |are )?(?:not (?:acceptable|required|available)|(?:不|无须|无需)(?:接受|提供|需要|适用))/i.test(after)) return false;
    if (/(?:\b(?:no|not|without|instead of|cannot accept|do not accept)|不接受|不用|不是|不要)\s*$/i.test(before)) return false;
    return !/^\d{1,3}\s+days?\s+after/i.test(match[0]) ||
      /\b(?:payment|balance|pay)\b[^.!?;\n]{0,30}$/i.test(before);
    });
  const labeledDays = /\b(?:payment(?: terms)?\s*(?:[:=]|is due\b)|pay(?:ment)?\s+within)\s*(?:within\s+)?(\d{1,3}\s+days?)\b(?!\s+after\b)/gi;
  for (const match of text.matchAll(labeledDays)) {
    matches.push({0:match[1], index:match.index});
  }
  return unique(matches.sort((a,b)=>a.index-b.index).map(match=>match[0]));
}

function singleField(candidates) {
  const options = unique(candidates);
  if (!options.length) return {value:null, source:null, confidence:null, status:'missing'};
  if (options.length > 1) return {value:null, source:'rule', confidence:null, status:'conflict', candidates:options};
  return {value:options[0], source:'rule', confidence:'high', status:'extracted'};
}

function descriptiveField(value) {
  return value
    ? {value, source:'rule', confidence:'medium', status:'extracted'}
    : singleField([]);
}

export function extractRuleDetails(input) {
  if (typeof input !== 'string') throw new TypeError('询盘正文必须是字符串');
  const text = input.normalize('NFKC').replace(/[\u2010-\u2013]/g,'-');
  const {country, port} = destinations(text);
  const tradeTerms = unique([...text.matchAll(/(?<![a-z])(?:EXW|FCA|CPT|CIP|DAP|DPU|DDP|FAS|FOB|CFR|CIF)(?![a-z])/gi)]
    .map(match=>match[0].toUpperCase()));
  const paymentTerms = payment(text);
  const buyer = text.match(/\b(?:we are|we are an?|we're an?)\s+(?:(?:a|an)\s+)?(?:importer|distributor|wholesaler|retailer|manufacturer)\b|(?:我们是|我司是|本公司是)\s*(?:一家)?(?:进口商|经销商|分销商|批发商|零售商|制造商)/i)?.[0];
  const label = text.match(/\b(?:product(?: category)?|item)\s*[:=]\s*([^.;,\n]{2,45})|(?:产品|品类|采购品类)\s*[:=]\s*([^，。；\n]{2,30})/i);
  const namedItem = new RegExp(number+'\\s*'+units+'\\s+of\\s+([^,.;\\n]{2,60})','i');
  const category = label?.[1] ?? label?.[2] ?? text.match(namedItem)?.[1].split(/\s+(?:for shipping|to be shipped|shipped to|(?:CIF|DDP|FOB|DAP)\b)/i)[0];
  const certificates = unique([...text.matchAll(/\b(?:CE|UKCA|FCC|RoHS|REACH|CB|UL|FDA|ISO\s*9001)\b|CCC\s*认证|3C\s*认证/gi)].filter(match=>!/^\s*(?:certification\s*)?(?:is\s+)?not required\b/i.test(text.slice(match.index+match[0].length))).map(match=>match[0].toUpperCase()));
  const signals = text.match(/\b(?:pay|payment|transfer)\b[^.;\n]{0,36}\b(?:personal|third-party|third party)\s+(?:bank\s+)?account\b|(?:打款|付款|转账)[^。；\n]{0,14}(?:个人账户|第三方账户)/i)?.[0];
  const intents = intentPatterns.filter(([,pattern])=>pattern.test(text)).map(([name])=>name);
  return {
    目的国:singleField(country),
    买家身份:descriptiveField(buyer),
    品类:descriptiveField(category?.trim()),
    数量:singleField(quantity(text)),
    贸易术语:singleField(tradeTerms),
    付款方式:descriptiveField(paymentTerms.length ? paymentTerms.join('；') : undefined),
    认证要求:descriptiveField(certificates.length ? certificates.join('、') : undefined),
    目的港:singleField(port),
    异常信号:descriptiveField(signals),
    买家意图:descriptiveField(intents.length ? intents.join('、') : undefined)
  };
}
