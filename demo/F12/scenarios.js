import {clean} from '../F1/clean.js';
import {extract,extractRuleDetails,fieldValues,quotedFields} from '../F2/extract.js';
import {grade} from '../F5/grade.js';
import {draft,draftQuestions} from '../F6/draft.js';
import {describeField,interfaceCopy,localTerm} from '../F11/locale.js';
import {inquiryLanguage} from '../F6/language.js';
import {allowed, draftIssue} from '../F7/guard.js';
import {recommend} from '../F8/experts.js';
import {isTransitCorridor,rules} from '../F3/rules.js';
import answers from '../F4/answers.json' with {type:'json'};
import {recommendedReading} from '../F4/evidence.js';
import {checkBusinessDomain,compareBuyerDomains,domainSignal,unreachableSignal} from '../F13/domain.js';
import {readFeedback, recordFeedback, undoFeedback} from '../F14/feedback.js';
import {extractForReview,extractModelDetails,modelRequest,selectModelDrafts} from '../F2/model-client.js';
import {reviewExamples} from '../F11/review-examples.js';
import styles from '../F6/style.json' with {type:'json'};
import test from 'node:test';
import assert from 'node:assert/strict';

test('AI 拒绝时一次请求后使用规则，保留格式化数量和当前消息的值',async ({mock})=>{
  const request = mock.method(globalThis,'fetch',async()=>Response.json({status:'unavailable'},{status:400}));
  const latest = 'Please quote 1,200 pcs of portable lanterns for shipping to South Africa.';
  const text = `${latest}\n\nEarlier messages for context:\nPlease quote 500 pcs of portable lanterns.`;
  const result = await extractForReview(text,modelRequest(new AbortController().signal),latest);
  assert.equal(request.mock.callCount(),1);
  assert.equal(result.source,'rule');
  assert.equal(result.details.数量.value,'1200');
  assert.equal(result.details.品类.value,'portable lanterns');
  assert.equal(result.details.目的国.value,'South Africa');
});

test('四个地区示例都有可直接打开的知乎建议，即使没有 AI',async()=>{
  const expected = {za:['PAY-01','PAY-06'],us:['PAY-09','CERT-05'],eu:['PORT-10','CERT-06'],ph:['CERT-07']};
  for (const example of reviewExamples) {
    const {details} = await extractForReview(example.text,async()=>'{');
    const result = grade(fieldValues(details),[],example.text);
    assert.deepEqual(result.hits.map(hit=>hit.id),expected[example.id]);
    const readings = recommendedReading(result.hits);
    assert.ok(readings.length>=expected[example.id].length);
    assert.equal(new Set(readings.map(({entry})=>entry.url)).size,readings.length);
    assert.ok(readings.every(({entry})=>entry.url.startsWith('https://www.zhihu.com/')));
  }
});

test('域名接口收到未完成或无效状态时，结束等待并交给界面处理', async ({mock})=>{
  const request = mock.method(globalThis,'fetch',async()=>Response.json({status:'checking'}));
  await assert.rejects(checkBusinessDomain('business.example'),/Invalid domain check result/);
  request.mock.mockImplementation(async()=>Response.json({status:'unknown'}));
  assert.equal(await checkBusinessDomain('business.example'),'unknown');
});

test('英文解析和摘要本地化买家意图',()=>{
  const detail={value:'询价、样品，交期',status:'extracted'};
  assert.equal(describeField('买家意图',detail,'en',interfaceCopy('en')),'Request for quotation, Sample, Lead time');
  assert.equal(describeField('买家意图',detail,'zh',interfaceCopy('zh')),detail.value);
});
test('正常预付、长账期及缺失信息', () => {
  const base = 'This is our first order with you. We need 5,000 pcs, FOB Ningbo. ';
  const prepaid = base+'Payment before shipment.';
  const deferred = base+'We request 60-day payment terms after delivery.';
  const regular = extract(prepaid);
  const extended = extract(deferred);
  const red = grade(extended,[],deferred);
  assert.equal(grade(regular,[],prepaid).level,'green');
  assert.equal(red.level,'red');
  assert.equal(regular.数量,extended.数量);
  assert.equal(red.hits[0].context,'This is our first order with you');
  assert.match(red.hits[0].signal,/after delivery/);
  assert.equal(red.hits[0].evidence.url,'https://www.zhihu.com/en/answer/1351715889');
  assert.match(draft(extended,red.hits,'en',0),/deposit/);
  assert.doesNotMatch(draft(regular,[],'en',0),/deposit/);
  for (const text of [
    'We request 60-day payment terms after delivery.',
    'This is not our first order with you. We request 60-day payment terms after delivery.',
    'This is our first order with you. Net 60.',
    base+'Payment before shipment or 60-day payment terms after delivery.'
  ]) {
    const pending = grade(extract(text),[],text);
    assert.equal(pending.level,'yellow');
    assert.equal(pending.hits.length,0);
    assert.ok(pending.needsConfirmation.length);
  }
  assert.equal(grade(extract('Please send details about your products.')).level,'yellow');
});
test('账期不充当数量',()=>assert.equal(extract('60-day payment terms').数量,undefined));
test('脱敏及清理签名和历史',()=>{
  const raw='Reach buyer@example.com at +1 202 555 0123.\nBest regards,\nAlex\n-----Original Message-----\nOld text';
  assert.equal(clean(raw),'Reach [邮箱] at [电话].');
});
test('草稿守门拒绝错误语言、链接、承诺和价格',()=>{
  for(const [text,issue] of [['您好','draftLanguageMismatch'],['See https://example.com','draftLink'],
    ['We guarantee a shipment.','draftPromise'],['It costs $11.','draftPrice'],['  ','draftBlank']]) {
    assert.equal(allowed(text,'en'),false);
    assert.equal(draftIssue(text,'en'),issue);
  }
  assert.equal(allowed(draft({},[],'en',0),'en'),true);
});
test('免费邮箱只作为黄色信号，没有关联规则时不展示答主',()=>{
  const signals=domainSignal('buyer@gmail.com');
  assert.equal(grade({付款方式:'T/T'},signals).level,'yellow');
  assert.equal(signals[0].signal,'gmail.com');
  assert.equal(signals[0].evidence,answers['PAY-E04']);
  assert.deepEqual(signals[0].evidenceList,[answers['PAY-E04'],answers['BUYER-E01']]);
  const unreachable = unreachableSignal('buyer.example');
  assert.equal(unreachable.evidence,answers['BUYER-E02']);
  assert.deepEqual(unreachable.evidenceList,[answers['BUYER-E02'],answers['BUYER-E01']]);
  assert.deepEqual(recommend(signals),[]);
});
test('误报记录包含体检与规则编号，不含询盘',()=>{
  let stored;
  globalThis.localStorage={getItem:()=>stored,setItem:(_,value)=>{stored=value;}};
  recordFeedback('PAY-01','review-test');
  const [item]=JSON.parse(stored);
  assert.equal(item.ruleId,'PAY-01');
  assert.equal(item.reviewId,'review-test');
  assert.deepEqual(Object.keys(item).sort(),['id','reviewId','ruleId','time']);
  assert.ok(!Number.isNaN(Date.parse(item.time)));
  const id = recordFeedback('PAY-01','review-test',{reason:'wrong_context',ruleVersion:'0.1.0'});
  const [old,current] = readFeedback();
  assert.deepEqual(old,item);
  assert.equal(current.reason,'wrong_context');
  assert.equal(current.ruleVersion,'0.1.0');
  assert.deepEqual(Object.keys(current).sort(),['id','reason','reviewId','ruleId','ruleVersion','time']);
  assert.throws(()=>recordFeedback('PAY-01','review-test',{reason:'free-form note'}),/原因无效/);
  undoFeedback(id);
  assert.deepEqual(readFeedback(),[item]);
});




test('中英询盘使用同一风险规则并默认同语草稿', () => {
  const samples = [
    ['zh','这是我们首次合作，拟采购 800 件，FOB 宁波，到货后 60 天付款。','到货后 60 天付款',/首单是否可以接受定金/],
    ['en','This is our first order with you. We need 800 units, FOB Ningbo. We request 60-day payment terms after delivery.','60-day payment terms after delivery',/deposit is possible/]
  ];
  for (const [expected,raw,terms,question] of samples) {
    const text = clean(raw);
    const language = inquiryLanguage(text);
    const fields = extract(text);
    const result = grade(fields,[],text);
    assert.equal(language,expected);
    assert.equal(fields.数量,'800');
    assert.equal(fields.付款方式,terms);
    assert.equal(result.level,'red');
    assert.match(result.hits[0].reasonEn,/first order/);
    const reply = draft(fields,result.hits,language,0);
    assert.equal(allowed(reply,language),true);
    assert.match(reply,question);
  }
  assert.equal(inquiryLanguage('FOB 800 CE'),null);
  assert.equal(inquiryLanguage('请报价 800 pcs，付款走 T/T。'),'zh');
  const prepaid = '这是首次合作，采购 800 件，FOB 宁波，发货前付款。';
  assert.equal(grade(extract(prepaid),[],prepaid).level,'green');
  const unspecified = 'We request 60-day payment terms after delivery.';
  assert.match(grade(extract(unspecified),[],unspecified).needsConfirmationEn[0],/first order/);
});


test('跨语言签名、转发与免责声明不进入体检，草稿拦住外链和未核验价格',()=>{
  assert.equal(clean('Merci de chiffrer 800 pièces.\r\nCordialement,\r\nPrénom Fictif'), 'Merci de chiffrer 800 pièces.');
  assert.equal(clean('Por favor, cotar 800 peças.\nAviso de confidencialidade: texto de exemplo'), 'Por favor, cotar 800 peças.');
  assert.equal(clean('We need a quote.\n--\nFake Name\nemail@example.test'), 'We need a quote.');
  assert.equal(allowed('Please visit example.test for the quote.','en'),false);
  assert.equal(allowed('Merci, nous pouvons facturer 20 euros.','fr'),false);
  assert.equal(allowed('¿Puede confirmar el pedido de 100 piezas?','es'),true);
});

test('新增风险触发后显示原文和知乎依据，并生成五语核实问句',()=>{
  const cases = [
    ['PAY-02','Please ship solely on the payment screenshot.','solely on the payment screenshot'],
    ['PAY-03','Our payment terms are D/P at 60 days.','D/P at 60 days'],
    ['LC-01','We will pay by L/C. The draft requires an inspection certificate issued by the buyer.','issued by the buyer'],
    ['LC-02','We will pay by L/C. Please list us as shipper on the bill of lading.','list us as shipper'],
    ['PORT-01','Please use our designated freight forwarder.','our designated freight forwarder'],
    ['PAY-02','请仅凭付款截图发货。','仅凭付款截图发货'],
    ['LC-01','以信用证付款，须提交由买方签发的检验证书。','由买方签发'],
    ['PORT-01','请使用我方指定货代。','请使用我方指定货代'],
    ['SCAM-01','Please send us 100 samples before we sign the pro forma invoice.','before we sign the pro forma invoice','SCAM'],
    ['BUYER-01','Our previous company was dissolved. Please issue the purchase order in the name of our new company.','in the name of our new company','SCAM'],
    ['PAY-04','This is our first order. We request D/A.','We request D/A','PAY'],
    ['LC-03','The letter of credit is not effective until the applicant approves the sample.','until the applicant approves','LC'],
    ['LC-04','We will pay by L/C. The certificate of origin must be signed by an official from the embassy of the importing country.','signed by an official','LC'],
    ['LC-05','信用证付款。检验证书日期须晚于提单日期。','晚于提单日期','LC']
  ];
  const evidence = {
    FOB:['58562569','wangye'],
    SCAM:['2420034745','义乌之狼'],
    PAY:['3482314477','Loly的外贸笔记'],
    LC:['2451753567','李新立律师']
  };
  for (const [id,body,signal,source] of cases) {
    const text = clean('Please quote FOB Ningbo, 800 pcs. Destination: Germany. '+body);
    const fields = extract(text);
    const risk = grade(fields,[],text);
    assert.equal(risk.level,'yellow',body);
    assert.deepEqual(risk.hits.map(hit=>hit.id),[id],body);
    const [hit] = risk.hits;
    assert.ok(hit.signal.includes(signal),body);
    assert.ok(text.includes(hit.signal),body);
    const [answerId,author] = evidence[source ?? 'FOB'];
    assert.equal(hit.evidence.author,author);
    assert.equal(hit.evidence.url,'https://www.zhihu.com/en/answer/'+answerId);
    assert.ok(hit.evidence.ruleIds.includes(id));
    for (const lang of ['zh','en','es','fr','pt']) {
      const reply = draft(fields,risk.hits,lang,0);
      assert.ok(reply.includes(hit.questions[lang]),lang+': '+body);
      assert.ok(allowed(reply,lang),lang+': '+body);
    }
  }
});

test('普通 FOB、即期交单、否定和假设条款不会触发交易风险',()=>{
  for (const body of [
    'Please quote FOB Ningbo. Payment by D/P at sight.',
    'Please quote FOB Ningbo. Do not ship solely on the payment screenshot.',
    'Please quote FOB Ningbo. Please verify actual receipt before shipment.',
    'Please quote FOB Ningbo. If we designate a freight forwarder, we will let you know.',
    'Please quote FOB Ningbo. Do not use our designated freight forwarder.',
    'Please quote FOB Ningbo. We will pay by L/C. The draft does not require a buyer-issued inspection certificate.',
    'Please quote FOB Ningbo. We will pay by L/C. An independent agency must issue the inspection certificate.',
    'Please quote CIF Hamburg. We will pay by L/C. Please list us as shipper on the bill of lading.',
    'Please quote FOB Ningbo. We will pay by L/C. Please list us as shipper in your booking form.',
    '请报 FOB 宁波，发货前付款，无需使用我方指定货代。',
    'Please send us 5 samples after we sign the pro forma invoice.',
    'Please issue the purchase order in the name of our new company.',
    'We have worked with you before. We request D/A.',
    'This is our first order. We do not request D/A.',
    'We will pay by L/C. The draft does not require embassy signatures.',
    'We will pay by L/C. The inspection certificate must be dated before the bill of lading.'
  ]) {
    const text = clean('Destination: Germany. '+body);
    assert.deepEqual(grade(extract(text),[],text).hits,[],body);
  }
});

test('新增付款、运输、认证和异常付款规则显示可核对的原句及证据',()=>{
  const cases = [
    ['PAY-05','This is our first order. We request full payment on open account.','1920854693153870921'],
    ['PAY-06','We will pay from a third-party bank account.','2602611002'],
    ['PORT-02','Please quote DDP Madrid. The importer of record is not yet confirmed.','2274699457'],
    ['PORT-05','The balance is not yet paid. Please release the cargo without the original bill of lading immediately.','58562569'],
    ['PORT-07','Please quote CIF Hamburg without cargo insurance.','2274699457'],
    ['CERT-01','Please use the existing CE certificate for a different model without checking the scope.','2775619652'],
    ['CERT-02','Please affix the CE mark before completing the conformity assessment.','3536258509'],
    ['SCAM-04','We have overpaid. Please transfer the difference to another supplier.','2948113062'],
    ['SCAM-05','Please pay me a personal kickback before we issue the purchase order.','2420034745'],
    ['PORT-05','尾款尚未到账。请先无正本提单放货。','58562569'],
    ['PORT-05','El saldo sigue pendiente. Por favor, libere la mercancía ahora sin el conocimiento de embarque original.','58562569'],
    ['PORT-05','Le solde reste impayé. Libérez la marchandise maintenant sans le connaissement original.','58562569'],
    ['SCAM-04','Pagamos a mais. Por favor, transfira a diferença para um terceiro.','2948113062']
  ];
  for (const [id,raw,answerId] of cases) {
    const text = clean(raw);
    const fields = extract(text);
    const risk = grade(fields,[],text);
    assert.equal(risk.level,'yellow',raw);
    assert.deepEqual(risk.hits.map(hit=>hit.id),[id],raw);
    const [hit] = risk.hits;
    assert.ok(text.includes(hit.signal),raw);
    assert.equal(hit.evidence.url,'https://www.zhihu.com/en/answer/'+answerId);
    assert.ok(hit.evidence.ruleIds.includes(id),raw);
    for (const lang of ['zh','en','es','fr','pt']) {
      const reply = draft(fields,risk.hits,lang,0);
      assert.ok(reply.includes(hit.questions[lang]),lang+': '+raw);
      assert.ok(allowed(reply,lang),lang+': '+raw);
    }
  }
});

test('条件请求、已付尾款和正常合规核对不触发同一批风险',()=>{
  for (const raw of [
    'This is not our first order. We request full payment on open account.',
    'We will not pay from a third-party bank account.',
    'Please quote DDP Madrid. The importer of record has been confirmed.',
    'Please quote DAP Madrid. The importer of record is not yet confirmed.',
    'The balance is unpaid. Do not release the cargo without the original bill of lading immediately.',
    'The balance has been received. Please release the cargo without the original bill of lading immediately.',
    'The balance is unpaid. If we pay the balance, release the cargo without the original bill of lading immediately.',
    'Please quote CIF Hamburg with cargo insurance.',
    'Please quote CIF Hamburg. Your separate CPT offer is without cargo insurance.',
    'If required, please quote CIF Hamburg without cargo insurance.',
    'Please use the CE certificate that covers both models.',
    'Please do not affix the CE mark before completing the conformity assessment.',
    '先核对具体型号的符合性文件，再按要求贴 CE 标识。',
    'We have overpaid. Please return the difference to the original payer.',
    'If we overpaid, please transfer the difference to another supplier.',
    'Please do not pay me a personal kickback before we issue the purchase order.'
  ]) {
    const text = clean(raw);
    assert.deepEqual(grade(extract(text),[],text).hits,[],raw);
  }
});

test('关键信息完整度独立于风险等级，目的国与港口只计一项',()=>{
  assert.equal(grade({}).level,'yellow');
  assert.equal(grade({}).completeness,0);
  assert.deepEqual([grade({目的港:'Hamburg'}).level,grade({目的港:'Hamburg'}).completeness],['green',1]);
  const fields = {目的国:'Germany',目的港:'Hamburg',付款方式:'L/C',数量:'500',品类:'灯具'};
  const risk = grade(fields,[],'FOB Ningbo. We will pay by L/C. Please use our designated freight forwarder.');
  assert.equal(risk.completeness,4);
  assert.equal(risk.level,'yellow');
});

test('交易条件变更与复合身份核验使用相匹配的上下文',()=>{
  const cases = [
    ['PAY-07','We agreed to payment before shipment. Please change the payment terms to after delivery.','1920854693153870921'],
    ['PAY-07','双方原约定发货前付款。请改为到货后付款。','1920854693153870921'],
    ['PORT-03','Destination country: Germany. Final port of discharge: Rotterdam.','3466406595'],
    ['PORT-03','目的国：德国。最终卸货港：鹿特丹。','3466406595'],
    ['PORT-04','The ocean bill of lading has been issued. Please change the destination port to Manila.','18271354824'],
    ['PORT-04','提单已签发。请把卸货港改为马尼拉。','18271354824'],
    ['CERT-04','Please use the ISO 9001 certificate in place of the product conformity documents.','3272030755'],
    ['CERT-04','请使用 ISO 9001 体系证书替代产品认证。','3272030755'],
    ['BUYER-03','We are authorized by Northstar Ltd to purchase on its behalf.','2602611002','buyer@live.com'],
    ['BUYER-03','我们受北辰贸易公司委托采购。请确认是否能提供形式发票。','2602611002','buyer@msn.com']
  ];
  for (const [id,raw,answerId,sender] of cases) {
    const text = clean(raw);
    const extra = sender ? domainSignal(sender) : [];
    const fields = extract(text);
    const risk = grade(fields,extra,text);
    assert.equal(risk.level,'yellow',raw);
    assert.deepEqual(risk.hits.map(hit=>hit.id),sender ? ['DOMAIN-01',id] : [id],raw);
    const hit = risk.hits.find(hit=>hit.id===id);
    assert.ok(text.includes(hit.signal),raw);
    assert.equal(hit.evidence.url,'https://www.zhihu.com/en/answer/'+answerId);
    if (sender) assert.match(hit.context,/(?:live|msn)\.com/);
    for (const lang of ['zh','en','es','fr','pt']) {
      const reply = draft(fields,risk.hits,lang,0);
      assert.ok(reply.includes(hit.questions[lang]),lang+': '+raw);
      assert.ok(allowed(reply,lang),lang+': '+raw);
    }
  }
});

test('普通转运、同国港口、未起运改港及正常企业采购不误报',()=>{
  const cases = [
    ['Payment before shipment is possible. Please change the payment terms to after delivery.'],
    ['We agreed to payment before shipment. Please do not change the payment terms to after delivery.'],
    ['Destination country: Germany. Transshipment port: Rotterdam.'],
    ['Destination country: Germany. Final port of discharge: Hamburg.'],
    ['Destination country: Germany or Netherlands. Final port of discharge: Hamburg.'],
    ['We are waiting for the vessel to sail. Please change the destination port to Manila.'],
    ['The ship has sailed. Do not change the destination port to Manila.'],
    ['Please include the ISO 9001 certificate and the required product conformity documents.'],
    ['Please do not use the ISO 9001 certificate in place of the product certificate.'],
    ['We are authorized by Northstar Ltd to purchase on its behalf.','buyer@northstar.example.test'],
    ['Please quote 700 units of stainless-steel wire.','buyer@live.com']
  ];
  for (const [raw,sender] of cases) {
    const text = clean(raw);
    const extra = sender ? domainSignal(sender) : [];
    assert.deepEqual(grade(extract(text),extra,text).hits.map(hit=>hit.id),extra.map(hit=>hit.id),raw);
  }
});

test('PAY-02 识别非 FOB 凭证催发货，保留双证据和五语到账核实追问',()=>{
  const cases = [
    'CIF Durban, South Africa. We have paid by EFT; attached is our POP, please release the shipment immediately.',
    'Please dispatch the order against our EFT confirmation right away.',
    '附上水单，请马上安排发货。',
    'Please ship the goods immediately based on the attached proof of payment.',
    'Please release the cargo on our payment slip today.',
    'Please dispatch upon receiving our EFT proof.',
    'Please release the order only on our remittance copy.',
    'We have sent the remittance slip, please ship the order at once.',
    'Please release the documents against our bank transfer advice.',
    'Please ship solely on our bank payment advice.',
    '凭此付款凭证即可安排放货。',
    '收到后只凭 POP 先放单。',
    '凭附上的汇款底单先发货。',
    '凭银行付款通知即可发货。'
  ];
  for (const raw of cases) {
    const text = clean(raw);
    const fields = extract(text);
    const risk = grade(fields,[],text);
    assert.equal(risk.level,'yellow',raw);
    assert.deepEqual(risk.hits.map(hit=>hit.id),['PAY-02'],raw);
    const [hit] = risk.hits;
    assert.ok(text.includes(hit.signal),raw);
    assert.equal(hit.evidence,hit.evidenceList[0]);
    assert.deepEqual(hit.evidenceList.map(entry=>entry.url),[answers['FOB-E01'].url,answers['PAY-E04'].url]);
    for (const lang of ['zh','en','es','fr','pt']) {
      const reply = draft(fields,risk.hits,lang,0);
      assert.ok(reply.includes(hit.questions[lang]),lang+': '+raw);
      assert.ok(allowed(reply,lang),lang+': '+raw);
    }
  }
  const baseline = '30% deposit, balance before shipment. We will send the POP so your bank can verify receipt before shipment.';
  assert.equal(grade(extract(baseline),[],baseline).level,'green');
  for (const raw of [
    baseline,
    'Do not ship solely on the payment screenshot.',
    'Please verify actual receipt before shipment.',
    '30% deposit, balance before shipment. We will send the POP for your finance reference.',
    'We have wired the deposit and attached the remittance slip so your bank can verify receipt before shipment.',
    'Please ship the goods based on our proof of payment.',
    '请勿仅凭付款截图发货。'
  ]) {
    const text = clean(raw);
    assert.deepEqual(grade(extract(text),[],text).hits,[],raw);
  }
});

test('Gmail 邮件折行保留付款风险原句、免费邮箱依据与走廊降噪',()=>{
  const paymentProof = 'Attached is our POP,\nplease ship the order immediately';
  const raw = [
    'Last quarter we bought 140 pcs for a store trial, and this order is for 500',
    'pcs of solar lamps. Destination country: Zimbabwe.',
    'Final port of discharge: Durban.',
    'Payment terms: 30% deposit, balance before shipment. '+paymentProof+'.'
  ].join('\n');
  for (const lineEnding of ['\n','\r\n']) {
    const text = clean(raw.replace(/\n/g,lineEnding));
    const details = extractRuleDetails(text);
    const fields = extract(text);
    assert.deepEqual(details.数量.candidates,['140','500']);
    assert.deepEqual([fields.目的国,fields.目的港],['Zimbabwe','Durban']);
    const {hits} = grade(fields,domainSignal('buyer@gmail.com'),text);
    assert.deepEqual(hits.map(hit=>hit.id),['DOMAIN-01','PAY-02']);
    assert.equal(hits[0].evidence,answers['PAY-E04']);
    assert.equal(hits[1].signal,paymentProof);
    assert.ok(text.includes(hits[1].signal));
    for (const lang of ['zh','en','es','fr','pt']) assert.ok(allowed(draft(fields,hits,lang,0,details),lang),lang);
  }
  for (const boundary of ['\n \n','\n- ','\n1) ','\nShipping: ',':\n']) {
    const text = paymentProof.replace('\n',boundary);
    assert.ok(!grade(extract(text),[],text).hits.some(hit=>hit.id==='PAY-02'),JSON.stringify(boundary));
  }
});

test('PORT-03 走廊保持绿档，五语追问遵守三问上限，非走廊仍报黄',()=>{
  const corridors = [
    ['Destination country: Zimbabwe. Final port of discharge: Durban.','Zimbabwe','Durban'],
    ['目的国：赞比亚。最终卸货港：鲸湾港。','Zambia','Walvis Bay'],
    ['目的国：马拉维。最终卸货港：马普托。','Malawi','Maputo'],
    ['目的国：刚果（金）。最终卸货港：达累斯萨拉姆。','DR Congo','Dar es Salaam']
  ];
  const transit = {
    zh:'请确认清关代理和陆运段由谁负责。',
    en:'Could you confirm who will handle customs clearance and the overland transport leg?',
    es:'¿Puede confirmar quién se encargará del despacho aduanero y del tramo de transporte terrestre?',
    fr:'Pouvez-vous confirmer qui prendra en charge le dédouanement et le transport terrestre ?',
    pt:'Pode confirmar quem ficará responsável pelo desembaraço aduaneiro e pelo transporte terrestre?'
  };
  for (const [route,country,port] of corridors) {
    const text = clean(route+' Product: solar lamps. Qty: 500. 30% deposit, balance before shipment.');
    const fields = extract(text);
    assert.deepEqual([fields.目的国,fields.目的港],[country,port]);
    assert.equal(isTransitCorridor(country,port),true);
    const risk = grade(fields,[],text);
    assert.equal(risk.level,'green',route);
    assert.deepEqual(risk.hits,[],route);
    assert.deepEqual(risk.needsConfirmation,[],route);
    for (const [lang,question] of Object.entries(transit)) {
      assert.deepEqual(draftQuestions(fields,risk.hits,lang),[{text:question,field:'内陆转运'}]);
      const reply = draft(fields,risk.hits,lang,0);
      assert.ok(reply.includes(question),lang+': '+route);
      assert.ok(allowed(reply,lang),lang+': '+route);
    }
  }
  assert.equal(localTerm('内陆转运','en'),'Inland transit');
  assert.deepEqual(draftQuestions(extract(corridors[0][0]),[],'en').map(question=>question.field),
    ['付款方式','数量','品类']);
  assert.equal(isTransitCorridor('Zimbabwe',undefined),false);
  assert.equal(isTransitCorridor('Zimbabwe','constructor'),false);
  for (const raw of [
    'Destination country: Nigeria. Final port of discharge: Durban.',
    '目的国：南非。最终卸货港：拉各斯。',
    'Destination country: Germany. Final port of discharge: Rotterdam.'
  ]) {
    const text = clean(raw);
    const fields = extract(text);
    assert.equal(isTransitCorridor(fields.目的国,fields.目的港),false);
    const risk = grade(fields,[],text);
    assert.equal(risk.level,'yellow',raw);
    assert.deepEqual(risk.hits.map(hit=>hit.id),['PORT-03'],raw);
  }
});

test('南非德班首单预付为绿，货到长账期为红，全额赊账为黄',()=>{
  const cases = [
    ['This is our first order. Product: solar lamps. Qty: 500. CIF Durban, South Africa. ',[
      ['30% deposit, balance before shipment.','green',[]],
      ['60-day payment terms after delivery.','red',['PAY-01']],
      ['We request full payment on open account.','yellow',['PAY-05']]
    ]],
    ['这是我们的首单。产品：太阳能灯。数量 500 件。CIF 德班，南非。',[
      ['30% 定金，余款发货前付清。','green',[]]
    ]]
  ];
  for (const [order,terms] of cases) {
    for (const [payment,level,ids] of terms) {
      const text = clean(order+payment);
      const fields = extract(text);
      assert.deepEqual([fields.目的国,fields.目的港],['South Africa','Durban']);
      const risk = grade(fields,[],text);
      assert.equal(risk.level,level,text);
      assert.deepEqual(risk.hits.map(hit=>hit.id),ids,text);
    }
  }
});

test('风险命中保留全角符号和数字的原文',()=>{
  const text = clean('这是我们首次合作。采购 800 件，ＦＯＢ 宁波，发货后 ６０ 天付款。');
  const result = grade(extract(text),[],text);
  assert.equal(result.level,'red');
  assert.equal(result.hits[0].signal,'发货后 ６０ 天付款');
});

test('最后八条规则都载入对应依据并生成可用的五语追问',()=>{
  const cases = [
    ['PAY-08','We will pay only after we resell the goods.','172232369'],
    ['PORT-06','Transshipment port: Singapore. Final destination: Hamburg. Please omit the final destination from the bill of lading.','2380013694'],
    ['SCAM-02','Please replace the previously verified bank account with a new account.','458456519'],
    ['SCAM-03','Please pay the vendor registration fee before we issue the purchase order.','350823082'],
    ['SCAM-03','须先缴纳供应商入围费才发正式采购订单。','350823082'],
    ['SCAM-06','Please enter your email password on the external portal to view the purchase order.','1318800901'],
    ['CERT-03','Please backdate the test report to a date before the actual test.','3577316372'],
    ['CERT-03','请将检测报告签发日期倒填到实际检测之前。','3577316372'],
    ['BUYER-02','We are a purchasing agent. We will not disclose the final contracting party.','2250170269'],
    ['BUYER-04','Please send the quotation for 700 units.','342154666',compareBuyerDomains('examlpe.com','example.com')]
  ];
  for (const [id,raw,answerId,comparison] of cases) {
    const text = clean(raw);
    const fields = extract(text);
    const risk = grade(fields,[],text,comparison);
    assert.equal(risk.level,'yellow',raw);
    assert.deepEqual(risk.hits.map(hit=>hit.id),[id],raw);
    const [hit] = risk.hits;
    if (comparison) assert.deepEqual({signal:hit.signal,context:hit.context},comparison);
    else assert.ok(text.includes(hit.signal),raw);
    if (id==='SCAM-02') {
      assert.equal(hit.evidence.kind,'article');
      assert.equal(hit.evidence.url,'https://www.zhihu.com/en/article/'+answerId);
      assert.equal(hit.evidenceList[1].url,'https://www.zhihu.com/en/answer/2250170269');
    } else {
      assert.equal(hit.evidence.url,'https://www.zhihu.com/en/answer/'+answerId);
    }
    for (const language of ['zh','en','es','fr','pt']) {
      const reply = draft(fields,risk.hits,language,0);
      assert.ok(reply.includes(hit.questions[language]),language+': '+raw);
      assert.ok(allowed(reply,language),language+': '+raw);
    }
  }
});

test('最后一批规则不误报常规预付、单据确认及正规代理',()=>{
  for (const raw of [
    'We pay before shipment and will resell the goods afterward.',
    'Final destination: Hamburg. Please omit the final destination from the bill of lading.',
    'Transshipment port: Singapore. Final destination: Hamburg. Please include both on the bill of lading.',
    'The original bank account remains valid. Please verify the bank details before payment.',
    'Do not replace the previously verified bank account with a new account.',
    'Please complete vendor registration before we issue the purchase order. Registration is free.',
    'Please sign in to the supplier portal with your supplier portal password to view the order.',
    'Do not enter your email password on the external portal to view the purchase order.',
    'Please add the actual test date and confirm the signed report.',
    'Please do not backdate the test report before the actual test.',
    'We are a purchasing agent. We will disclose the final contracting party.',
    'Our company is the final contracting company.'
  ]) {
    const text = clean(raw);
    assert.deepEqual(grade(extract(text),[],text).hits,[],raw);
  }
});

test('域名比对要求人工基准，只核实同后缀主域名的单处编辑',()=>{
  for (const sender of ['exampel.com','examp1e.com','examplea.com','exampl.com']) {
    assert.deepEqual(compareBuyerDomains(sender,'EXAMPLE.COM.'),{signal:sender,context:'example.com'});
  }
  assert.deepEqual(compareBuyerDomains('exampel.co.uk','example.co.uk'),
    {signal:'exampel.co.uk',context:'example.co.uk'});
  for (const [sender,reference] of [
    ['example.com','example.com'],['exampel.net','example.com'],['exampel.com',''],
    ['gmail.com','gma1l.com'],['xyzzy.com','example.com'],
    ['alerts.example.com','aletrs.example.com'],['exampel.com','https://example.com'],
    [undefined,'example.com']
  ]) assert.equal(compareBuyerDomains(sender,reference),null);
});

test('42 条规则和至少 38 条唯一回答保持引用关系一致',()=>{
  assert.ok(rules.length>=42);
  const answerEntries=Object.values(answers).filter(entry=>entry.kind==='answer');
  assert.ok(answerEntries.length>=38);
  const sourceIds=Object.values(answers).map(entry=>entry.kind+':'+entry.url.match(/\/(\d+)\/?$/)[1]);
  assert.equal(new Set(sourceIds).size,sourceIds.length);
  for (const [id,entry] of Object.entries(answers)) {
    for (const ruleId of entry.ruleIds) {
      assert.ok(rules.some(rule=>rule.id===ruleId && rule.evidenceIds.includes(id)),ruleId+' / '+id);
    }
  }
  const text='Please quote FOB Ningbo. Please use our designated freight forwarder.';
  const {hits}=grade(extract(text),[],text);
  const hit=hits.find(item=>item.id==='PORT-01');
  assert.equal(hit.evidence,hit.evidenceList[0]);
  assert.deepEqual(hit.evidenceList.map(entry=>entry.url.match(/\/(\d+)$/)[1]),
    ['58562569','3137968132','3643572882']);
});

const regionalRiskCases = [
  ['PORT-08','red','2049926680794363363',[
    'Ship to the U.S. The products are manufactured in China. Please declare the country of origin as Vietnam.',
    '发往美国。产品在中国制造。请把货物原产地改报越南。'
  ],[
    'Ship to the USA via Vietnam. The products are manufactured in China and declared as China origin.',
    'Ship to the USA. The products are manufactured in China. Please mark the goods made in China.',
    'Ship to the USA. The final products are manufactured in Vietnam. Please declare the country of origin as Vietnam.',
    'Ship to Canada. The products are manufactured in China. Please declare the country of origin as Vietnam.',
    'Ship to the USA. The products are manufactured in China. Do not declare the country of origin as Vietnam.'
  ]],
  ['PAY-09','red','2794649196',[
    'We will pay by cheque. Please ship the goods before the cheque clears.',
    '我们用支票付款。请将差额转给货代。'
  ],[
    'We will pay by check. Please ship after the check clears.',
    'Please ship before the inspection is completed.',
    'We will pay by cheque. Do not transfer the difference to a third party.',
    'We will pay by wire. Please refund the difference to a third party.'
  ]],
  ['CERT-05','yellow','2107083660222637431',[
    'Ship to the United States. Please provide an FDA certificate for this model.',
    '出口美国。请提供美国 FDA 认证证书。'
  ],[
    'Ship to the USA. Please provide the FDA registration number.',
    'Ship to the USA. Please confirm the applicable FDA approval pathway.',
    'Ship to the Philippines. Please provide an FDA certificate.'
  ]],
  ['PAY-10','yellow','1291743915',[
    'This is a high-value order. We would like to pay by credit card.',
    '这是一笔大额订单，我们希望用 PayPal 付款。'
  ],[
    'We would like to pay by PayPal for a sample.',
    'This is a bulk order. We will pay by bank transfer.',
    'This is a bulk order. We will not pay by PayPal.'
  ]],
  ['PORT-09','red','3189401908',[
    'Ship to the USA. Please omit Xinjiang cotton origin from the documents.',
    '美国进口。请隐瞒新疆原材料来源。'
  ],[
    'Ship to the USA. Please provide Xinjiang cotton origin and traceability records.',
    'Ship to the USA. Please check UFLPA traceability requirements.',
    'Ship to Canada. Please omit Xinjiang cotton origin from the documents.',
    'Ship to the USA. Do not omit Xinjiang cotton origin from the documents.'
  ]],
  ['PORT-10','yellow','2658102671',[
    'Please quote DDP Germany. Our importer has no EORI number.',
    '发往欧盟市场。请卖方担任进口申报主体。'
  ],[
    'Please quote DDP Germany. Our importer has an EORI number.',
    'Please quote DDP Germany. Can you confirm whether an EORI number is needed?',
    'Please quote DDP United Kingdom. Our importer has no EORI number.'
  ]],
  ['CERT-06','yellow','51341637989',[
    'This is for the EU market. GPSR applies. List the products without an EU-based responsible person.',
    '目标市场为欧盟市场。适用 GPSR，无需欧盟境内责任人也可上架。'
  ],[
    'This is for the EU market. GPSR applies. Our EU importer acts as the responsible economic operator, so we do not need a separate representative.',
    'This is for the EU market. Could you confirm if GPSR requires a responsible economic operator?',
    'Please ship to Canada. GPSR applies. List the products without an EU-based responsible person.'
  ]],
  ['CERT-07','yellow','2651703055',[
    'Ship to the Philippines on DDP terms. Please skip the mandatory product certification.',
    '双清包税到菲律宾。请跳过 PS/ICC 认证。'
  ],[
    'Ship to the Philippines on DDP terms. Please confirm whether PS/ICC is required.',
    'Ship to the Philippines on DDP terms. We will submit the applicable PS/ICC documents.',
    'Ship to the Philippines on DDP terms. No ICC certification is required because this model is outside the mandatory list.',
    'Ship to the Philippines on FOB terms. Please skip mandatory product certification.',
    'Ship to Canada on DDP terms. Please skip the mandatory product certification.'
  ]]
];

for (const [id,level,answerId,positives,negatives] of regionalRiskCases) {
  test(id+' 匹配明确风险，保留原文及出处，并排除正常业务',()=>{
    for (const raw of positives) {
      const text=clean(raw);
      const fields=extract(text);
      const hit=grade(fields,[],text).hits.find(item=>item.id===id);
      assert.ok(hit,raw);
      assert.equal(hit.level,level);
      assert.ok(text.replace(/\n/g,' ').includes(hit.signal),hit.signal);
      assert.ok(hit.evidence.url.endsWith('/answer/'+answerId));
      assert.ok(hit.evidence.quoteZh.length<=150);
      assert.match(hit.evidence.officialUrl,/^https:\/\//);
      for (const lang of ['zh','en','es','fr','pt']) {
        const reply=draft(fields,[hit],lang,0);
        assert.ok(allowed(reply,lang),id+' '+lang);
        assert.ok(reply.includes(hit.questions[lang]),id+' '+lang);
      }
    }
    for (const raw of negatives) {
      const text=clean(raw);
      assert.ok(!grade(extract(text),[],text).hits.some(item=>item.id===id),raw);
    }
  });
}

test('相关答主按知乎公开主页去重且只接受个人主页链接',()=>{
  const first={author:'测试答主',url:'https://www.zhihu.com/en/answer/100001'};
  const second={author:'测试答主',url:'https://www.zhihu.com/en/answer/100002'};
  const other={author:'另一测试答主',url:'https://www.zhihu.com/en/answer/100003'};
  const article={kind:'article',author:'测试答主',url:'https://www.zhihu.com/en/article/100001'};
  const hits=[
    {id:'PORT-01',evidence:other,evidenceList:[other,first,second,article]},
    {id:'PAY-05',evidence:second,evidenceList:[second]}
  ];
  const expert={name:'测试答主',market:'测试市场',url:'https://www.zhihu.com/people/fixture-expert',
    rules:['PORT-01','PAY-05']};
  const results=recommend(hits,[{...expert,url:'https://www.zhihu.com/consult/people/123'},expert,{...expert,url:expert.url+'/'}]);
  assert.equal(results.length,1);
  assert.equal(results[0].evidenceCount,2);
  assert.equal(results[0].url,expert.url);
});

test('知乎实时回答只关联核验过的回答 ID',()=>{
  const known={kind:'answer',contentId:'91',author:'演示答主'};
  const unverified={kind:'answer',contentId:'92',author:'演示答主'};
  const article={kind:'article',contentId:'93',author:'演示答主'};
  const duplicate={kind:'answer',contentId:'90',author:'演示答主'};
  const hits=[{id:'PAY-01',evidenceList:[{kind:'answer',author:'演示答主',url:'https://www.zhihu.com/en/answer/90'}]}];
  const live={'PAY-01':{items:[known,unverified,article,duplicate]}};
  const expert={name:'演示答主',market:'演示市场',url:'https://www.zhihu.com/people/fixture-profile',
    rules:['PAY-01'],answerIds:['90','91','93']};
  assert.equal(recommend(hits,[expert],live)[0].evidenceCount,2);
});

test('账期风险将实际命中条款关联到知乎公开主页',()=>{
  const unrelated={id:'PAY-02',signal:'payment proof'};
  const signal='60 days after delivery';
  const [author]=recommend([unrelated,{id:'PAY-01',signal}]);
  assert.equal(author.url,'https://www.zhihu.com/people/miketalks');
  assert.equal(author.riskSignal,signal);
  assert.deepEqual(recommend([unrelated]),[]);
});

test('草稿按风险顺序保留至多三个不重复的追问',()=>{
  const fields = {};
  const hits = ['Please confirm the first condition.','Please confirm the first condition.',
    'Please confirm the second condition.','Please confirm the third condition.',
    'Please confirm the fourth condition.'].map(en=>({questions:{en}}));
  const reply = draft(fields,hits,'en',0);
  assert.equal(reply.split('\n\n').length,5);
  assert.equal(reply.match(/first condition/g).length,1);
  assert.match(reply,/third condition/);
  assert.doesNotMatch(reply,/fourth condition|payment terms|destination/);
  assert.equal(allowed(reply,'en'),true);
});

test('草稿带上本轮询盘要点并追问缺失信息',()=>{
  const reply = draft({品类:'repuestos de válvulas',数量:'300',贸易术语:'CFR',目的国:'Spain',付款方式:'Carta de crédito'},[],'es',0);
  assert.match(reply,/repuestos de válvulas.*cantidad 300.*CFR.*Spain/);
  assert.doesNotMatch(reply,/confirme el país|confirme la cantidad|especificaciones del producto/i);
  assert.equal(allowed(reply,'es'),true);

  const incomplete = draft({贸易术语:'FOB',目的国:'Canada',付款方式:'T/T'},[],'en',0);
  assert.match(incomplete,/confirm the quantity/);
  assert.match(incomplete,/product model or specifications/);
  assert.doesNotMatch(incomplete,/payment terms|confirm the destination/);

  const unsafe = draft({品类:'USD 350',数量:'500',贸易术语:'CIF',目的港:'buyer.example.test'},[],'en',0);
  assert.match(unsafe,/quantity 500/);
  assert.doesNotMatch(unsafe,/USD|example\.test/);
  assert.equal(allowed(unsafe,'en'),true);
});

test('模型抽取提交脱敏文本，格式错误最多重试一次',async()=>{
  const raw = 'From: Casey Hart <casey@example.test>\nSubject: Quote\n\nWe need 750 pcs, FOB. Casey Hart is interested in solar lamps.';
  const modelFields = Object.fromEntries(Object.keys(extractRuleDetails(raw)).map(name=>[name,quotedFields.includes(name)
    ? {status:'missing',value:null,quotes:[],options:[]} : null]));
  let calls = 0;
  const result = await extractModelDetails(raw,async payload=>{
    assert.deepEqual(payload,{operation:'extract',text:'We need 750 pcs, FOB. [姓名] is interested in solar lamps.'});
    calls++;
    const quote = calls===1 ? 'We need 750 cartons.' : 'We need 750 pcs, FOB.';
    return JSON.stringify({...modelFields,数量:{status:'extracted',value:'750',quotes:[quote],options:[]},品类:'solar lamps'});
  });
  assert.equal(calls,2);
  assert.equal(result.attempts,2);
  assert.equal(result.details.数量.value,'750');
  assert.equal(result.details.数量.source,'model');
  assert.equal(result.details.贸易术语.value,null);
  assert.equal(result.details.品类.source,'model');
  const grounded = await extractModelDetails(raw,async()=>JSON.stringify({...modelFields,品类:'solar lamps'}));
  assert.equal(grounded.details.目的国.value,null);
  assert.equal(grounded.details.付款方式.value,null);
  assert.equal(grounded.details.品类.value,'solar lamps');
  calls = 0;
  assert.equal(await extractModelDetails(raw,async()=>{
    calls++;
    return JSON.stringify({...modelFields,品类:'Please visit fake-model.ai'});
  }),null);
  assert.equal(calls,2);
});

test('二次询盘的单字段依据无效时保留其他字段并标记核对项',async()=>{
  const raw = 'Latest message:\nPlease update the order to 750 pcs, FOB.\n\nEarlier messages:\nWe first asked for 500 pcs.';
  const modelFields = Object.fromEntries(Object.keys(extractRuleDetails(raw)).map(name=>[name,quotedFields.includes(name)
    ? {status:'missing',value:null,quotes:[],options:[]} : null]));
  const result = await extractModelDetails(raw,async()=>JSON.stringify({...modelFields,
    数量:{status:'extracted',value:'750',quotes:['Please update the order to 750 pcs, FOB.'],options:[]},
    付款方式:{status:'extracted',value:'60 days',quotes:['We will pay in 60 days.'],options:[]}
  }));
  assert.equal(result.attempts,2);
  assert.equal(result.details.数量.value,'750');
  assert.equal(result.details.付款方式.value,null);
  assert.deepEqual(result.unverifiedFields,['付款方式']);
});

test('数量有两个报价方案时询问买家选择，草稿不复述为已确认的数量',()=>{
  const details = {数量:{value:null,status:'ambiguous',options:['300','500']}};
  const reply = draft({},[],'en',0,details);
  assert.match(reply,/Which order quantity should we use, 300 or 500\?/);
  assert.doesNotMatch(reply,/order details/);
  assert.equal(allowed(reply,'en'),true);
});

test('模型选择问候和收尾，守门保留原追问并拦截链接、价格和承诺',async()=>{
  const text = 'This is our first order with you. We request 60-day payment terms after delivery.';
  const fields = extract(text);
  const risk = grade(fields,[],text);
  const safe = await selectModelDrafts(fields,risk.hits,'en',async request=>{
    assert.equal(request.operation,'draft');
    assert.deepEqual(Object.keys(request.drafts),['zh','en']);
    assert.doesNotMatch(JSON.stringify(request),/60-day payment|https?:\/\//);
    return JSON.stringify({zh:null,en:{opening:'Hi, thank you for contacting us.',closing:'We will check these details and get back to you.'}});
  });
  assert.match(safe.en,/^Hi, thank you for contacting us/);
  assert.match(safe.en,/deposit is possible/);
  for (const unsafe of [
    {opening:'Hi, thank you for contacting us.',closing:'Please visit website.ai.'},
    {opening:'Hi, thank you for contacting us.',closing:'We agree to the new credit terms.'},
    {opening:'Hi, thank you for contacting us.',closing:'The unit price is 12.99.'},
    {opening:'您好，感谢您的询盘。',closing:'We will check these details and get back to you.'},
    {opening:'Hi, thank you for contacting us.',closing:'We will check these details and get back to you.',question:'Could you confirm your name?'},
  ]) {
    const result = await selectModelDrafts(fields,risk.hits,'en',async()=>JSON.stringify({zh:null,en:unsafe}));
    assert.deepEqual(result,{});
  }
  assert.equal(allowed('See fake-model.ai for details.','en'),false);
  assert.equal(allowed('The unit price is 12.99.','en'),false);
  assert.equal(allowed('We guarantee that price.','en'),false);
});

test('每种语言中获准的问候和收尾组合均通过语言守门',()=>{
  for (const [language,{opening,closing}] of Object.entries(styles)) {
    for (const intro of opening) {
      for (const outro of closing) {
        assert.equal(allowed(intro+'\n\n'+outro,language),true,language+': '+intro+' '+outro);
      }
    }
  }
});
