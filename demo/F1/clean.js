const previous = /^[^\S\n]*(?:[-—_=]{2,}[^\S\n]*(?:Original Message|Forwarded message|Mensaje original|Message d.origine|Mensagem original)|Begin forwarded message[^\S\n]*:|On .+ wrote:|El .+ escribió:|Le .+ a écrit[^\S\n]*:|Em .+ escreveu:|(?:[-—_=]{2,}[^\S\n]*)?(?:转发邮件|原始邮件)[^\S\n]*[-—_=:：]*[^\S\n]*$)/im;
const disclaimer = /^[^\S\n]*(?:免责声明[：:]?|confidentiality notice[: ]|this (?:e-?mail|message) and (?:any|its) attachments\b|aviso de confidencialidad[: ]|avis de confidentialité[: ]|aviso de confidencialidade[: ])/im;
const signature = /^[^\S\n]*(?:--[^\S\n]*|(?:best regards|kind regards|regards|sincerely|thanks|saludos(?: cordiales)?|cordialement|bien cordialement|atenciosamente|cumprimentos|此致|敬礼)[^\S\n]*(?:[,，!！。])?)[^\S\n]*$/im;
const inlineSignature = /^[^\S\n]*(?:best regards|kind regards|regards|sincerely|saludos(?: cordiales)?|cordialement|bien cordialement|atenciosamente|cumprimentos|此致|敬礼)[^\S\n]*[,，:：][^\S\n]*([^\n]+)/im;
const senderLine = /^(?:from|de|expéditeur|发件人|寄件人)\s*[:：]\s*(.+)$/iu;
const otherHeader = /^(?:sent|date|to|cc|subject|enviado(?: em| el)?|para|asunto|assunto|envoyé|objet|à|发送时间|收件人|抄送|主题|日期)\s*[:：]/iu;
const mailbox = /[\p{Script=Latin}\p{M}\d.!#$%&'*+/=?^_‘’{}|~\x60-]+[@＠][\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?(?:[.．][\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?)+/giu;
const localPhone = /(?<![\dA-Z])(?:[+＋][０-９\d][０-９\d ().（）\u00a0\u202f-]{5,28}[０-９\d]|\b1[3-9]\d{9}|\(\d{3}\)[ -]?\d{3}[- ]\d{4}|\b\d{3}[- ]\d{3}[- ]\d{4})(?:[ \t]*(?:ext\.?|x|转|分机)[ \t]*\d{1,6})?(?![\dA-Z])/giu;
const labelledPhone = /(\b(?:tel(?:éfono|efone)?|tél(?:éphone)?|phone|mobile|cell(?:phone)?|celular|whatsapp)\.?[ \t]*[:：]?[ \t]*|(?:联系电话|手机号码|手机号|手机|电话|传真)(?:是|为)?[：: \t]*)([+＋]?[０-９\d(（][０-９\d ().（）\u00a0\u202f-]{5,28}[０-９\d](?:[ \t]*(?:ext\.?|x|转|分机)[ \t]*\d{1,6})?)/giu;
const company = /\b(?:inc|ltd|limited|llc|gmbh|sarl|sas|ltda|corp(?:oration)?|company|group|trading|logistics|supply|sales|support|team|department|équipe|equipo)\b|(?:公司|集团|供应链|部门|团队|采购部)/iu;
const possibleName = /^(?:\p{Script=Latin}[\p{Script=Latin}\p{M}.'’–-]*(?:[ \t]+\p{Script=Latin}[\p{Script=Latin}\p{M}.'’–-]*){0,4}|\p{Script=Han}{2,5})$/u;
const declaredName = /(?:\b(?:my name is|me llamo|mi nombre es|je m['’]appelle|mon nom est|meu nome é|chamo-me)[ \t]+|(?:联系人姓名|联系人|联络人|姓名|我叫)[ \t]*(?:是|为|[:：])?[ \t]*|\b(?:contact name|contact person|nombre de contacto|nom du contact|nome do contato)[ \t]*[:：][ \t]*)([\p{L}\p{M}.'’–-]+(?:[ \t]+[\p{L}\p{M}.'’–-]+){0,4}?)(?=[ \t]*(?:[,，。!?！？;；:：（(\n]|(?:\.(?:[ \t]|$))|$)|[ \t]+(?:from|and|with|de la empresa|de chez|da empresa|et je|e sou|y trabajo)\b)/giu;
const escapePattern = text=>text.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');

export function restorePastedLineBreaks(raw) {
  const text = raw.trim();
  if (!/(?<!\\)(?:\\r)?\\n(?:\\r)?\\n/.test(text)) return raw;
  const escaped = text.replace(/\r\n?|\n/g,'\\n');
  try {
    const decoded = JSON.parse(escaped.startsWith('"') ? escaped : '"'+escaped+'"').replace(/\r\n?/g,'\n');
    // Mixed input needs a newly visible mail boundary before decoding literal escapes.
    if (escaped !== text && ![previous,signature].some(marker=>marker.test(decoded) && !marker.test(text))) return raw;
    return decoded;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return raw;
  }
}

function currentMessage(raw) {
  const lines = restorePastedLineBreaks(raw).replace(/\r\n?/g,'\n').trim().split('\n');
  let sender;
  let topEnd = 0;
  let historyStart = lines.length;
  for (let i=0;i<lines.length;i++) {
    const header = lines[i].trimStart().match(senderLine);
    if (!header || !header[1].match(mailbox)) continue;
    let end = i+1;
    while (end<lines.length && otherHeader.test(lines[end].trimStart())) end++;
    if (i===0) {
      sender = header[1];
      topEnd = end;
    } else if (end >= i+3) {
      historyStart = i;
      break;
    }
  }
  const body = lines.slice(topEnd,historyStart).join('\n').split(previous)[0].split(disclaimer)[0];
  return {body, sender};
}

function rememberName(names, rawName) {
  if (!rawName) return;
  const name = rawName.trim().replace(/^["“]|["”.,，。]+$/g,'');
  if (possibleName.test(name) && !company.test(name)) names.add(name);
}

function phoneLooksValid(whole) {
  const main = whole.split(/[ \t]*(?:ext\.?|x|转|分机)[ \t]*/i)[0];
  const digits = main.normalize('NFKC').replace(/\D/g,'').length;
  return digits >= 7 && digits <= 15;
}

export function prepareInquiry(raw, sender) {
  const original = currentMessage(raw);
  const names = new Set();
  const contact = sender || original.sender;
  const namedAddress = contact?.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/u);
  const senderName = namedAddress?.[1].trim().replace(/^["“]|["”]$/g,'');
  const senderEmail = (namedAddress?.[2] ?? contact)?.match(mailbox)?.[0];
  const buyerContact = senderEmail ? {name:senderName || null, email:senderEmail} : null;
  rememberName(names,namedAddress?.[1]);

  const unquoted = original.body.split('\n').filter(line=>!(/^[^\S\n]*>/.test(line) && !/^[^\S\n]*>\s*\d/.test(line))).join('\n');
  const footer = unquoted.match(signature);
  const inline = unquoted.match(inlineSignature);
  let body = unquoted;
  if (inline && (!footer || inline.index < footer.index) && possibleName.test(inline[1].trim().replace(/[.,，。]+$/g,''))) {
    rememberName(names,inline[1]);
    body = body.slice(0,inline.index);
  } else if (footer) {
    rememberName(names,unquoted.slice(footer.index+footer[0].length).trim().split('\n')[0]);
    body = body.slice(0,footer.index);
  }
  for (const match of body.matchAll(declaredName)) rememberName(names,match[1]);

  let text = body.replace(mailbox,'[邮箱]')
    .replace(labelledPhone,(whole,label,phone)=>phoneLooksValid(phone) ? label+'[电话]' : whole)
    .replace(localPhone,phone=>phoneLooksValid(phone) ? '[电话]' : phone);
  for (const name of [...names].sort((first,second)=>second.length-first.length)) {
    const han = /^\p{Script=Han}+$/u.test(name);
    const pattern = han ? escapePattern(name) : '(?<![\\p{Script=Latin}\\p{M}])'+escapePattern(name)+'(?![\\p{Script=Latin}\\p{M}])';
    text = text.replace(new RegExp(pattern,'giu'),'[姓名]');
  }
  return {text:text.trim(), domainSource:senderEmail || contact || unquoted, buyerContact};
}

export function clean(raw) {
  return prepareInquiry(raw).text;
}
