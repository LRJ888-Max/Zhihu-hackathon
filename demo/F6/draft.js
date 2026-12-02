import {isTransitCorridor} from '../F3/rules.js';
import {allowed} from '../F7/guard.js';

const paymentReplies = {
  zh:['您好，感谢您的询盘。','您好，已收到您的采购需求。','请问您希望采用什么付款方式？','请告知目的国和目的港。','核对后我们会回复下一步安排。'],
  en:['Hello, thank you for your inquiry.','Hello, we received your inquiry.','What payment terms would you prefer?','Please confirm the destination country and port.','We will review the details and follow up.'],
  es:['Hola, gracias por su consulta.','Hola, hemos recibido su solicitud.','¿Qué condiciones de pago prefiere?','Por favor, confirme el país y el puerto de destino.','Revisaremos los detalles antes de responder.'],
  fr:['Bonjour, merci pour votre demande.','Bonjour, nous avons bien reçu votre demande.','Quelles modalités de paiement préférez-vous ?','Merci de confirmer le pays et le port de destination.','Nous examinerons les détails avant de vous répondre.'],
  pt:['Olá, agradecemos a sua consulta.','Olá, recebemos o seu pedido.','Quais condições de pagamento prefere?','Por favor, confirme o país e o porto de destino.','Vamos verificar os detalhes e responderemos em seguida.']
};

const orderReplies = {
  zh:{
    introduction:'我们已记录本次询盘中的采购要求', labels:['产品','数量','贸易术语','目的地'], separator:'、', period:'。',
    askQuantity:'请确认本次采购数量。', askProduct:'请提供产品型号或规格。'
  },
  en:{
    introduction:'We have noted the requested order details', labels:['product','quantity','trade term','destination'], separator:', ', period:'.',
    askQuantity:'Could you confirm the quantity for this order?', askProduct:'Could you share the product model or specifications?'
  },
  es:{
    introduction:'Hemos tomado nota de los datos de su consulta', labels:['producto','cantidad','término comercial','destino'], separator:', ', period:'.',
    askQuantity:'¿Puede confirmar la cantidad de este pedido?', askProduct:'¿Puede indicar el modelo o las especificaciones del producto?'
  },
  fr:{
    introduction:'Nous avons bien noté les détails de votre demande', labels:['produit','quantité','terme commercial','destination'], separator:', ', period:'.',
    askQuantity:'Pouvez-vous confirmer la quantité de cette commande ?', askProduct:'Pouvez-vous préciser le modèle ou les caractéristiques du produit ?'
  },
  pt:{
    introduction:'Anotamos os detalhes da sua consulta', labels:['produto','quantidade','termo comercial','destino'], separator:', ', period:'.',
    askQuantity:'Pode confirmar a quantidade deste pedido?', askProduct:'Pode informar o modelo ou as especificações do produto?'
  }
};

function orderRecap(fields, lang, greeting) {
  const {introduction, labels, separator, period} = orderReplies[lang];
  const values = [fields.品类, fields.数量, fields.贸易术语, fields.目的港 || fields.目的国];
  const details = values.flatMap((value,index)=>{
    if (typeof value !== 'string') return [];
    const text = value.normalize('NFKC').trim();
    if (text.length > 80 || !/^[\p{L}\p{M}\p{N} (),’'/&-]+$/u.test(text)) return [];
    const detail = labels[index]+' '+text;
    return allowed(greeting+' '+detail,lang) ? [detail] : [];
  });
  return details.length ? introduction+' ('+details.join(separator)+')'+period : '';
}

const chooseQuantity = {
  zh:'请确认本次采购数量是{options}中的哪一项。',
  en:'Which order quantity should we use, {options}?',
  es:'¿Qué cantidad debemos usar para el pedido, {options}?',
  fr:'Quelle quantité faut-il retenir pour la commande, {options} ?',
  pt:'Qual quantidade devemos considerar para o pedido, {options}?'
};

const transitQuestions = {
  zh:'请确认清关代理和陆运段由谁负责。',
  en:'Could you confirm who will handle customs clearance and the overland transport leg?',
  es:'¿Puede confirmar quién se encargará del despacho aduanero y del tramo de transporte terrestre?',
  fr:'Pouvez-vous confirmer qui prendra en charge le dédouanement et le transport terrestre ?',
  pt:'Pode confirmar quem ficará responsável pelo desembaraço aduaneiro e pelo transporte terrestre?'
};

export function draftQuestions(fields, hits, lang, details) {
  const [, , askPayment, askDestination] = paymentReplies[lang];
  const questions = hits.filter(hit=>hit.questions).map(hit=>({text:hit.questions[lang], hit}));
  if (!fields.付款方式) questions.push({text:askPayment, field:'付款方式'});
  if (!fields.目的国 && !fields.目的港) questions.push({text:askDestination, field:'目的国'});
  if (!fields.数量) {
    const options = details?.数量?.options;
    const text = options?.length
      ? chooseQuantity[lang].replace('{options}',new Intl.ListFormat(lang,{type:'disjunction'}).format(options))
      : orderReplies[lang].askQuantity;
    questions.push({text, field:'数量'});
  }
  if (!fields.品类) questions.push({text:orderReplies[lang].askProduct, field:'品类'});
  if (isTransitCorridor(fields.目的国,fields.目的港)) {
    questions.push({text:transitQuestions[lang], field:'内陆转运'});
  }
  const unique = new Map();
  for (const question of questions) {
    if (!unique.has(question.text)) unique.set(question.text,question);
  }
  return [...unique.values()].slice(0,3);
}

export function draft(fields, hits, lang, version, details) {
  const [greeting, alternate, , , closing] = paymentReplies[lang];
  const opening = version%2 ? alternate : greeting;
  const recap = orderRecap(fields,lang,greeting);
  const followUps = draftQuestions(fields,hits,lang,details).map(question=>question.text);
  return [opening,recap,...followUps,closing].filter(Boolean).join('\n\n');
}
