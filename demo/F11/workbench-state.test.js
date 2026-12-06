import assert from 'node:assert/strict';
import test from 'node:test';
import {advanceOrder, appendMessage, associateMessage, attachReview, beginOrder, bodyThrough, confirmRiskReview,
  createInquiry, detachMessage, editOrderDetails, identifyMessage, inquiryPrefill, matchInquiry,
  marketCurrencies, orderLabel, referenceRates, reviewContext, searchKnowledge, updateReferenceRates, followupStage} from './workbench-state.js';
import {grade} from '../F5/grade.js';

test('跟进阶段优先展示新来信和实际订单状态，报价记录不掩盖待体检', ()=>{
  const inquiry={id:'case-a',messages:[]};
  const quotes=[{caseId:'case-a'}];
  assert.equal(followupStage(inquiry,quotes),'待体检');
  const reviewed={...inquiry,messages:[{review:{level:'green'}}]};
  assert.equal(followupStage(reviewed),'待回复');
  assert.equal(followupStage(reviewed,[{caseId:'case-b'}]),'待回复');
  assert.equal(followupStage(reviewed,quotes),'报价中');
  assert.equal(followupStage({...reviewed,messages:[...reviewed.messages,{text:'New terms'}]},quotes),'待体检');
  for (const [state,expected] of [['待确认','已成交'],['生产中','已成交'],['已完成','已完成'],['已取消','已取消']]) {
    assert.equal(followupStage({...reviewed,order:{events:[{state}]}},quotes),expected);
  }
});

test('新建询单优先带入邮件主题，并使用识别的目的市场', ()=>{
  const review = {level:'green',fields:{目的国:'Spain',品类:'valve boxes'},hits:[]};
  const intake = {subject:'RFQ: valve boxes',text:'Please quote 300 valve boxes for delivery to Spain.',review};
  assert.deepEqual(inquiryPrefill(intake),{title:'RFQ: valve boxes',market:'西班牙'});
  assert.deepEqual(inquiryPrefill({review}),{title:'valve boxes',market:'西班牙'});
  assert.deepEqual(inquiryPrefill({subject:'Waiting for review'}),{title:'Waiting for review',market:''});
  assert.deepEqual(inquiryPrefill(null),{title:'',market:''});
  const item = createInquiry({title:'阀门箱试单',market:'西班牙'},intake);
  assert.equal(item.title,'阀门箱试单');
  assert.equal(item.market,'西班牙');
  assert.equal(item.messages[0].text,intake.text);
  assert.deepEqual(item.messages[0].review,review);
  const manual = createInquiry({title:'人工新建',market:''});
  assert.equal(manual.market,'其他或待确认');
  assert.equal(manual.messages.length,0);
});

test('同一询单追加消息、保存多轮结果和拆分后失效', ()=>{
  let item = createInquiry({title:'太阳能灯试订单',market:'南非'});
  const first = 'This is our first order. Please quote 800 pcs. Payment before shipment. Contact: buyer@example.test';
  item = appendMessage(item,first);
  assert.doesNotMatch(item.messages[0].text,/buyer@example\.test/);
  assert.throws(()=>appendMessage(item,first),/已在询单/);
  item = appendMessage(item,'Please revise to payment 60 days after delivery.');
  const [initial,latest] = item.messages;
  const firstResult = {level:'green',fields:{付款方式:'Payment before shipment'},hits:[]};
  const latestResult = {level:'red',fields:{付款方式:'60 days after delivery'},hits:[]};
  item = attachReview(item,initial.id,firstResult,bodyThrough(item,initial.id));
  const context = bodyThrough(item,latest.id);
  assert.ok(context.indexOf('60 days')<context.indexOf('Payment before shipment'));
  item = attachReview(item,latest.id,latestResult,context);
  assert.deepEqual(item.messages.map(message=>message.review.level),['green','red']);
  item = detachMessage(item,initial.id);
  assert.equal(item.messages[0].title,'首次消息');
  assert.equal(item.messages[0].review,null);
  assert.throws(()=>attachReview(item,latest.id,latestResult,context),/消息已变动/);
});

test('长询单可复检并归档，完整保留本轮和放得下的最近历史', ()=>{
  let item = createInquiry({title:'连续补充的询单',market:'南非'});
  for (const text of ['Earlier requirement. '.repeat(125),'Recent detail. '.repeat(25),'Latest requirement. '.repeat(129)]) {
    item = appendMessage(item,text);
  }
  const [old,recent,latest] = item.messages;
  const snapshot = {level:'yellow',fields:{},hits:[]};
  const context = reviewContext(item,latest.id);
  assert.ok(context.text.length<=5000);
  assert.equal(context.omitted,1);
  assert.ok(context.text.includes(latest.text) && context.text.includes(recent.text));
  assert.ok(!context.text.includes(old.text));
  assert.deepEqual(attachReview(item,latest.id,snapshot,context.text).messages.at(-1).review,snapshot);
  assert.throws(()=>attachReview(detachMessage(item,recent.id),latest.id,snapshot,context.text),/消息已变动/);
  item = appendMessage(item,'X'.repeat(5000));
  assert.deepEqual(reviewContext(item,item.messages.at(-1).id),{text:'X'.repeat(5000),latest:'X'.repeat(5000),omitted:3});
});

test('撤回催发货并要求到账后发货时，旧付款凭证不再触发当前风险', ()=>{
  const earlier = 'Payment by EFT. Attached is our POP, please ship the order immediately.';
  const gradeLatest = latest=>{
    const item = {messages:[{id:'first',text:earlier},{id:'latest',text:latest}]};
    const context = reviewContext(item,'latest');
    return grade({付款方式:'EFT'},[],context.text,null,context.latest).hits.map(hit=>hit.id);
  };
  assert.ok(!gradeLatest('Please disregard our previous request to ship. Do not release the order until your bank independently confirms the funds have cleared.').includes('PAY-02'));
  assert.ok(!gradeLatest('请撤回之前的催发货请求。请确认货款实际到账后再发货。').includes('PAY-02'));
  assert.ok(gradeLatest('Please confirm the order quantity.').includes('PAY-02'));
  assert.ok(gradeLatest('Please disregard our previous request to ship. Please ship only after the payment confirmation is received.').includes('PAY-02'));
  assert.ok(gradeLatest('Please disregard the previous shipping request. Our bank receipt is attached. Ship the order immediately.').includes('PAY-02'));
});

test('直接登记订单、修改跟进信息并按顺序推进', ()=>{
  let item = createInquiry({title:'灯具',market:'南非'});
  const details = {reference:' PO-18 ',shipBy:'2026-12-20'};
  assert.throws(()=>beginOrder(item,{...details,shipBy:'2026-02-30'}),/发货日期/);
  item = beginOrder(item,details);
  assert.equal(item.order.reference,'PO-18');
  assert.equal(orderLabel(item.order.events[0].state),'已登记');
  assert.throws(()=>beginOrder(item,details),/已有订单/);
  const original = item.order;
  item = editOrderDetails(item,original,{reference:'PO-19',shipBy:'2026-12-22'});
  assert.throws(()=>editOrderDetails(item,original,details),/订单信息已更新/);
  assert.throws(()=>advanceOrder(item,'待确认','已出运'),/订单进度/);
  item = advanceOrder(item,'待确认','生产中');
  assert.equal(item.order.events.at(-1).state,'生产中');
  assert.throws(()=>advanceOrder(item,'待确认','生产中'),/订单进度/);
  for (const [previous,next] of [['生产中','待出运'],['待出运','已出运'],['已出运','已完成']]) {
    item = advanceOrder(item,previous,next);
  }
  assert.equal(item.order.events.length,5);
  assert.throws(()=>advanceOrder(item,'已完成','已取消'),/订单进度/);
});

test('旧版订单保留原关联且可以继续跟进', ()=>{
  const before = {order:{quoteId:'quote-v1',events:[{state:'待出运',at:'2026-12-04T02:00:00Z'}]},
    quotes:[{id:'quote-v1',total:745600}]};
  const after = advanceOrder(before,'待出运','已出运');
  assert.equal(after.order.quoteId,'quote-v1');
  assert.equal(after.quotes,before.quotes);
  assert.equal(orderLabel(after.order.events.at(-1).state),'已发货');
});

test('地区检索先过滤市场', ()=>{
  assert.equal(searchKnowledge('南非','HS').length,1);
  assert.ok(searchKnowledge('越南','关税').every(item=>item.market==='越南'));
  assert.equal(searchKnowledge('墨西哥','HS')[0].value,'标准 IVA 16%');
  for (const [market,currency] of Object.entries(marketCurrencies)) {
    const topics = new Set(searchKnowledge(market,'').filter(item=>item.value).map(item=>item.topic));
    assert.deepEqual([...topics],['进口税费','进口准入']);
    assert.ok(referenceRates[currency].rate>0);
  }
  assert.deepEqual(searchKnowledge('其他或待确认','HS'),[]);
});

test('汇率只接收匹配的美元币对并保留有效快照', ()=>{
  const rows = [
    {base:'USD',quote:'ZAR',date:'2026-12-07',rate:17.5},
    {base:'USD',quote:'ZAR',date:'2026-12-04',rate:17.2},
    {base:'USD',quote:'VND',date:'2026-12-07',rate:0},
    {base:'USD',quote:'MXN',date:'yesterday',rate:20},
    {base:'EUR',quote:'CNY',date:'2026-12-07',rate:8},
  ];
  assert.deepEqual(updateReferenceRates(referenceRates,rows),{...referenceRates,ZAR:{rate:17.5,date:'2026-12-07'}});
  assert.equal(updateReferenceRates(referenceRates,null),referenceRates);
});

test('收件箱按线程归并，按账号隔离，并保留付款条件的两轮结果', async ()=>{
  const source = {provider:'gmail',mailbox:'sales@example.test',from:'Buyer <buyer@example.test>',subject:'Solar lanterns',threadId:'thread-123'};
  const initialText = 'We are a distributor in South Africa. This is our first order. Please quote 800 pcs of portable solar lanterns. Payment before shipment.';
  const fields = {目的国:'South Africa',品类:'portable solar lanterns',数量:'800',付款方式:'Payment before shipment'};
  const initialReview = {fields,...grade(fields,[],initialText)};
  const original = await identifyMessage({...source,uid:'a',messageId:'<a@example.test>',receivedAt:1000});
  assert.doesNotMatch(JSON.stringify(original),/example\.test|thread-123|Solar lanterns/);
  const item = createInquiry({title:'Solar lanterns',market:'南非'},{origin:original,text:initialText,review:initialReview});
  const record = {cases:[item]};
  const replyText = 'Please change the payment to 60 days after delivery.';
  const incoming = async (changes={})=>({text:replyText,origin:await identifyMessage({...source,uid:'b',receivedAt:2000,...changes})});
  const reply = await incoming();
  assert.equal(matchInquiry(record.cases,reply).kind,'same');
  assert.equal(matchInquiry(record.cases,await incoming({threadId:null,inReplyTo:'<a@example.test>'})).kind,'same');
  assert.equal(matchInquiry(record.cases,await incoming({threadId:null,subject:'RFQ for crimping tools'})).kind,'new');
  const differentProduct = {fields:{目的国:'Vietnam',品类:'crimping tools'}};
  assert.equal(matchInquiry(record.cases,{...await incoming({threadId:null}),review:differentProduct}).kind,'uncertain');
  assert.equal(matchInquiry(record.cases,{...reply,review:differentProduct}).kind,'uncertain');
  for (const other of [{mailbox:'other@example.test'},{provider:'whatsapp'}]) {
    const isolated = await incoming(other);
    assert.equal(matchInquiry(record.cases,isolated).kind,'new');
    assert.throws(()=>associateMessage(record,item.id,isolated),/同一收件通道/);
  }
  const next = associateMessage(record,item.id,reply);
  const saved = next.cases[0];
  const [initial,latest] = saved.messages;
  assert.equal(record.cases[0].messages.length,1);
  assert.equal(initial.review.level,'green');
  assert.equal(latest.review,null);
  assert.match(latest.association.reason,/邮件线程一致/);
  assert.equal(matchInquiry(next.cases,reply).kind,'duplicate');
  assert.throws(()=>associateMessage(next,item.id,reply),/已经保存/);
  const combined = bodyThrough(saved,latest.id);
  const changed = {...fields,付款方式:'60 days after delivery'};
  const updated = attachReview(saved,latest.id,{fields:changed,...grade(changed,[],combined)},combined);
  assert.deepEqual(updated.messages.map(message=>[message.review.level,message.review.fields.付款方式]),
    [['green','Payment before shipment'],['red','60 days after delivery']]);
  const checked = confirmRiskReview(updated,latest.id,updated.messages.at(-1).review);
  assert.ok(checked.messages.at(-1).review.checkedAt);
  assert.equal(checked.messages.at(-1).review.level,'red');
  assert.throws(()=>confirmRiskReview(checked,latest.id,updated.messages.at(-1).review),/体检结果已变动/);
  assert.equal(detachMessage(updated,initial.id).messages[0].review,null);
  const lateArrival = await incoming({uid:'c',receivedAt:500});
  const inserted = associateMessage({cases:[updated]},item.id,lateArrival).cases[0];
  assert.equal(inserted.messages[0].origin.receivedAt,500);
  assert.ok(inserted.messages.every(message=>message.review===null));
  const undated = await incoming({uid:'d',receivedAt:undefined});
  assert.equal(associateMessage(next,item.id,undated).cases[0].messages.at(-1).origin.uid,undated.origin.uid);
});
