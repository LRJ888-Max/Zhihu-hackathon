import {fields, extractRuleDetails} from './rules.js';
import {canonicalDestination} from './destinations.js';
import {clean} from '../F1/clean.js';
import {hasExternalLink} from '../F7/guard.js';
import {inquiryLanguage} from '../F6/language.js';

export {extractRuleDetails};
export const quotedFields = ['目的国','数量','贸易术语','付款方式'];

export function fieldValues(details) {
  return Object.fromEntries(Object.entries(details).map(([field, detail]) =>
    [field, detail.value === null ? undefined : detail.value]));
}

export function extract(text) {
  return fieldValues(extractRuleDetails(text));
}

function validateModelFields(input, allowPartial) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      (allowPartial ? !fields.some(field=>Object.hasOwn(data,field)) :
        Object.keys(data).length !== fields.length || !fields.every(field=>Object.hasOwn(data,field)))) {
    throw new TypeError('模型抽取必须返回且仅返回十个规定字段');
  }
  return data;
}

function checkedValue(input, field, locale) {
  if (input !== null && (typeof input !== 'string' || !input.trim() || input.length > 500 ||
      hasExternalLink(input.normalize('NFKC')))) throw new TypeError('模型字段无效：'+field);
  return cleanModelValue(input,field,locale);
}

const unknownValue = /^(?:未指定|未知|不确定|不明|未提供|没有提供|未确定|待定|不适用|无|无信息|空|none|unknown|unspecified|not (?:specified|stated|provided|set|applicable|available)|n\/a|null|indefinido|non précisé|não informado)[。.]?$/iu;
const tradeCode = /^(?:EXW|FCA|CPT|CIP|DAP|DPU|DDP|FAS|FOB|CFR|CIF)$/iu;
const collapse = text=>text.normalize('NFKC').replace(/\s+/gu,' ').trim();

function cleanModelValue(value, field, locale) {
  const proposed = value?.normalize('NFKC').trim();
  if (!proposed || unknownValue.test(proposed)) return null;
  if (field === '目的国' || field === '目的港') return canonicalDestination(field,proposed);
  if (field === '贸易术语') return tradeCode.test(proposed) ? proposed.toUpperCase() : null;
  if (field === '付款方式' && tradeCode.test(proposed)) return null;
  if (field !== '数量' || /^\d+$/.test(proposed)) return proposed;
  const grouped = ['es','fr','pt'].includes(locale) ? /^\d{1,3}(?:[ ,.]\d{3})+$/ : /^\d{1,3}(?:[ ,]\d{3})+$/;
  return grouped.test(proposed) ? proposed.replace(/[ ,.]/g,'') : null;
}

function quotedDetail(item, field, text, locale) {
  const invalid = () => new TypeError('模型字段或原句无效：'+field);
  if (!item || typeof item !== 'object' || Object.keys(item).length!==4 ||
      !['status','value','quotes','options'].every(key=>Object.hasOwn(item,key))) throw invalid();
  const {status, value:rawValue, quotes, options:rawOptions} = item;
  if (!Array.isArray(quotes) || quotes.length>3 ||
      !quotes.every(quote=>typeof quote==='string' && quote.trim() && quote.length<=400 && text.includes(quote)) ||
      !Array.isArray(rawOptions) || rawOptions.length>5) throw invalid();
  const value = checkedValue(rawValue,field,locale);
  const options = rawOptions.map(option=>checkedValue(option,field,locale));
  if (status==='missing' && rawValue===null && !quotes.length && !options.length) {
    return {value:null, source:null, confidence:null, status};
  }
  const extracted = status==='extracted' && value!==null && !options.length;
  const ambiguous = status==='ambiguous' && rawValue===null && options.length>=2 &&
    options.every(Boolean) && new Set(options.map(option=>option.toLowerCase())).size===options.length;
  if ((!extracted && !ambiguous) || !quotes.length) throw invalid();

  // Compare fields that have a literal representation. Country values can be translated or normalized.
  const values = extracted ? [value] : options;
  const fragments = quotes.map(quote=>quote.normalize('NFKC'));
  if (field==='付款方式' && !values.every(term=>quotes.some(quote=>collapse(quote).includes(collapse(term))))) throw invalid();
  if (field==='贸易术语' && !values.every(term=>fragments.some(quote=>new RegExp('\\b'+term+'\\b','i').test(quote)))) throw invalid();
  if (field==='数量' && !values.every(quantity=>fragments.some(quote=>
    [...quote.matchAll(/\d{1,3}(?:[ ,.]\d{3})+(?!\d)|\d+/g)].some(([number])=>cleanModelValue(number,field,locale)===quantity)))) throw invalid();
  return {value, source:'model', confidence:'unverified', status, quotes, options};
}

export async function extractWithModel(text, callModel, unverifiedFields) {
  const cleanedText = clean(text);
  const locale = inquiryLanguage(cleanedText);
  const model = validateModelFields(await callModel({text:cleanedText}),Boolean(unverifiedFields));
  return Object.fromEntries(fields.map(field => {
    try {
      if (quotedFields.includes(field)) return [field, quotedDetail(model[field],field,cleanedText,locale)];
      const value = checkedValue(model[field],field,locale);
      if (value!==null) return [field,{value, source:'model', confidence:'unverified', status:'extracted'}];
    } catch (error) {
      if (!unverifiedFields || !(error instanceof TypeError)) throw error;
      unverifiedFields.push(field);
    }
    return [field,{value:null, source:null, confidence:null, status:'missing'}];
  }));
}
