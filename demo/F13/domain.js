import {findEvidence} from '../F4/evidence.js';

const freeDomains = new Set(['gmail.com','outlook.com','hotmail.com','live.com','msn.com','yahoo.com','qq.com','163.com','126.com']);
const compoundSuffixes = new Set(['co.uk','com.cn','com.au','co.jp','com.br','co.nz','com.sg','co.in','co.za']);

export function buyerDomain(text) {
  const domains = new Set([...text.matchAll(/[\w.+-]+@([\w.-]+\.[a-z]{2,})/gi)].map(item=>item[1].toLowerCase()));
  return domains.size === 1 ? [...domains][0] : undefined;
}

function primaryDomain(value) {
  const domain = value.trim().toLowerCase().replace(/\.$/,'');
  const [label,...suffixParts] = domain.split('.');
  const suffix = suffixParts.join('.');
  if (label.startsWith('xn--') || label.length<5 || label.length>63 ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label) ||
      !(/^[a-z]{2,24}$/.test(suffix) || compoundSuffixes.has(suffix)) ||
      freeDomains.has(domain)) return null;
  return {domain,label,suffix};
}

function adjacentTypo(left, right) {
  if (left===right || Math.abs(left.length-right.length)>1) return false;
  let start = 0;
  while (start<left.length && left[start]===right[start]) start++;
  const a = left.slice(start);
  const b = right.slice(start);
  if (a.length!==b.length) return a.length>b.length ? a.slice(1)===b : a===b.slice(1);
  return a.slice(1)===b.slice(1) ||
    (a[0]===b[1] && a[1]===b[0] && a.slice(2)===b.slice(2));
}

export function compareBuyerDomains(senderDomain, knownDomain) {
  const known = primaryDomain(knownDomain);
  const sender = senderDomain && primaryDomain(senderDomain);
  if (!known || !sender || known.suffix!==sender.suffix || !adjacentTypo(known.label,sender.label)) return null;
  return {signal:sender.domain, context:known.domain};
}

export function domainSignal(raw) {
  const domain = buyerDomain(raw);
  return freeDomains.has(domain) ? [{id:'DOMAIN-01',level:'yellow',signal:domain,
    reason:'检测到免费邮箱后缀，建议向买家确认企业身份。',
    reasonEn:'A free email domain was detected. Confirm the buyer company identity.',
    action:'请买家补充公司全称、官网或企业邮箱以便核实采购身份。',
    actionEn:'Ask the buyer for the company legal name, website, or corporate email to verify identity.',
    evidence:findEvidence('PAY-E04'),
    evidenceList:[findEvidence('PAY-E04'),findEvidence('BUYER-E01')].filter(Boolean)}] : [];
}

export async function checkBusinessDomain(domain, signal) {
  const response = await fetch('/mail-api/domain', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({domain}), signal
  });
  if (!response.ok) throw new Error('Domain check unavailable');
  const {status} = await response.json();
  if (status!=='reachable' && status!=='unreachable' && status!=='unknown') throw new TypeError('Invalid domain check result');
  return status;
}

export function unreachableSignal(domain) {
  return {id:'DOMAIN-02',level:'yellow',signal:domain,
    reason:'企业邮箱域名未能通过网站连通性检查，请进一步核实企业信息。',
    reasonEn:'The company domain did not respond to the website check. Verify the company details.',
    action:'通过独立渠道核实买家公司注册信息、官网地址与联系方式。',
    actionEn:'Independently verify the buyer company registration, website URL, and contact details.',
    evidence:findEvidence('BUYER-E02'),
    evidenceList:[findEvidence('BUYER-E02'),findEvidence('BUYER-E01')].filter(Boolean)};
}
