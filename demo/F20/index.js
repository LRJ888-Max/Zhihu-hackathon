import data from './markets.json' with {type:'json'};

// 市场卡只做展示：给业务员看目的国的税率、汇率参考和政策变化。
// 红黄绿等级只由 F3 规则决定，这里的数据不进入 F3 / F5。

export const MARKET_DATA_VERSION = data.version;
export const MARKET_TOPICS = data.topics;

const markets = new Map(data.markets.map(market => [market.id, market]));
const byCountry = new Map();
for (const market of data.markets) {
  if (market.country) byCountry.set(market.country, market.id);
}
for (const [country, member] of Object.entries(data.euMembers)) byCountry.set(country, member.market);

// country 用 F2 canonicalDestination('目的国', …) 给出的标准国名，例如 'Vietnam'、'Germany'。
export function marketFor(country) {
  const id = byCountry.get(country);
  if (!id) return null;
  const market = markets.get(id);
  const member = data.euMembers[country];
  if (!member) return market;
  return {
    ...market,
    member: {country, nameZh: member.nameZh},
    facts: [{
      topic: '增值税',
      label: `${member.nameZh}增值税标准税率`,
      value: `${member.vatStandard}%`,
      note: '进口环节按（完税价格 + 关税）计征，B2B 买家通常可以抵扣。',
      sources: [data.euVatSource]
    }, ...market.facts.filter(fact => fact.topic !== '增值税')]
  };
}

// 卡片上要显示的数据日期：用来提醒「这是哪天的参考值」，汇率尤其要带日期。
export function fxLine(market) {
  if (!market?.fx) return null;
  const {display, date, source} = market.fx;
  return `${display}（${date}，${source.name}）`;
}

// 资料日期距今超过 maxDays 的条目，供界面标「可能过时」或提醒维护者更新。
export function staleFacts(market, today = new Date(), maxDays = 365) {
  const limit = today.getTime() - maxDays * 86400000;
  return market.facts.filter(fact => fact.sources.every(source => Date.parse(source.date.length === 7 ? source.date + '-01' : source.date) < limit));
}
