import {inquiryLanguage} from '../F6/language.js';

const unsafeLink = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bmailto:|\bwww[.．]|(?:[\p{L}\d-]+[.．])+[a-z]{2,24}\b)/iu;
const price = /[¥￥$€£]|\b(?:USD|CNY|RMB|EUR|GBP|BRL)\b|(?:\d(?:[\s.,]\d+)*\s*)(?:dollars?|euros?|reais)\b|\d\s*(?:元|美元|人民币|欧元|英镑)|(?:\b(?:unit price|total price|selling price|prix unitaire|precio unitario|preço unitário)|单价|总价|报价)\s*[:=：]?\s*(?:is |est |es |é |为|是)?\s*\d/iu;
const promise = /\b(?:guarantee[ds]?|scamm?(?:er|ing)?|fraud(?:ulent|ster)?|fraude|estafa|arnaque|golpe|garantizamos|garantimos|garantissons)\b|(?:100\s*[%％]|百分之百)|保证|担保|诈骗|违法|骗子/iu;

export const hasExternalLink = text=>unsafeLink.test(text);

export function draftIssue(text, lang) {
  const normalized = text.normalize('NFKC');
  if (!normalized.trim()) return 'draftBlank';
  if (hasExternalLink(normalized)) return 'draftLink';
  if (price.test(normalized)) return 'draftPrice';
  if (promise.test(normalized)) return 'draftPromise';
  const languageMatches = ['es','fr','pt'].includes(lang) ? inquiryLanguage(text)===lang
    : lang==='zh' ? /\p{Script=Han}/u.test(text) : lang==='en' && (text.match(/[a-z]/gi)?.length ?? 0) >= text.length * .3;
  return languageMatches ? null : 'draftLanguageMismatch';
}

export function allowed(text, lang) {
  return draftIssue(text,lang)===null;
}
