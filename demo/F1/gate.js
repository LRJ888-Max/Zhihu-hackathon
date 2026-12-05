import assert from 'node:assert/strict';
import {clean, prepareInquiry} from './clean.js';
import {buyerDomain} from '../F13/domain.js';

const cases = [
  [
    "We need a quote. Please use buyer@example.test.",
    "We need a quote. Please use [邮箱]."
  ],
  [
    "请报价五百件，邮箱是 sales+rfq@example.test。",
    "请报价五百件，邮箱是 [邮箱]。"
  ],
  [
    "请报价 1,200 件便携灯。采购邮箱：采购＠example.test。备用邮箱：доставка@example.test。",
    "请报价 1,200 件便携灯。采购邮箱：[邮箱]。备用邮箱：[邮箱]。"
  ],
  [
    "We need 800 units. Call +1 415 555 0135.",
    "We need 800 units. Call [电话]."
  ],
  [
    "尽快给下报价，联系电话 13800001111。",
    "尽快给下报价，联系电话 [电话]。"
  ],
  [
    "Please confirm the lead time. My number is (212) 555-0183.",
    "Please confirm the lead time. My number is [电话]."
  ],
  [
    "Necesitamos factura. Teléfono +34 612 345 678.",
    "Necesitamos factura. Teléfono [电话]."
  ],
  [
    "Merci de rappeler au +33 6 12 34 56 78.",
    "Merci de rappeler au [电话]."
  ],
  [
    "Precisamos de cotação. +55 11 91234 5678.",
    "Precisamos de cotação. [电话]."
  ],
  [
    "Please quote 300 pieces.\nBest regards,\nSynthetic Name",
    "Please quote 300 pieces."
  ],
  [
    "需要按 FOB 报价。\r\n此致\r\n测试人名",
    "需要按 FOB 报价。"
  ],
  [
    "Puede cotizar 400 unidades.\nSaludos cordiales,\nNombre Ficticio",
    "Puede cotizar 400 unidades."
  ],
  [
    "Nous souhaitons 200 pièces.\nCordialement,\nNom fictif",
    "Nous souhaitons 200 pièces."
  ],
  [
    "Precisamos de 250 peças.\nAtenciosamente,\nNome fictício",
    "Precisamos de 250 peças."
  ],
  [
    "We would like 720 pcs.\n-----Original Message-----\nFake sender",
    "We would like 720 pcs."
  ],
  [
    "我想先采购 500 台。\n转发邮件\n旧内容",
    "我想先采购 500 台。"
  ],
  [
    "Veuillez coter 150 pièces.\nLe vendredi a écrit :\nAncienne commande",
    "Veuillez coter 150 pièces."
  ],
  [
    "Cote 300 caixas.\nEm terça escreveu:\nPedido antigo",
    "Cote 300 caixas."
  ],
  [
    "Need 400 pieces.\n> Old quote 120 pieces\n> Old sender",
    "Need 400 pieces."
  ],
  [
    "Request a quotation for 500 pcs.\nConfidentiality notice: This email is confidential.",
    "Request a quotation for 500 pcs."
  ],
  [
    "请核实交期，海湾贸易公司。\n免责声明：本邮件仅供收件人使用。",
    "请核实交期，海湾贸易公司。"
  ],
  [
    "My name is Casey Hart from Harbor Supply Ltd. Please quote 500 pieces for Casey Hart.",
    "My name is [姓名] from Harbor Supply Ltd. Please quote 500 pieces for [姓名]."
  ],
  [
    "我叫陈晨，我们是青禾贸易公司。联系人：陈晨（采购）。请报价 900 件。",
    "我叫[姓名]，我们是青禾贸易公司。联系人：[姓名]（采购）。请报价 900 件。"
  ],
  [
    "Me llamo Inés de la Cruz. Necesitamos 600 piezas. Teléfono: 612 345 678.",
    "Me llamo [姓名]. Necesitamos 600 piezas. Teléfono: [电话]."
  ],
  [
    "Je m’appelle Élodie Dupont. Merci de chiffrer 800 pièces. Téléphone : 06 12 34 56 78.",
    "Je m’appelle [姓名]. Merci de chiffrer 800 pièces. Téléphone : [电话]."
  ],
  [
    "Meu nome é João Pereira. Precisamos de 1.200 peças. Telefone: (11) 91234-5678.",
    "Meu nome é [姓名]. Precisamos de 1.200 peças. Telefone: [电话]."
  ],
  [
    "联系人为刘敏，请报价 800 件。邮箱 info＠secure．example．test，电话：＋８６ １３８００００１１１１。",
    "联系人为[姓名]，请报价 800 件。邮箱 [邮箱]，电话：[电话]。"
  ],
  [
    "Use +44 (0)20 7946 0123 ext. 104. Qty: 7,500. Payment: Net 90.",
    "Use [电话]. Qty: 7,500. Payment: Net 90."
  ],
  [
    "Contact person: Jamie Rowan.\nWe need 800 units by 2026-12-10, T/T, PO 312-445.",
    "Contact person: [姓名].\nWe need 800 units by 2026-12-10, T/T, PO 312-445."
  ],
  [
    "Quote 550 units for Jamie Rowan.\nBest regards, Jamie Rowan\nHarbor Supply Ltd\nmail@example.test",
    "Quote 550 units for [姓名]."
  ],
  [
    "Quote 550 units for Jamie Rowan.\nBest regards,\nJamie Rowan\nHarbor Supply Ltd\nmail@example.test",
    "Quote 550 units for [姓名]."
  ],
  [
    "From: Jamie Rowan <buyer@example.test>\nSent: Monday\nTo: supplier@example.test\nSubject: RFQ\n\nQuote 400 pieces for Jamie Rowan.",
    "Quote 400 pieces for [姓名]."
  ],
  [
    "We need 700 tools, T/T.\n\nFrom: Old Sender <old@example.test>\nSent: Monday\nTo: supplier@example.test\nSubject: old RFQ\n\nNeed 10 tools.",
    "We need 700 tools, T/T."
  ],
  [
    "采购 900 件，目的国：巴西。\n——原始邮件——\n采购 5 件，发件人旧邮箱 old@example.test。",
    "采购 900 件，目的国：巴西。"
  ],
  [
    "Please update the quote.\n> Last week we requested a different size.\n> Another line of history.\n> 500 pcs per order qualifies.\nWe’ll buy 950 pieces, FOB.",
    "Please update the quote.\n> 500 pcs per order qualifies.\nWe’ll buy 950 pieces, FOB."
  ],
  [
    "We need 450 pieces from Germany.\nProduct: PCB assembly.\nDelivery code: 020 123 456.",
    "We need 450 pieces from Germany.\nProduct: PCB assembly.\nDelivery code: 020 123 456."
  ],
  [
    String.raw`Keep the literal \n in the label and use C:\new\parts for the drawings.`,
    String.raw`Keep the literal \n in the label and use C:\new\parts for the drawings.`
  ]
];
for (const [index, [input,want]] of cases.entries()) {
  assert.equal(clean(input),want,'Privacy fixture '+(index+1));
}
const pasted = prepareInquiry('From: Jamie Rowan <buyer@current.example.test>\nTo: supplier@example.test\nSubject: RFQ\n\nQuote 600 units for Jamie Rowan.\nFrom: Old Buyer <old@outlook.com>\nSent: Monday\nTo: supplier@example.test\nSubject: Old quote\n\nHistorical body.');
assert.equal(pasted.text,'Quote 600 units for [姓名].');
assert.equal(buyerDomain(pasted.domainSource),'current.example.test');
assert.deepEqual(pasted.buyerContact,{name:'Jamie Rowan',email:'buyer@current.example.test'});

const qq = prepareInquiry('Jamie Rowan requests 600 units. Payment before shipment.','Jamie Rowan <buyer@qq.com>');
assert.equal(qq.text,'[姓名] requests 600 units. Payment before shipment.');
assert.equal(buyerDomain(qq.domainSource),'qq.com');
assert.deepEqual(qq.buyerContact,{name:'Jamie Rowan',email:'buyer@qq.com'});

const addressOnly = prepareInquiry('From: Quoted Name <other@example.test>\n\nPlease quote 600 units.','buyer@example.test');
assert.deepEqual(addressOnly.buyerContact,{name:null,email:'buyer@example.test'});

const company = prepareInquiry('Harbor Supply Ltd needs 600 pieces for Rotterdam.','Harbor Supply Ltd <buyer@example.test>');
assert.equal(company.text,'Harbor Supply Ltd needs 600 pieces for Rotterdam.');
assert.equal(buyerDomain(company.domainSource),'example.test');

const footer = prepareInquiry('Quote 600 units. Payment before shipment.\nBest regards,\nJamie Rowan\nbuyer@example.test\n> old@outlook.com');
assert.equal(footer.text,'Quote 600 units. Payment before shipment.');
assert.equal(buyerDomain(footer.domainSource),'example.test');
assert.equal(footer.buyerContact,null);
console.log('F1 clean and redact: '+cases.length+'/'+cases.length);


const chatCases = [
  [
    '[12/2/26, 14:30:15] Thabo Mokoena: Hello, we need 500 pcs.\n[2026-12-02 14:30] +27 82 555 0198: Please quote CIF Durban for Thabo Mokoena.\n2026/12/2 14:30 - Thabo (+27 82 555 0198): Attached is our POP. Call +27 82 555 0198 or write to demo@example.test.',
    'Hello, we need 500 pcs.\nPlease quote CIF Durban for [姓名].\nAttached is our POP. Call [电话] or write to [邮箱].',
    {phone:'+27 82 555 0198',whatsapp:'27825550198',name:'Thabo'}
  ],
  [
    'Please quote 500 pcs.\nBest regards,\nDemo Buyer\nTel: +27 11 555 0198\n> WhatsApp: +1 202 555 0199\n-----Original Message-----\nWhatsApp: +1 202 555 0188',
    'Please quote 500 pcs.',
    {phone:'+27 11 555 0198',whatsapp:'27115550198',name:null}
  ],
  [
    'Please quote 500 pcs.\nTel: 011 555 0198',
    'Please quote 500 pcs.\nTel: [电话]',
    {phone:'011 555 0198',whatsapp:null,name:null}
  ],
  [
    'Please quote 500 pcs.\nWhatsApp: 00 27 11 555 0198',
    'Please quote 500 pcs.\nWhatsApp: [电话]',
    {phone:'00 27 11 555 0198',whatsapp:'27115550198',name:null}
  ],
  [
    '2026/12/2 14:30 - Old Name (+27 11 555 0198): Please quote for Demo Buyer at 27825550198 or call 011 555 0198.',
    'Please quote for [姓名] at [电话] or call [电话].',
    {phone:'+27825550198',whatsapp:'27825550198',name:'Demo Buyer'},
    {whatsapp:'27825550198',phone:'+27825550198',name:'Demo Buyer'}
  ],
  [
    '2026-12-02 14:30: ordinary email text.\n> 27115550198\n>> Please call +27 11 555 0198.',
    '2026-12-02 14:30: ordinary email text.',
    null
  ],
  [
    'Please quote 500 pcs.\n电话：13812345678',
    'Please quote 500 pcs.\n电话：[电话]',
    {phone:'13812345678',whatsapp:'8613812345678',name:null}
  ]
];
for (const [raw,text,buyerPhone,source] of chatCases) {
  const result = prepareInquiry(raw,undefined,source);
  assert.equal(result.text,text);
  assert.deepEqual(result.buyerPhone,buyerPhone);
}
console.log('F1 WhatsApp and buyer phone: '+chatCases.length+'/'+chatCases.length);
