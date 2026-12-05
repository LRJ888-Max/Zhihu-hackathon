import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canonicalDestination} from '../F2/destinations.js';
import {marketFor, fxLine, staleFacts, MARKET_DATA_VERSION} from './index.js';

const raw = readFileSync(new URL('./markets.json', import.meta.url), 'utf8');
const data = JSON.parse(raw);
const version = Date.parse(data.version);
assert.ok(!Number.isNaN(version), 'version 必须是 YYYY-MM-DD');

const kinds = new Set(data.sourceKinds);
const topics = new Set(data.topics);
const isoDate = /^\d{4}-\d{2}(-\d{2})?$/;
const monthsBefore = (date, months) => {
  const d = new Date(version);
  d.setUTCMonth(d.getUTCMonth() - months);
  return Date.parse(date.length === 7 ? date + '-01' : date) < d.getTime();
};

function checkSource(source, where) {
  assert.ok(source.name, where + ' 来源缺 name');
  assert.match(source.url, /^https:\/\//, where + ' 来源必须是 https 链接');
  assert.match(source.date, isoDate, where + ' 来源日期格式');
  assert.ok(kinds.has(source.kind), where + ' 来源类别不在 sourceKinds 里：' + source.kind);
  // 超过 12 个月的资料必须明说「可能过时」，不能装成新数据；仍然有效的法规原文除外。
  if (monthsBefore(source.date, 12)) assert.ok(['可能过时','现行法规'].includes(source.kind), where + ' 资料超过 12 个月，kind 必须是「可能过时」或「现行法规」');
}

checkSource(data.euVatSource, 'euVatSource');
const ids = new Set();
let factCount = 0;
for (const market of data.markets) {
  assert.ok(!ids.has(market.id), '市场 id 重复：' + market.id);
  ids.add(market.id);
  // 国名必须是 F2 能识别的标准国名，否则 F2 抽出目的国后找不到市场卡。
  if (market.country) assert.equal(canonicalDestination('目的国', market.nameZh), market.country, market.id + ' 的 nameZh 不能被 F2 映射到 ' + market.country);
  assert.ok(market.summary && market.region && market.asOf, market.id + ' 缺 summary / region / asOf');
  assert.ok(market.facts.length >= 4, market.id + ' 事实太少');
  for (const [index, fact] of market.facts.entries()) {
    const where = `${market.id}.facts[${index}]`;
    assert.ok(topics.has(fact.topic), where + ' topic 不在 topics 里：' + fact.topic);
    assert.ok(fact.label && fact.value, where + ' 缺 label / value');
    assert.ok(fact.sources.length >= 1, where + ' 没有来源');
    fact.sources.forEach((source, i) => checkSource(source, `${where}.sources[${i}]`));
    factCount++;
  }
  if (market.fx) {
    assert.ok(market.fx.rate > 0, market.id + ' 汇率必须是正数');
    assert.match(market.fx.date, /^\d{4}-\d{2}-\d{2}$/, market.id + ' 汇率必须带具体日期');
    assert.ok(market.fx.display.replace(/,/g,'').includes(String(market.fx.rate)), market.id + ' 汇率展示文本和数值不一致');
    checkSource(market.fx.source, market.id + '.fx');
  }
  for (const link of market.zhihu) {
    // 只收知乎问答，不收专栏（PRD 9.3）。
    assert.match(link.url, /^https:\/\/www\.zhihu\.com\/question\/\d+(\/answer\/\d+)?$/, market.id + ' 知乎链接只收问题或回答：' + link.url);
    assert.ok(link.title && link.status, market.id + ' 知乎链接缺标题或核对状态');
  }
  assert.ok(Array.isArray(market.unverified), market.id + ' 要列出没核实到的内容（可为空数组）');
}

// EU 成员国必须都能被 F2 识别，并且能取到市场卡。
for (const [country, member] of Object.entries(data.euMembers)) {
  assert.equal(canonicalDestination('目的国', member.nameZh), country, country + ' 不能被 F2 识别');
  const card = marketFor(country);
  assert.ok(card && card.member.country === country, country + ' 取不到 EU 市场卡');
  assert.equal(card.facts[0].value, member.vatStandard + '%');
}

// 税负示例：数字要算得对，避免文档和产品里出现算错的合计。
for (const example of data.examples) {
  const rates = example.parts.map(part => part.rate);
  const total = example.method === 'sum'
    ? rates.reduce((a, b) => a + b, 0)
    : (rates.reduce((acc, rate) => acc * (1 + rate / 100), 1) - 1) * 100;
  assert.ok(Math.abs(total - example.total) < 0.05, `${example.label}：算出 ${total.toFixed(2)}，写的是 ${example.total}`);
  assert.ok(marketFor(example.country), example.label + ' 的 country 取不到市场卡');
}

// 市场卡只展示，不能进入分级逻辑。
for (const file of ['../F3/rules.js', '../F5/grade.js']) {
  assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /F20\/|markets\.json/, file + ' 不应引用市场数据：等级只由规则决定');
}

// 公开仓库里不出现已有项目、客户和已砍功能的名字。
assert.doesNotMatch(raw, /店小力|dianxiaoli|Lifong|立丰|Lolawe|飞书|F30/i, 'markets.json 含不该公开的名称');

assert.equal(MARKET_DATA_VERSION, data.version);
assert.equal(marketFor('Atlantis'), null);
assert.equal(marketFor(canonicalDestination('目的国', '越南')).id, 'VN');
assert.match(fxLine(marketFor('United States')), /6\.705/);
const vn = data.markets.find(m => m.id === 'VN');
assert.equal(staleFacts(vn, new Date(data.version), 366).length, vn.facts.filter(f => f.sources.every(s => monthsBefore(s.date, 12))).length);

console.log(`市场知识库门禁通过：${data.markets.length} 个市场，${Object.keys(data.euMembers).length} 个欧盟成员国，${factCount} 条带来源的事实，${data.examples.length} 个税负示例。数据日期 ${data.version}。`);
