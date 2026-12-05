import {extractWithModel} from './extract.js';
import {draft} from '../F6/draft.js';
import {allowed} from '../F7/guard.js';
import styles from '../F6/style.json' with {type:'json'};

class ModelUnavailable extends Error {}

async function requestModel(payload, signal) {
  let response;
  try {
    response = await fetch('/mail-api/model', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(payload), signal
    });
  } catch {
    throw new ModelUnavailable();
  }
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new ModelUnavailable();
  }
  const result = await response.json();
  if (result.status === 'invalid') throw new TypeError('Invalid model output');
  if (result.status !== 'ok' || typeof result.output !== 'string') throw new ModelUnavailable();
  return result.output;
}

export async function extractModelDetails(text, request) {
  let best;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const unverifiedFields = [];
      const details = await extractWithModel(text,({text:cleaned})=>request({operation:'extract',text:cleaned}),unverifiedFields);
      if (!unverifiedFields.length) return {details, attempts:attempt};
      if (Object.values(details).some(detail=>detail.status!=='missing') &&
          (!best || unverifiedFields.length<best.unverifiedFields.length)) best = {details,unverifiedFields};
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof SyntaxError || error instanceof ModelUnavailable)) throw error;
    }
  }
  return best ? {...best,attempts:2} : null;
}

function checkedDraft(sentences, template, lang) {
  if (!sentences || typeof sentences !== 'object' ||
      Object.keys(sentences).length!==2 ||
      typeof sentences.opening !== 'string' || typeof sentences.closing !== 'string') return null;
  const {opening,closing} = sentences;
  if (!styles[lang].opening.includes(opening) || !styles[lang].closing.includes(closing)) return null;
  const expected = template.split('\n\n');
  const reply = [opening,...expected.slice(1,-1),closing].join('\n\n');
  return reply!==template && allowed(reply,lang) ? reply : null;
}

export async function selectModelDrafts(fields, hits, language, request, details) {
  const templates = Object.fromEntries([...new Set(['zh','en',language])].map(lang=>[lang,draft(fields,hits,lang,0,details)]));
  try {
    const result = JSON.parse(await request({operation:'draft',drafts:templates}));
    if (!result || typeof result !== 'object' || Array.isArray(result) ||
        Object.keys(result).length!==Object.keys(templates).length ||
        !Object.keys(result).every(lang=>Object.hasOwn(templates,lang))) return {};
    return Object.fromEntries(Object.entries(result).flatMap(([lang,sentences])=>{
      const text = checkedDraft(sentences,templates[lang],lang);
      return text ? [[lang,text]] : [];
    }));
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof SyntaxError || error instanceof ModelUnavailable)) throw error;
    return {};
  }
}

export function modelRequest(signal) {
  return payload=>requestModel(payload,AbortSignal.any([signal,AbortSignal.timeout(20500)]));
}
