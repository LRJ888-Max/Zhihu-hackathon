const countryAliases = {
  Australia:['澳大利亚','澳洲'], Belgium:['Belgique','Bélgica','比利时'], Brazil:['Brasil','巴西'], Canada:['加拿大'], Chile:['智利'],
  China:['中国'], Egypt:['埃及'], France:['Francia','França','法国'], Germany:['Alemania','Allemagne','Alemanha','德国'], India:['印度'],
  Indonesia:['印度尼西亚','印尼'], Italy:['意大利'], Japan:['日本'], Malaysia:['马来西亚'],
  Mexico:['México','墨西哥'], Netherlands:['the Netherlands','Países Baixos','Pays-Bas','Países Bajos','荷兰'], Nigeria:['尼日利亚'],
  Pakistan:['巴基斯坦'], Philippines:['the Philippines','菲律宾'], Poland:['波兰'],
  'Saudi Arabia':['沙特阿拉伯','沙特'], Portugal:['葡萄牙'], Singapore:['新加坡'], 'South Africa':['Afrique du Sud','Sudáfrica','África do Sul','Suid-Afrika','南非'],
  'South Korea':['Republic of Korea','韩国'], Spain:['España','Espanha','Espagne','西班牙'], Thailand:['泰国'],
  Turkey:['Türkiye','土耳其'], 'United Arab Emirates':['the UAE','UAE','阿联酋'],
  'United Kingdom':['the UK','UK','英国'], 'United States':['United States of America','the USA','the US','USA','US','美国'],
  Vietnam:['Viet Nam','越南'],
  Zimbabwe:['Zimbabue','Zimbábue','津巴布韦'], Zambia:['Zambie','Zâmbia','赞比亚'], Malawi:['Malaui','Maláui','马拉维'],
  Botswana:['Botsuana','博茨瓦纳'], Lesotho:['Lesoto','莱索托'], Eswatini:['Swaziland','Suazilandia','Essuatíni','斯威士兰'],
  Mozambique:['Moçambique','莫桑比克'], Angola:['安哥拉'], Namibia:['Namibie','Namíbia','纳米比亚'],
  'DR Congo':['Democratic Republic of the Congo','DRC','RDC','RD Congo','République démocratique du Congo','República Democrática do Congo','刚果（金）','刚果(金)','刚果民主共和国'],
  Kenya:['Kenia','Quênia','肯尼亚'], Tanzania:['Tanzanie','Tanzânia','坦桑尼亚'], Ethiopia:['Etiopía','Éthiopie','Etiópia','埃塞俄比亚']
};

const portNames = {
  Hamburg:['Hamburgo','Hambourg','汉堡'], Rotterdam:['Roterdã','鹿特丹'], 'Los Angeles':['洛杉矶'],
  'Long Beach':['长滩'], 'New York':['纽约'], 'São Paulo':['Sao Paulo','圣保罗'],
  Chennai:['金奈'], Sydney:['悉尼'], Manila:['马尼拉'], Portugal:['葡萄牙'], Singapore:['新加坡'],
  'Ho Chi Minh City':['胡志明市'], 'Jebel Ali':['杰贝阿里'], Dubai:['迪拜'],
  Felixstowe:['费利克斯托'], Ningbo:['宁波'], Shanghai:['上海'], Shenzhen:['深圳'],
  Qingdao:['青岛'], Guangzhou:['广州'], Xiamen:['厦门'], Tianjin:['天津'],
  Durban:['德班'], 'Cape Town':['Ciudad del Cabo','Le Cap','Cidade do Cabo','开普敦'],
  'Port Elizabeth':['Gqeberha','伊丽莎白港','格贝哈'], 'Walvis Bay':['鲸湾港','沃尔维斯湾'],
  Maputo:['马普托'], 'Dar es Salaam':['达累斯萨拉姆'], Mombasa:['蒙巴萨'], Lagos:['Apapa','拉各斯','阿帕帕','阿帕帕港']
};

function catalogue(entries) {
  const names = Object.entries(entries).flatMap(([canonical, aliases]) =>
    [canonical, ...aliases].map(alias => [alias.normalize('NFKC').toLowerCase(), canonical]));
  const aliases = new Map(names);
  const pattern = [...aliases.keys()].sort((a,b)=>b.length-a.length).map(alias => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const before = /^(?!\p{Script=Han})\p{L}/u.test(alias) ? '(?<!\\p{L})' : '';
    const after = /(?:(?!\p{Script=Han})\p{L})$/u.test(alias) ? '(?!\\p{L})' : '';
    return before+escaped+after;
  }).join('|');
  return {aliases, pattern};
}

const countries = catalogue(countryAliases);
const ports = catalogue(portNames);

export function canonicalDestination(field, value) {
  const {aliases} = field==='目的国' ? countries : ports;
  return aliases.get(value.normalize('NFKC').toLowerCase()) ?? value;
}

export function marketName(value) {
  const canonical = canonicalDestination('目的国',value);
  return Object.hasOwn(countryAliases,canonical)
    ? countryAliases[canonical].find(name=>/\p{Script=Han}/u.test(name)) ?? canonical
    : canonical;
}

function matches(text, context, {aliases, pattern}, after='') {
  return [...text.matchAll(new RegExp(context+'\\s*('+pattern+')'+after, 'giu'))]
    .filter(match => match[1] !== 'us')
    .map(match => aliases.get(match[1].normalize('NFKC').toLowerCase()));
}

export function destinations(text) {
  const shipTo = /(?:\b(?:ship(?:ping)?|deliver(?:y)?|send)\s+to\b|\bdestination(?:\s+country)?\s*[:=]|\b(?:consignee\s+country|target\s+market)\s*[:=]|目的国(?:家)?\s*[:：为]?|目标市场\s*[:：为]?|发往|运往|交付(?:到|至)|送(?:到|至)|\b(?:envío a|envio para|livraison (?:en|au|aux|à))\b|\b(?:país de destino|pays de destination)\s*[:=])/.source;
  const portTo = /(?:\bdestination\s+port\s*[:=]|\bport\s+of\s+discharge\s*[:=]|\bPOD\s*[:=]|目的港\s*[:：为]?|卸货港\s*[:：为]?)/.source;
  const deliveredAt = /(?<![a-z])(?:CIF|CFR|CPT|CIP|DAP|DPU|DDP)(?![a-z])(?:\s+to)?/.source;
  const address = '(?:'+shipTo+'|'+portTo+'|'+deliveredAt+')';
  const country = matches(text, address, countries);
  country.push(...matches(text, /\b(?:quote|quotation)\b[^.!?;\n]{0,55}?\bto\b/.source,countries,
    /\s+on\s+(?:CIF|CFR|CPT|CIP|DAP|DPU|DDP)\s+terms\b/.source));
  const alternatives = address+'\\s*(?:'+countries.pattern+')\\s+(?:or|ou|o|或者|或)';
  country.push(...matches(text, alternatives, countries));
  const port = matches(text, portTo, ports);
  const townFirst = address+'\\s*(?:port of\\s+)?(?:'+ports.pattern+')';
  country.push(...matches(text, townFirst+'\\s*[,，/]\\s*', countries));

  // 收货地点不必然是卸货港；只有海运目的地条款或明确写了港口才填目的港。
  const seaDestination = /(?<![a-z])(?:CIF|CFR)(?![a-z])(?:\s+to)?/.source;
  port.push(...matches(text, '(?:'+portTo+'|'+seaDestination+'|'+shipTo+'\\s+port of)\\s*(?:port of\\s+)?', ports));
  return {country, port};
}












