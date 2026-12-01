import {readFileSync} from 'node:fs';
import {clean} from '../F1/clean.js';
import {extract} from '../F2/extract.js';
import {inquiryLanguage} from '../F6/language.js';
import {grade} from '../F5/grade.js';
import {draft} from '../F6/draft.js';
import {allowed} from '../F7/guard.js';

const cases = JSON.parse(readFileSync(new URL('./multilingual-inquiries.json', import.meta.url), 'utf8'));
if (cases.length !== 30 || new Set(cases.map(item=>item.id)).size !== 30) throw Error('Expected 30 unique cases');
for (const language of ['zh','en','es','fr','pt']) {
  if (cases.filter(item=>item.language===language).length !== 6) throw Error('Expected six cases for '+language);
}
let passed = 0;
for (const item of cases) {
  const cleaned = clean(item.text);
  const language = inquiryLanguage(cleaned);
  const fields = extract(cleaned);
  const risk = grade(fields,[],cleaned);
  const actual = {language, quantity:fields.数量 ?? null, country:fields.目的国 ?? null,
    trade:fields.贸易术语 ?? null, payment:fields.付款方式 ?? null, level:risk.level};
  const expected = {language:item.language,...item.expected};
  const errors = Object.keys(expected).filter(key => actual[key] !== expected[key]);
  const encoded = JSON.stringify(item.text);
  if (clean(encoded) !== cleaned || clean(encoded.slice(1,-1)) !== cleaned) errors.push('escaped line breaks');
  const mixed = encoded.slice(1,-1).replace('\\n','\n').replace('\\n\\n','\n\n');
  if (clean(mixed) !== cleaned) errors.push('mixed line breaks');
  const bodyLength = item.language==='zh' ? [...cleaned.matchAll(/\p{Script=Han}/gu)].length : cleaned.split(/\s+/u).length;
  if (cleaned.split(/\n\s*\n/u).length < 3 || bodyLength < (item.language==='zh' ? 200 : 120)) errors.push('body length');
  if (item.privacyChecks.some(value=>!item.text.includes(value) || cleaned.includes(value))) errors.push('redaction');
  if (item.contentsChecks.some(value=>!cleaned.includes(value))) errors.push('retained content');
  if (language === item.language) {
    const reply = draft(fields,risk.hits,language,0);
    if (!allowed(reply,language) || inquiryLanguage(reply) !== language) errors.push('draft');
    if (item.expected.level === 'red' && !risk.hits.some(hit=>hit.id==='PAY-01' && hit.evidence?.url)) errors.push('evidence');
  }
  if (errors.length) console.log(item.id, errors.join(', '));
  else passed++;
}
console.log('PASS '+passed+'/'+cases.length);
if (passed !== cases.length) process.exitCode = 1;
