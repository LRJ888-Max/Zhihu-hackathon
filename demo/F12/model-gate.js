import {readFileSync} from 'node:fs';
import {clean} from '../F1/clean.js';
import {fieldValues} from '../F2/extract.js';
import {extractModelDetails, selectModelDrafts} from '../F2/model-client.js';
import {grade} from '../F5/grade.js';
import {draft} from '../F6/draft.js';
import {allowed} from '../F7/guard.js';

const cases = JSON.parse(readFileSync(new URL('./multilingual-inquiries.json',import.meta.url),'utf8'));
const serverPort = Number(process.env.KANSHAN_BACKEND_PORT || 8778);
const webPort = Number(process.env.KANSHAN_WEB_PORT || 8777);
const sameOrigin = process.argv.includes('--same-origin');
const modelEndpoint = sameOrigin
  ? 'http://127.0.0.1:'+webPort+'/mail-api/model'
  : 'http://127.0.0.1:'+serverPort+'/model';
const keys = {quantity:'数量',country:'目的国',trade:'贸易术语',payment:'付款方式'};
const compared = Object.keys(keys);
const stats = Object.fromEntries(compared.map(key=>[key,0]));
const timings = [];
let parsed = 0;
let polished = 0;
let replyPass = 0;
let maxCalls = 0;
let calls = 0;
const selectedByLanguage = {};

function compareKey(value, field) {
  const text = (value ?? '').normalize('NFKC').trim().toLowerCase();
  if (field==='quantity') return text.replace(/[ ,]/g,'');
  if (field==='payment' && /\p{Script=Han}/u.test(text)) return text.replace(/\s+/gu,'');
  return text;
}

async function request(payload) {
  calls++;
  const response = await fetch(modelEndpoint,{
    method:'POST',headers:{Origin:'http://127.0.0.1:'+webPort,'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(14500)
  });
  const result = await response.json();
  if (result.status==='invalid') throw new TypeError('Invalid model output');
  if (result.status!=='ok') throw new Error('Model unavailable');
  return result.output;
}

for (const item of cases) {
  calls = 0;
  const text = clean(item.text);
  const start = performance.now();
  let model;
  try {
    model = await extractModelDetails(text,request);
  } catch {
    model = null;
  }
  if (!model) {
    const ms = Math.round(performance.now()-start);
    timings.push(ms);
    maxCalls = Math.max(maxCalls,calls);
    console.log(item.id,item.language,'modelExtracted=false','calls='+calls,'ms='+ms);
    continue;
  }
  parsed++;
  const fields = fieldValues(model.details);
  const {hits} = grade(fields,[],text);
  for (const field of compared) {
    const actual = fields[keys[field]] ?? null;
    if (compareKey(actual,field)===compareKey(item.expected[field],field)) stats[field]++;
    else console.log(item.id,item.language,field,JSON.stringify({expected:item.expected[field],actual}));
  }
  let reply;
  if (model.attempts===1) {
    try {
      reply = (await selectModelDrafts(fields,hits,item.language,request,model.details))[item.language];
    } catch {
      reply = undefined;
    }
  }
  if (reply) {
    polished++;
    selectedByLanguage[item.language] = (selectedByLanguage[item.language] || 0)+1;
  }
  if (allowed(reply ?? draft(fields,hits,item.language,0,model.details),item.language)) replyPass++;
  const ms = Math.round(performance.now()-start);
  timings.push(ms);
  maxCalls = Math.max(maxCalls,calls);
  console.log(item.id,item.language,'modelExtracted='+Boolean(model),'modelPolished='+Boolean(reply),'calls='+calls,'ms='+ms);
}

timings.sort((a,b)=>a-b);
console.log(JSON.stringify({caseCount:cases.length, parsed, polished, replyPass, stats, selectedByLanguage, maxCalls,
  p95Ms:timings[Math.ceil(.95*timings.length)-1], maxMs:timings.at(-1)}));
if (parsed!==cases.length || replyPass!==cases.length || maxCalls>2 ||
    Object.values(stats).some(value=>value<cases.length*.9)) process.exitCode=1;
