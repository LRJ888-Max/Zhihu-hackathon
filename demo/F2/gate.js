import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extract, extractRuleDetails, extractWithModel, fieldValues} from './extract.js';
import {grade} from '../F5/grade.js';

const samples = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const fieldNames = ['付款方式','目的国','数量','贸易术语'];
assert.equal(samples.length, 20);
const totals = Object.fromEntries(fieldNames.map(field => [field,0]));
for (const sample of samples) {
  const actual = extract(sample.text);
  for (const field of fieldNames) {
    const expected = sample.expected[field];
    const value = actual[field] ?? null;
    if (value === expected) totals[field]++;
    else console.log(`${sample.id} ${field}：期望 ${expected}，实际 ${value}`);
  }
}
for (const field of fieldNames) {
  console.log(`${field} ${totals[field]}/${samples.length} (${totals[field] / samples.length * 100}%)`);
}
for (const field of fieldNames) assert.ok(totals[field] / samples.length >= .9, field+' 未达到 90%');




const details = extractRuleDetails('We are a distributor. Product: LED lamps. Please quote 600 pcs CIF Hamburg, Germany. CE certification required. Payment by T/T. Transfer to a third-party account.');
assert.equal(Object.keys(details).length,10);
assert.equal(details.买家身份.value,'We are a distributor');
assert.equal(details.品类.value,'LED lamps');
assert.equal(details.目的港.value,'Hamburg');
assert.equal(details.认证要求.value,'CE');
assert.match(details.异常信号.value,/third-party account/);
assert.equal(details.买家意图.value,'问价');
assert.equal(details.数量.source,'rule');
assert.equal(extractRuleDetails('FOB Ningbo for 100 pcs.').目的港.status,'missing');
assert.equal(extractRuleDetails('Please deliver to us.').目的国.status,'missing');
assert.equal(extractRuleDetails('Net 60 is not acceptable. Please use T/T.').付款方式.value,'T/T');
assert.equal(extractRuleDetails('CE is not required.').认证要求.status,'missing');
assert.equal(extractRuleDetails('Delivery is 60 days after shipment.').付款方式.status,'missing');
assert.equal(extractRuleDetails('Price USD 4.50; Qty: 720.').数量.value,'720');
assert.equal(grade(extract('For 100 pcs, terms are Net 60.')).level,'yellow');

const heldOut = extractRuleDetails('Delivery time is 25 days. Payment terms: 75 days. Ship to Mexico.');
assert.equal(heldOut.付款方式.value,'75 days');
assert.equal(heldOut.目的国.value,'Mexico');
assert.equal(heldOut.数量.status,'missing');
assert.equal(grade(fieldValues(heldOut)).level,'yellow');

const ambiguous = extractRuleDetails('Please quote 100 pcs or 200 pcs, FOB or CIF.');
assert.deepEqual(ambiguous.数量.candidates,['100','200']);
assert.deepEqual(ambiguous.贸易术语.candidates,['FOB','CIF']);
assert.equal(fieldValues(ambiguous).数量,undefined);

const blankModel = Object.fromEntries(Object.keys(details).map(field=>[field,null]));
const quoteOptions = '¿Puede cotizar 500 piezas o 800 piezas, FOB o CIF? Condiciones de pago y destino pendientes.';
const wrongPayment = await extractWithModel(quoteOptions, async ()=>({...blankModel, 付款方式:'FOB'}));
assert.equal(wrongPayment.付款方式.status,'missing');
assert.equal(wrongPayment.贸易术语.value,null);
const modelOnly = await extractWithModel('Our old quote was for 600 pcs. Please quote the revised order for 700 pcs on FOB terms.',
  async ()=>({...blankModel, 数量:'700'}));
assert.equal(modelOnly.数量.value,'700');
assert.equal(modelOnly.贸易术语.value,null);
await assert.rejects(extractWithModel(quoteOptions, async ()=>({...blankModel, unknown:'unexpected'})),TypeError);
await assert.rejects(extractWithModel(quoteOptions, async ()=>({...blankModel, 数量:700})),TypeError);
await assert.rejects(extractWithModel(quoteOptions, async ()=>({付款方式:'T/T'})),TypeError);
const mocked = await extractWithModel('From: Jamie Rowan <buyer@example.test>\nSubject: RFQ\n\nWe need 5,000 pcs of LED lamps, FOB. Contact Jamie Rowan at +1 202 555 0132.\nBest regards,\nJamie Rowan\n-----Original Message-----\nPrior body', async request=>{
  assert.match(request.instructions,/付款方式/);
  assert.equal(request.text,'We need 5,000 pcs of LED lamps, FOB. Contact [姓名] at [电话].');
  return JSON.stringify({...blankModel, 数量:'5000', 品类:'LED lamps'});
});
assert.equal(mocked.数量.source,'model');
assert.equal(mocked.品类.source,'model');
assert.equal(mocked.品类.confidence,'unverified');
console.log('扩展检查通过：十字段校验、模型结果独立、脱敏与空值。');
