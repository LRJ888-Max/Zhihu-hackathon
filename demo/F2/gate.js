import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extract, extractRuleDetails, extractWithModel, fieldValues, quotedFields} from './extract.js';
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

const africanDestinations = [
  ['CIF Durban, South Africa.','South Africa','Durban'],
  ['CIF Cape Town, Afrique du Sud.','South Africa','Cape Town'],
  ['CIF Gqeberha, África do Sul.','South Africa','Port Elizabeth'],
  ['Please send to Zimbabwe.','Zimbabwe'],
  ['Destination country: Zâmbia.','Zambia'],
  ['Destination country: Malawi.','Malawi'],
  ['Destination country: Botswana.','Botswana'],
  ['Destination country: Lesotho.','Lesotho'],
  ['Destination country: Swaziland.','Eswatini'],
  ['CIF Maputo, Moçambique.','Mozambique','Maputo'],
  ['Destination country: Angola.','Angola'],
  ['CIF Walvis Bay, Namibia.','Namibia','Walvis Bay'],
  ['发往刚果（金）的货','DR Congo'],
  ['Destination country: RD Congo.','DR Congo'],
  ['CIF Mombasa, Kenya.','Kenya','Mombasa'],
  ['CIF Dar es Salaam, Tanzania.','Tanzania','Dar es Salaam'],
  ['CIF Apapa, Nigeria.','Nigeria','Lagos'],
  ['Destination country: Éthiopie.','Ethiopia'],
  ['发往南非的货','South Africa'],
  ['Destination country: Éthiopienne.',undefined]
];
for (const [text,country,port] of africanDestinations) {
  const fields = extract(text);
  assert.deepEqual([fields.目的国,fields.目的港],[country,port],text);
}
console.log('非洲目的国及港口：'+africanDestinations.length+' 项提取通过。');

const heldOut = extractRuleDetails('Delivery time is 25 days. Payment terms: 75 days. Ship to Mexico.');
assert.equal(heldOut.付款方式.value,'75 days');
assert.equal(heldOut.目的国.value,'Mexico');
assert.equal(heldOut.数量.status,'missing');
assert.equal(grade(fieldValues(heldOut)).level,'yellow');

const ambiguous = extractRuleDetails('Please quote 100 pcs or 200 pcs, FOB or CIF.');
assert.deepEqual(ambiguous.数量.candidates,['100','200']);
assert.deepEqual(ambiguous.贸易术语.candidates,['FOB','CIF']);
assert.equal(fieldValues(ambiguous).数量,undefined);

const blankModel = Object.fromEntries(Object.keys(details).map(field=>[field,quotedFields.includes(field)
  ? {status:'missing',value:null,quotes:[],options:[]} : null]));
const supported = (value, quote)=>({status:'extracted',value,quotes:[quote],options:[]});
const wrappedTerms = '30% deposit, balance\nbefore shipment';
const singleLineTerms = '30% deposit, balance before shipment';
const wrappedPayment = await extractWithModel('Payment terms: '+wrappedTerms+'.',async()=>({...blankModel,
  付款方式:supported(singleLineTerms,wrappedTerms)}));
assert.equal(wrappedPayment.付款方式.value,singleLineTerms);
assert.deepEqual(wrappedPayment.付款方式.quotes,[wrappedTerms]);
await assert.rejects(extractWithModel('Payment terms: '+wrappedTerms+'.',async()=>({...blankModel,
  付款方式:supported(singleLineTerms,singleLineTerms)})),TypeError);
const quoteOptions = '¿Puede cotizar 500 piezas o 800 piezas, FOB o CIF? Condiciones de pago y destino pendientes.';
await assert.rejects(extractWithModel(quoteOptions, async ()=>({...blankModel, 付款方式:supported('FOB','FOB o CIF')})),TypeError);
const africanModelText = 'Destination country: Swaziland. Final port of discharge: 德班.';
const africanModel = await extractWithModel(africanModelText,async()=>({...blankModel,
  目的国:supported('Swaziland','Destination country: Swaziland'),目的港:'德班'}));
assert.equal(africanModel.目的国.value,'Eswatini');
assert.equal(africanModel.目的港.value,'Durban');
assert.deepEqual(grade(fieldValues(africanModel),[],africanModelText).hits,[]);
const currentOrder = 'This order is for 300 boxes.';
const modelOnly = await extractWithModel('Last time we bought 140 boxes. '+currentOrder,
  async ()=>({...blankModel, 数量:supported('300',currentOrder)}));
assert.equal(modelOnly.数量.value,'300');
assert.deepEqual(modelOnly.数量.quotes,[currentOrder]);
assert.equal(modelOnly.贸易术语.value,null);
await assert.rejects(extractWithModel(currentOrder, async ()=>({...blankModel,数量:supported('140',currentOrder)})),TypeError);
const both = 'Please quote both 300 and 500 boxes.';
const multiple = await extractWithModel(both,async()=>({...blankModel,
  数量:{status:'ambiguous',value:null,quotes:[both],options:['300','500']}}));
assert.deepEqual(multiple.数量.options,['300','500']);
assert.equal(fieldValues(multiple).数量,undefined);
await assert.rejects(extractWithModel(quoteOptions, async ()=>({...blankModel, unknown:'unexpected'})),TypeError);
await assert.rejects(extractWithModel(quoteOptions, async ()=>({...blankModel, 数量:700})),TypeError);
await assert.rejects(extractWithModel(quoteOptions, async ()=>({付款方式:'T/T'})),TypeError);
const mocked = await extractWithModel('From: Jamie Rowan <buyer@example.test>\nSubject: RFQ\n\nWe need 5,000 pcs of LED lamps, FOB. Contact Jamie Rowan at +1 202 555 0132.\nBest regards,\nJamie Rowan\n-----Original Message-----\nPrior body', async request=>{
  assert.equal(request.text,'We need 5,000 pcs of LED lamps, FOB. Contact [姓名] at [电话].');
  return JSON.stringify({...blankModel, 数量:supported('5000','We need 5,000 pcs of LED lamps, FOB.'), 品类:'LED lamps'});
});
assert.equal(mocked.数量.source,'model');
assert.equal(mocked.品类.source,'model');
assert.equal(mocked.品类.confidence,'unverified');
console.log('扩展检查通过：十字段校验、模型结果独立、脱敏与空值。');
