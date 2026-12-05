import paymentRules from './payment.json' with {type:'json'};
import creditRules from './letter-of-credit.json' with {type:'json'};
import destinationRules from './destination.json' with {type:'json'};
import fraudRules from './fraud-signals.json' with {type:'json'};
import buyerRules from './buyer.json' with {type:'json'};
import certificationRules from './certification.json' with {type:'json'};
import {findEvidence} from '../F4/evidence.js';

const catalogue = [...paymentRules,...creditRules,...destinationRules,...fraudRules,...certificationRules,...buyerRules];
const hasText = value=>typeof value === 'string' && value.trim().length > 0;
const markets = {
  US: /^(?:United States(?: of America)?|USA|US|U\.S\.(?:A\.)?|Estados Unidos|États-Unis|美国)$/iu,
  EU: /^(?:EU|European Union|欧盟|Austria|Belgium|Bulgaria|Croatia|Cyprus|Czechia|Czech Republic|Denmark|Estonia|Finland|France|Germany|Greece|Hungary|Ireland|Italy|Latvia|Lithuania|Luxembourg|Malta|Netherlands|Poland|Portugal|Romania|Slovakia|Slovenia|Spain|Sweden)$/iu,
  PH: /^(?:(?:the )?Philippines|菲律宾)$/iu
};
const marketMentions = {
  US: /(?:\b(?:to|into|for) (?:the )?(?:United States|USA|U\.S\.)(?!\p{L})|\b(?:US|U\.S\.|USA)\s+(?:market|imports?|bound)\b|(?:出口|发往|运往|进入|销往)美国|美国市场|美国进口|\b(?:para|a|aux) (?:los )?(?:Estados Unidos|États-Unis)\b)/iu,
  EU: /(?:\b(?:(?:into|to|for|in) |(?:destination|target market)\s*[:=]\s*)(?:the )?(?:EU|European Union)\b|\b(?:EU|European Union) (?:market|imports?)\b|(?:出口|发往|运往|进入|销往|目的国\s*[:：为]|目标市场\s*[:：为])欧盟|欧盟市场|欧盟进口)/iu,
  PH: /(?:\b(?:into|to|for|in|DDP) (?:the )?Philippines\b|\bPhilippine(?:s)? (?:market|imports?)\b|(?:出口|发往|运往|进入|销往|双清包税到)菲律宾|菲律宾市场|菲律宾进口)/iu
};

const ids = new Set();
for (const rule of catalogue) {
  const required = ['id','dimension','field','signalDescription','level','version','reason','reasonEn','action','actionEn'];
  const validTrigger = rule.id==='PAY-01'
    ? Number.isInteger(rule.minimumDays) && rule.minimumDays > 0
    : rule.domainComparison===true || (hasText(rule.pattern) && Array.isArray(rule.context) && rule.context.every(hasText));
  if (!required.every(key=>hasText(rule[key])) || !Number.isInteger(rule.weight) || rule.weight <= 0 ||
      ids.has(rule.id) || !['red','yellow'].includes(rule.level) || !validTrigger ||
      (rule.sameClause !== undefined && typeof rule.sameClause !== 'boolean') ||
      (rule.market !== undefined && !Object.hasOwn(markets,rule.market)) ||
      (rule.requiresSignal !== undefined && rule.requiresSignal !== 'DOMAIN-01') ||
      (rule.domainComparison !== undefined && rule.domainComparison !== true) ||
      (rule.portCountries !== undefined && (!rule.portCountries ||
        typeof rule.portCountries !== 'object' || Array.isArray(rule.portCountries) ||
        !Object.entries(rule.portCountries).length || !Object.values(rule.portCountries).every(hasText))) ||
      (rule.transitCorridors !== undefined && (!rule.transitCorridors ||
        typeof rule.transitCorridors !== 'object' || Array.isArray(rule.transitCorridors) ||
        !Object.keys(rule.transitCorridors).length ||
        !Object.entries(rule.transitCorridors).every(([port,countries])=>hasText(port) &&
          rule.portCountries && Object.hasOwn(rule.portCountries,port) &&
          Array.isArray(countries) && countries.length && countries.every(hasText)))) ||
      (rule.businessReview !== 'pending' && rule.businessReview !== 'approved') ||
      (rule.businessReview === 'approved' && !/^\d{4}-\d{2}-\d{2}$/.test(rule.effectiveDate)) ||
      !['zh','en','es','fr','pt'].every(lang=>hasText(rule.questions?.[lang])) ||
      !Array.isArray(rule.evidenceIds) || !rule.evidenceIds.length ||
      new Set(rule.evidenceIds).size!==rule.evidenceIds.length ||
      !rule.evidenceIds.every(id=>findEvidence(id)?.ruleIds.includes(rule.id))) {
    throw new Error('风险规则缺少有效字段或关联证据：'+rule.id);
  }
  ids.add(rule.id);
}

const compile = pattern=>new RegExp(pattern,'iu');
export const rules = catalogue.map(rule=>rule.id==='PAY-01' || rule.domainComparison ? rule : {
  ...rule, pattern:compile(rule.pattern), context:rule.context.map(compile)
});

const transitCorridors = destinationRules.find(rule=>rule.id==='PORT-03').transitCorridors;

export function isTransitCorridor(country, port) {
  const countries = transitCorridors?.[port];
  return Array.isArray(countries) && countries.includes(country);
}

const uncertain = /\b(?:not|never|no|don['’]t|without|if|whether|unless|sin|sans|sem|não|nunca|jamais|si)\b|(?:\bne\b|n['’])[^.!?]{0,35}\bpas\b|不(?:用|必|需要|要|接受|会|得)|无需|请勿|禁止|如果|是否|假设/iu;
const graphemes = new Intl.Segmenter();

function mask(text, match) {
  return match ? text.slice(0,match.index)+' '.repeat(match[0].length)+text.slice(match.index+match[0].length) : text;
}

function originalMatch(raw, normalized, match) {
  if (raw===normalized) return match[0];
  let normalizedEnd = 0;
  let originalStart;
  for (const {segment,index} of graphemes.segment(raw)) {
    normalizedEnd += segment.normalize('NFKC').length;
    if (originalStart===undefined && normalizedEnd>match.index) originalStart = index;
    if (normalizedEnd>=match.index+match[0].length) return raw.slice(originalStart,index+segment.length);
  }
  return match[0];
}

const retractShipmentRequest = /(?:^|[.!?;\n])\s*(?:please\s+)?(?:disregard|ignore|withdraw|cancel)\s+(?:our|the)\s+(?:earlier|previous|prior)\b[^.!?;\n]{0,60}\b(?:ship(?:ping|ment)?|release|dispatch)\b|(?:^|[。！？；\n])\s*请?(?:忽略|撤回|取消)(?:我方|我们)?(?:此前|之前|上一封)[^。！？；\n]{0,20}(?:发货|放货|放单)/i;
const waitForClearedFunds = /\b(?:(?:do not|don't)\s+(?:ship|release|dispatch)\b[^.!?;\n]{0,48}\buntil|(?:ship|release|dispatch)\b[^.!?;\n]{0,48}\bonly after)\b[^.!?;\n]{0,64}\b(?:funds|payment|money)\s+(?:(?:has|have|is|are|been|actually|fully)\s+){0,4}(?:cleared|clears|settled|received)\b|(?:确认(?:资金|款项|货款)?实际到账后再(?:发货|放货|放单)|(?:资金|款项|货款)(?:实际)?到账前(?:不要|不得|勿)(?:发货|放货|放单))/i;

export function evaluateRule(rule, fields, text, signals = [], domainComparison = null, latest = text) {
  if (rule.id==='PAY-01') {
    return fields[rule.field] ? evaluatePayment(rule, fields[rule.field], text) : null;
  }
  if (rule.domainComparison) return domainComparison;
  if (rule.id==='PAY-02' && latest!==text && retractShipmentRequest.test(latest) && waitForClearedFunds.test(latest)) text = latest;
  if (rule.market && (fields.目的国 ? !markets[rule.market].test(fields.目的国) : !marketMentions[rule.market].test(text))) return null;
  const requiredSignal = rule.requiresSignal && signals.find(signal=>signal.id===rule.requiresSignal);
  if (rule.requiresSignal && !requiredSignal) return null;
  if (rule.portCountries && (!fields.目的国 || !Object.hasOwn(rule.portCountries,fields.目的港) ||
      rule.portCountries[fields.目的港]===fields.目的国 ||
      rule.transitCorridors?.[fields.目的港]?.includes(fields.目的国))) return null;
  // The inquiry cleaner normalizes line endings to LF. Keep each soft wrap one character wide for originalMatch.
  const clauses = text.split(/[.!?;。！？；]+|(?:\n[^\S\n]*){2,}|\n(?=[^\S\n]*(?:[-*•]|\d+[.)]|[\p{L}\p{N}_ /()-]{1,28}[:：=]))|[:：][^\S\n]*\n/u).map(raw=>{
    const clause = raw.replace(/\n/g,' ').normalize('NFKC');
    const signal = clause.match(rule.pattern);
    return {raw,clause,signal,remainder:mask(clause,signal)};
  });
  for (const entry of clauses) {
    if (!entry.signal || uncertain.test(entry.remainder)) continue;
    const scope = rule.sameClause ? [entry] : clauses;
    const context = rule.context.map(pattern=>{
      for (const {raw,clause,remainder} of scope) {
        const match = clause.match(pattern);
        if (match && !uncertain.test(mask(remainder,match))) return originalMatch(raw,clause,match);
      }
    });
    if (context.every(Boolean)) {
      if (requiredSignal) context.push(requiredSignal.signal);
      return {signal:originalMatch(entry.raw,entry.clause,entry.signal),context:context.join(' · ')};
    }
  }
  return null;
}

const firstOrder = /(?:\b(?:this is|it's) (?:our|the) first (?:order|transaction)(?: with you)?\b|\b(?:this|the|our) first order with you\b|\b(?:this is )?our first time (?:working|doing business) with you\b|\b(?:es nuestro primer pedido|c[’']est notre première commande|este é nosso primeiro pedido)\b|首次合作|第一次合作|首单)/i;
const priorOrders = /(?:\b(?:repeat order|returning customer|we have (?:worked with|ordered from) you before)\b|老客户|老买家|复购|返单|不是首单|并非首次合作|非首次合作)/i;
const uncertainFirstOrder = /(?:\b(?:not|never|if|whether)\b[^.;!?\n]{0,20}|不|并非|如果|是否|假设)(?:首次合作|第一次合作|首单|(?:this |the |our )?first order)/i;
const lateNode = /after\s+(?:delivery|shipment)|después (?:de la entrega|del envío)|après (?:la livraison|l.expédition)|após (?:a entrega|o envio)|(?:货到|到货|发货|装船|交货)后/i;

function evaluatePayment(rule, payment, raw) {
  const text = raw.normalize('NFKC').replace(/[\u2010-\u2013]/g,'-');
  const longTerms = payment.split('；').filter(term => {
    const duration = term.match(/\bnet[\s-]*(\d{1,3})\b|(?<!\d)(\d{1,3})\s*(?:天|[- ]days?\b|días\b|jours\b|dias\b)/i);
    return duration && Number(duration[1] ?? duration[2]) >= rule.minimumDays;
  });
  if (!longTerms.length) return null;

  const stage = text.match(firstOrder);
  const explicitStage = stage && !priorOrders.test(text) && !uncertainFirstOrder.test(text);
  const term = longTerms.find(value=>lateNode.test(value));
  // 付款方案存在可选项时，先让业务员确认实际采用的条件。
  const alternatives = payment.split('；').length > 1 && /(?:\b(?:or|alternatively)\b|或者|或可|二选一)/i.test(text);
  const pending = [
    !explicitStage && (priorOrders.test(text)
      ? ['已有合作记录及信用情况','the order and credit history']
      : ['是否首次合作','whether this is the first order']),
    !term && ['账期从发货还是到货起算','whether the payment period starts at shipment or delivery'],
    alternatives && ['最终采用哪种付款方案','which payment option applies']
  ].filter(Boolean);
  if (pending.length) {
    return {
      needsConfirmation:'长账期已识别，请确认'+pending.map(item=>item[0]).join('、')+'。',
      needsConfirmationEn:'Extended payment terms detected. Confirm '+pending.map(item=>item[1]).join('; ')+'.'
    };
  }
  const index = text.indexOf(term);
  const signal = index>=0 ? originalMatch(raw,text,{0:term,index}) : term;
  return {signal, context:originalMatch(raw,text,stage)};
}
