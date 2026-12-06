import {prepareInquiry} from '../F1/clean.js';
import {marketName} from '../F2/destinations.js';
import {grade} from '../F5/grade.js';

export const sampleId = 'INQ-0213';
export const orderStages = [
  {state:'待确认',label:'已登记',action:'开始备货'},
  {state:'生产中',label:'备货中',action:'备货完成'},
  {state:'待出运',label:'待发货',action:'标记已发货'},
  {state:'已出运',label:'已发货',action:'确认订单完成'},
  {state:'已完成',label:'已完成'},
];
export const followupStages = ['待体检','待回复','报价中','已成交','已完成','已取消'];
export function followupStage(inquiry, quotations = []) {
  const state = inquiry.order?.events.at(-1)?.state;
  if (state==='已完成' || state==='已取消') return state;
  if (inquiry.order) return '已成交';
  if (!inquiry.messages.at(-1)?.review) return '待体检';
  if (quotations.some(row=>row.caseId===inquiry.id)) return '报价中';
  return '待回复';
}

export const marketOptions = ['南非','越南','墨西哥','其他或待确认'];
export const levelLabels = {green:'未发现风险信号', yellow:'补充核实', red:'优先核实'};
export const orderLabel = state=>orderStages.find(step=>step.state===state)?.label ?? state;

export const marketKnowledge = [
  {market:'南非', topic:'进口税费', value:'标准 VAT 15%', title:'南非税务局 · 进口税费', terms:'HS 关税 增值税 VAT 税则',
    url:'https://www.sars.gov.za/customs-and-excise/duties-and-taxes/duties-and-taxes-for-importers/',
    note:'税额按海关计税价值计算，关税按 HS 编码和原产地查表。', checked:'2026-12-05'},
  {market:'南非', topic:'进口准入', value:'受限商品需 ITAC 许可', title:'南非税务局 · 进口办理', terms:'认证 许可 政策 清关',
    url:'https://www.sars.gov.za/customs-and-excise/import-export-and-transit/imports/',
    note:'清关准备商业发票、运输单据。受限商品另附进口许可证。', checked:'2026-12-05'},
  {market:'南非', topic:'结算汇率', title:'南非储备银行 · 历史汇率', terms:'汇率 币种 ZAR',
    url:'https://www.resbank.co.za/en/home/what-we-do/statistics/key-statistics/selected-historical-rates',
    note:'按币种和日期参考历史汇率，结算前核对银行当日报价。', checked:'2026-12-05'},
  {market:'越南', topic:'进口税费', value:'标准 VAT 10%', title:'越南政府 · VAT 减税法令', terms:'HS 关税 税费 VAT',
    url:'https://chinhphu.vn/?classid=1&docid=214310&orggroupid=2&pageid=27160',
    note:'适用减税的原 10% 项目至 2026-12-31 按 8% 征收。关税按 HS 编码和原产地查表。', checked:'2026-12-05'},
  {market:'越南', topic:'进口准入', value:'品类决定许可与检验', title:'美国商务部 · 越南进口要求', terms:'许可 认证 清关 专项检验',
    url:'https://www.trade.gov/country-commercial-guides/vietnam-import-requirements-and-documentation',
    note:'需许可的商品向主管部门申领，按品类提交质量、检疫或食品安全文件。', checked:'2026-12-05'},
  {market:'墨西哥', topic:'进口税费', value:'标准 IVA 16%', title:'墨西哥众议院 · 增值税法', terms:'HS 关税 税费 VAT IVA',
    url:'https://portalhcd.diputados.gob.mx/LeyesBiblio/PortalWeb/Leyes/Vigentes/PDF/77_230421.pdf#page=1',
    note:'标准税率适用于多数进口。关税按税则编码和原产地查表。', checked:'2026-12-05'},
  {market:'墨西哥', topic:'进口准入', value:'NOM 与西语标签', title:'美国商务部 · 墨西哥标签要求', terms:'NOM 标签 认证 清关',
    url:'https://www.trade.gov/country-commercial-guides/mexico-labelingmarking-requirements',
    note:'零售商品按适用 NOM 标准准备西语标签，由当地进口商或责任方办理。', checked:'2026-12-05'},
];

export const marketCurrencies = {南非:'ZAR',越南:'VND',墨西哥:'MXN'};
export const referenceRates = {
  CNY:{rate:6.6583,date:'2026-12-05'}, ZAR:{rate:17.4001,date:'2026-12-05'},
  VND:{rate:26192,date:'2026-12-05'}, MXN:{rate:19.7431,date:'2026-12-05'},
};

export function updateReferenceRates(previous, rows) {
  if (!Array.isArray(rows)) return previous;
  const next = {...previous};
  for (const row of rows) {
    if (row?.base==='USD' && Object.hasOwn(next,row.quote) && Number.isFinite(row.rate) && row.rate>0 &&
        typeof row.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.date>=next[row.quote].date) {
      next[row.quote] = {rate:row.rate,date:row.date};
    }
  }
  return next;
}

export function searchKnowledge(market, query) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return marketKnowledge.filter(item=>item.market===market && terms.every(term=>
    `${item.topic} ${item.title} ${item.terms} ${item.note}`.toLowerCase().includes(term)));
}

function previewCase() {
  const opening = 'Hello, we are a distributor in South Africa. This is our first order with you. We need 800 pcs of portable solar lanterns, CIF Cape Town. Please send your quotation and lead time.';
  const messages = [
    ['首次询价','发货前付款',opening+'\n\nPayment before shipment.','09:12'],
    ['买家补充付款条件','到货后 60 天付款','Please revise the payment terms. We request 60-day payment terms after delivery.','10:47'],
  ].map(([title,payment,text,time],index)=>{
    const fields = {目的国:'South Africa',目的港:'Cape Town',品类:'portable solar lanterns',买家身份:'distributor',数量:'800',贸易术语:'CIF',付款方式:payment};
    const combined = index===0 ? text : `${opening}\n\n${text}`;
    const review = reviewSnapshot({fields,...grade(fields,[],combined)});
    return {id:`sample-${index}`,title,text,at:`2026-12-04T${time}:00+08:00`,review};
  });
  return {id:sampleId,title:'便携式太阳能灯',market:'南非',sourceId:null,messages,quotes:[],order:null,sample:true};
}

export function reviewSnapshot(review) {
  return {
    level:review.level,
    fields:Object.fromEntries(Object.entries(review.fields).filter(([,value])=>typeof value==='string' && value.trim())),
    ...(review.unverifiedFields?.length && {unverifiedFields:review.unverifiedFields}),
    ...(review.extractionSource==='rule' && {extractionSource:'rule'}),
    hits:review.hits.map(({id,version,signal,reason,evidenceList})=>({id,version,signal,reason,
      ...(evidenceList?.length && {evidence:evidenceList.filter(Boolean).map(({title,url,editedOn})=>({title,url,editedOn}))})})),
  };
}

export function inquiryPrefill(intake) {
  const fields = intake?.review?.fields;
  const subject = intake?.subject?.trim();
  const name = subject || fields?.品类;
  return {
    title:name ? prepareInquiry(name).text.replace(/\s+/g,' ').trim().slice(0,80) : '',
    market:fields?.目的国 ? marketName(fields.目的国).slice(0,80) : '',
  };
}

function messageIds(value) {
  return [...(value ?? '').matchAll(/<([^<>\s]{1,320})>/g)].map(match=>match[1].toLowerCase()).slice(-32);
}

async function fingerprint(value) {
  if (!value) return null;
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export async function identifyMessage(source) {
  if (!source?.provider || !source.mailbox || !source.uid) return null;
  const prefix = `${source.provider}\n${String(source.mailbox).trim().toLowerCase()}`;
  const sender = source.provider==='whatsapp' ? source.phone : source.from?.match(/<([^<>]+)>/)?.[1] ?? source.from;
  const subject = source.subject?.replace(/^(?:(?:re|fw|fwd|回复|转发)\s*[:：]\s*)+/i,'').trim().toLowerCase();
  const [scope,uid,thread,messageId,buyer,topic,refs] = await Promise.all([
    fingerprint(prefix),fingerprint(String(source.uid)),fingerprint(source.threadId),
    fingerprint(messageIds(source.messageId)[0]),fingerprint(sender?.trim().toLowerCase()),fingerprint(subject),
    Promise.all(messageIds(`${source.inReplyTo ?? ''} ${source.references ?? ''}`).map(fingerprint)),
  ]);
  const receivedAt = Number.isFinite(source.receivedAt) ? source.receivedAt : Date.parse(source.date);
  return {scope,uid,thread,messageId,buyer,topic,refs,receivedAt:Math.abs(receivedAt)<=8.64e15 ? receivedAt : null};
}

function duplicateOrigin(a,b) {
  return a.scope===b.scope && (a.uid===b.uid || (a.messageId && a.messageId===b.messageId && a.buyer && a.buyer===b.buyer));
}

function sameThread(a,b) {
  return (a.thread && a.thread===b.thread) || (a.messageId && b.refs.includes(a.messageId)) || (b.messageId && a.refs.includes(b.messageId));
}

function fieldConflict(previous,current) {
  const oldCountry = previous?.目的国;
  const newCountry = current?.目的国;
  if (oldCountry && newCountry && marketName(oldCountry)!==marketName(newCountry)) return '目的市场发生变化';
  const oldProduct = previous?.品类?.normalize('NFKC').toLowerCase();
  const newProduct = current?.品类?.normalize('NFKC').toLowerCase();
  if (oldProduct && newProduct && !oldProduct.includes(newProduct) && !newProduct.includes(oldProduct)) return '商品品类发生变化';
  return null;
}

export function matchInquiry(cases,intake) {
  const origin = intake?.origin;
  if (!origin) return null;
  const available = cases.filter(item=>!item.sample && item.messages.every(message=>!message.origin || message.origin.scope===origin.scope));
  const duplicate = available.find(item=>item.messages.some(message=>message.origin && duplicateOrigin(message.origin,origin)));
  if (duplicate) return {kind:'duplicate',caseId:duplicate.id,reason:'这条来信已经保存'};
  const threads = available.filter(item=>item.messages.some(message=>message.origin && sameThread(message.origin,origin)));
  if (threads.length>1) return {kind:'uncertain',reason:'同一邮件线程关联了多张询单，请确认归属',candidates:threads};
  if (threads.length===1) {
    const item = threads[0];
    const previous = item.messages.findLast(message=>message.review)?.review?.fields;
    const buyers = item.messages.filter(message=>message.origin?.buyer && sameThread(message.origin,origin));
    const changedBuyer = origin.buyer && buyers.length && buyers.every(message=>message.origin.buyer!==origin.buyer);
    const conflict = changedBuyer ? '发件人发生变化' : fieldConflict(previous,intake.review?.fields);
    return {kind:conflict ? 'uncertain' : 'same',reason:conflict ? `同一邮件线程，${conflict}，请确认归属` : '邮件线程一致，建议保存到原询单',candidates:threads};
  }
  const related = available.filter(item=>item.messages.some(({origin:previous})=>previous?.buyer && previous.buyer===origin.buyer &&
    (!previous.topic || !origin.topic || previous.topic===origin.topic)));
  if (related.length) return {kind:'uncertain',reason:'找到相似来信，请确认是否属于同一笔采购',candidates:related};
  return {kind:'new',reason:'建议新建询单',candidates:[]};
}

export function createInquiry({title,market,sourceId}, intake) {
  const clean = prepareInquiry(title).text.trim();
  const destination = prepareInquiry(market).text.trim();
  if (!clean || clean.length>80 || destination.length>80) throw new Error('请填写有效的询单名称和市场。');
  const item = {id:'INQ-'+crypto.randomUUID().slice(0,8).toUpperCase(),title:clean,market:destination || marketOptions.at(-1),sourceId:sourceId || null,
    messages:[], quotes:[], order:null, sample:false};
  if (!intake) return item;
  if (intake.text.length<20 || intake.text.length>5000) throw new Error('清洗后的消息需要 20 到 5000 个字符。');
  const review = intake.review ? reviewSnapshot(intake.review) : null;
  return {...item,sample:intake.sample===true,messages:[inquiryMessage(item,intake.text,review,intake.origin)]};
}

function inquiryMessage(inquiry,text,review,origin) {
  const at = new Date(origin?.receivedAt ?? Date.now());
  return {id:crypto.randomUUID(),title:inquiry.messages.length ? '补充消息' : '首次消息',text,at:at.toISOString(),review,...(origin && {origin})};
}

export function appendMessage(inquiry, raw) {
  const text = prepareInquiry(raw).text.trim();
  if (text.length<20 || text.length>5000) throw new Error('清洗后的消息需要 20 到 5000 个字符。');
  if (inquiry.messages.some(message=>message.text===text)) throw new Error('此消息已在询单时间线中。');
  const message = inquiryMessage(inquiry,text,null);
  return {...inquiry,messages:[...inquiry.messages,message]};
}

export function associateMessage(record,caseId,intake) {
  const item = record.cases.find(entry=>entry.id===caseId);
  if (!item || item.sample) throw new Error('请选择已有的业务询单。');
  if (!intake.origin) throw new Error('未取得来信来源，请重新选择邮件。');
  const suggestion = matchInquiry(record.cases,intake);
  if (suggestion.kind==='duplicate') throw new Error('这条来信已经保存，请打开已有询单。');
  if (item.messages.some(message=>message.origin && message.origin.scope!==intake.origin.scope)) {
    throw new Error('请选择同一收件通道及账号下的询单。');
  }
  if (intake.text.length<20 || intake.text.length>5000) throw new Error('清洗后的消息需要 20 到 5000 个字符。');
  const suggested = suggestion.candidates?.some(entry=>entry.id===caseId);
  const message = {...inquiryMessage(item,intake.text,null,intake.origin),
    association:{reason:suggested ? suggestion.reason : '手动指定所属询单',at:new Date().toISOString()}};
  const {receivedAt} = intake.origin;
  const position = receivedAt===null ? -1 : item.messages.findIndex(entry=>Number.isFinite(entry.origin?.receivedAt) && entry.origin.receivedAt>receivedAt);
  const messages = [...item.messages];
  messages.splice(position<0 ? messages.length : position,0,message);
  const reviewFrom = messages.indexOf(message);
  return {...record,cases:record.cases.map(entry=>entry.id===caseId ? {...item,messages:messages.map((saved,index)=>
    ({...saved,title:index===0 ? '首次消息' : '补充消息',review:index>=reviewFrom ? null : saved.review}))} : entry)};
}

export function reviewContext(inquiry, messageId) {
  const index = inquiry.messages.findIndex(item=>item.id===messageId);
  if (index===-1) return null;
  const current = inquiry.messages[index];
  const prefix = `Latest message:\n${current.text}\n\nEarlier messages for context:\n`;
  let remaining = 5000-prefix.length;
  const recent = [];
  for (let cursor=index-1; cursor>=0; cursor--) {
    const text = inquiry.messages[cursor].text;
    const length = text.length+(recent.length ? 2 : 0);
    if (length>remaining) break;
    recent.push(text);
    remaining -= length;
  }
  return {text:recent.length ? prefix+recent.reverse().join('\n\n') : current.text,latest:current.text,omitted:index-recent.length};
}

export function bodyThrough(inquiry, messageId) {
  return reviewContext(inquiry,messageId)?.text ?? '';
}

export function attachReview(inquiry, messageId, snapshot, expectedBody) {
  if (!expectedBody || bodyThrough(inquiry,messageId)!==expectedBody) throw new Error('消息已变动，请重新载入该版本后体检。');
  return {...inquiry,messages:inquiry.messages.map(message=>message.id===messageId ? {...message,review:snapshot} : message)};
}

export function confirmRiskReview(inquiry, messageId, review) {
  const latest = inquiry.messages.at(-1);
  if (latest?.id!==messageId || review?.level!=='red' || latest.review?.checkedAt ||
      JSON.stringify(latest.review)!==JSON.stringify(review)) throw new Error('体检结果已变动，请重新打开最新消息。');
  return {...inquiry,messages:[...inquiry.messages.slice(0,-1),{...latest,review:{...latest.review,checkedAt:new Date().toISOString()}}]};
}

export function detachMessage(inquiry, messageId) {
  const index = inquiry.messages.findIndex(message=>message.id===messageId);
  if (index===-1) throw new Error('这条消息已经移出询单。');
  const remaining = inquiry.messages.filter(message=>message.id!==messageId)
    .map((message,position)=>position>=index ? {...message,title:position===0 ? '首次消息' : '补充消息',review:null} : message);
  return {...inquiry,messages:remaining};
}

function orderDetails({reference,shipBy}) {
  const orderReference = reference.trim();
  if (orderReference.length>60) throw new Error('订单编号最多 60 个字符。');
  if (shipBy) {
    const date = new Date(shipBy+'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(shipBy) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==shipBy) {
      throw new Error('请填写有效的预计发货日期。');
    }
  }
  return {reference:orderReference,shipBy};
}

export function beginOrder(inquiry,details) {
  if (inquiry.order) throw new Error('该询单已有订单记录。');
  return {...inquiry,order:{...orderDetails(details),events:[{state:orderStages[0].state,at:new Date().toISOString()}]}};
}

export function editOrderDetails(inquiry,expected,details) {
  const order = inquiry.order;
  if (!order || ['已取消','已完成'].includes(order.events.at(-1).state)) throw new Error('该订单的进度已结束。');
  if (order.reference!==expected.reference || order.shipBy!==expected.shipBy) throw new Error('订单信息已更新，请重新打开编辑。');
  return {...inquiry,order:{...order,...orderDetails(details)}};
}

export function advanceOrder(inquiry, previous, next) {
  const current = inquiry.order?.events.at(-1).state;
  const index = orderStages.findIndex(step=>step.state===current);
  if (index<0 || previous!==current || !orderStages[index+1] || (next!=='已取消' && next!==orderStages[index+1].state)) {
    throw new Error('订单进度已变化，请重新查看。');
  }
  return {...inquiry,order:{...inquiry.order,events:[...inquiry.order.events,{state:next,at:new Date().toISOString()}]}};
}

let database;
function openDatabase() {
  if (!database) {
    database = new Promise((resolve,reject)=>{
      const request = indexedDB.open('inquiry-desk-local',1);
      request.onupgradeneeded = ()=>request.result.createObjectStore('workspace');
      request.onsuccess = ()=>resolve(request.result);
      request.onerror = ()=>reject(request.error);
      request.onblocked = ()=>reject(new Error('另一个窗口正在使用旧版工作区。'));
    }).catch(error=>{database = null; throw error;});
  }
  return database;
}

// One transaction covers the read and update, including when the same workspace is open in two tabs.
export async function workspaceRecord(update) {
  const db = await openDatabase();
  return new Promise((resolve,reject)=>{
    const transaction = db.transaction('workspace',update ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('workspace');
    const request = store.get('local');
    let result;
    request.onsuccess = ()=>{
      const current = request.result ?? {cases:[previewCase()],content:[]};
      try {
        result = update ? update(current) : current;
        if (update) store.put(result,'local');
      } catch (error) {
        reject(error);
        transaction.abort();
      }
    };
    transaction.oncomplete = ()=>resolve(result);
    transaction.onabort = ()=>reject(transaction.error ?? new Error('工作区保存已中断。'));
    transaction.onerror = ()=>reject(transaction.error ?? new Error('无法保存工作区，请检查浏览器存储。'));
  });
}
