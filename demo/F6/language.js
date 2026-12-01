const languageWords = {
  en:/\b(?:we|our|please|could|would|need|buy|order|payment|terms|ship|delivery|quote|quotation|first|pieces|units|require|send|hello|thanks|before|after|confirm|follow up)\b/gi,
  es:/\b(?:necesitamos|solicitamos|puede|enviar|envíe|cotizar|cotización|pago|entrega|pedido|piezas|saludos|gracias|favor|confirmar|catálogo|modalidades|después|nuestro|días|hola|contactarnos|solicitud|información|detalles)\b/gi,
  fr:/\b(?:nous|souhaitons|merci|devis|paiement|livraison|commande|pièces|jours|pouvez|confirmer|cordialement|virement|quel|votre|adresse|première|après|certification|bonjour|reçu)\b/gi,
  pt:/\b(?:precisamos|pagamento|cotação|atenciosamente|peças|nosso|após|obrigado|poderia|favor|enviar|entrega|pedido|dias|transferência|aquele|certificação|envio|prazo|responderemos|quais|podemos|agradecemos|contato|recebemos|seu)\b/gi
};

export function inquiryLanguage(text) {
  const content = text.normalize('NFKC').replace(/\[(?:邮箱|电话|姓名)\]/g,'');
  const han = content.match(/\p{Script=Han}/gu)?.length ?? 0;
  const words = content.match(/\p{Script=Latin}{2,}/gu)?.length ?? 0;
  const scores = Object.entries(languageWords).map(([language, pattern])=>[language, content.match(pattern)?.length ?? 0]);
  scores.sort((a,b)=>b[1]-a[1]);
  if (han >= 2 && (han >= words || scores[0][1] === 0)) return 'zh';
  const [[language, score], [, runnerUp]] = scores;
  if (score > runnerUp) return language;
  return han && score===0 ? 'zh' : null;
}
