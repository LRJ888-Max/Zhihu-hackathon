// 由 markets.json 生成人读版 docs/分地区市场知识库.md，保证文档和产品数据是同一份。
// 用法（在 demo/ 下）：node F20/render.js          写文件
//                      node F20/render.js --check  只检查文档是否已和数据同步（门禁用）
import {readFileSync, writeFileSync} from 'node:fs';

const data = JSON.parse(readFileSync(new URL('./markets.json', import.meta.url), 'utf8'));
const target = new URL('../../docs/分地区市场知识库.md', import.meta.url);

const cell = text => String(text ?? '—').replace(/\|/g, '／').replace(/\n/g, ' ');
const first = (market, topic) => market.facts.find(fact => fact.topic === topic);
const sourceText = source => `[${source.name}](${source.url})（${source.date}${source.dateType === '检索日' ? ' 检索' : ''}，${source.kind}）`;

const lines = [];
lines.push('# 分地区市场知识库（F20 地区经营数据卡）', '');
lines.push(`> 本文由 \`demo/F20/markets.json\` 自动生成（\`node F20/render.js\`），不要手改。数据日期 **${data.version}**。`, '');
lines.push(data.purpose, '');
lines.push(`**${data.disclaimer}**`, '');
lines.push('## 怎么读', '');
lines.push('- 每条事实都带来源链接、资料日期和来源类别。来源类别：');
lines.push('  - **官方**：政府、海关、央行、WTO 等的原始页面；');
lines.push('  - **现行法规**：官方发布超过一年但至今有效的法规或公告；');
lines.push('  - **二手**：律所、会计师事务所、媒体、银行等转述；');
lines.push('  - **可能过时**：超过一年的二手资料，或无法确认现在是否仍然有效。');
lines.push('- 日期后标「检索」的，表示资料没写发布日期，记录的是核对日期。');
lines.push('- 汇率只是参考值，**不写进任何规则**，展示时带日期和来源。能用中国外汇交易中心人民币汇率中间价的都用它。');
lines.push('- 市场卡只做展示，**不参与红黄绿判定**。', '');

lines.push('## 速查表', '');
lines.push('| 市场 | 关税 | 对华附加 | 增值税等 | 小额包裹 | 汇率参考 |');
lines.push('|---|---|---|---|---|---|');
for (const market of data.markets) {
  const duty = first(market, '关税');
  const extra = first(market, '对华附加');
  const vat = market.id === 'EU' ? {value: Object.values(data.euMembers).map(m => `${m.nameZh} ${m.vatStandard}%`).join('、')} : first(market, '增值税');
  const parcel = first(market, '小额包裹');
  lines.push(`| ${market.nameZh} | ${cell(duty?.label + '：' + duty?.value)} | ${cell(extra?.value)} | ${cell(vat?.value)} | ${cell(parcel?.value)} | ${cell(market.fx?.display + '（' + market.fx?.date + '）')} |`);
}
lines.push('');

lines.push('## 一票服装大概要交多少税', '');
lines.push('| 情形 | 组成 | 合计 | 说明 |');
lines.push('|---|---|---|---|');
for (const example of data.examples) {
  const parts = example.parts.map(part => `${part.label} ${part.rate}%`).join(example.method === 'sum' ? ' + ' : ' → ');
  const how = example.method === 'sum' ? '相加' : '连乘：(1+关税)×(1+增值税)−1';
  lines.push(`| ${example.label} | ${parts}（${how}） | ≈ ${example.total}% | ${cell(example.note)} |`);
}
lines.push('');

for (const region of [...new Set(data.markets.map(m => m.region))]) {
  lines.push(`## ${region}`, '');
  for (const market of data.markets.filter(m => m.region === region)) {
    lines.push(`### ${market.nameZh}`, '');
    lines.push(`**一句话**：${market.summary}`, '');
    if (market.id === 'EU') {
      lines.push(`**各国增值税标准税率**：${Object.values(data.euMembers).map(m => `${m.nameZh} ${m.vatStandard}%`).join('、')}（来源：${sourceText(data.euVatSource)}）`, '');
    }
    for (const fact of market.facts) {
      lines.push(`- **${fact.topic} · ${fact.label}**：${fact.value}`);
      if (fact.note) lines.push(`  - ${fact.note}`);
      lines.push(`  - 来源：${fact.sources.map(sourceText).join('；')}`);
    }
    if (market.fx) lines.push(`- **汇率参考**：${market.fx.display}（${market.fx.date}，${sourceText(market.fx.source)}）`);
    lines.push('');
    if (market.tips.length) {
      lines.push('**看询盘时注意**', '');
      market.tips.forEach(tip => lines.push(`- ${tip}`));
      lines.push('');
    }
    lines.push('**知乎延伸阅读**（标题来自搜索结果，未登录核对；机构号的回答只能当参考，不能选作答主）', '');
    if (market.zhihu.length) market.zhihu.forEach(link => lines.push(`- [${link.title}](${link.url})：${link.why}。${link.account}。`));
    else lines.push('- 暂无合适的问答页。');
    lines.push('');
    if (market.unverified.length) {
      lines.push(`**没核实到**：${market.unverified.join('；')}。`, '');
    }
  }
}

lines.push('## 维护', '');
lines.push('1. 改 `demo/F20/markets.json`，同时更新来源链接和日期；汇率整体更新时把 `version` 改成当天。');
lines.push('2. 在 `demo/` 下运行 `node F20/render.js` 重新生成本文，再运行 `node F20/gate.js`。');
lines.push('3. 美国关税变化最快：2026-12-03 公布的 301 产能过剩提案将在 2027-01-25 起听证，结果出来后要更新「美国」。');
lines.push('');

const output = lines.join('\n');
if (process.argv.includes('--check')) {
  // Windows 上 git 可能把换行转成 CRLF，比对前统一成 LF。
  const current = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  if (current !== output) {
    console.error('docs/分地区市场知识库.md 和 markets.json 不同步：请在 demo/ 下运行 node F20/render.js');
    process.exit(1);
  }
  console.log('分地区市场知识库文档已同步。');
} else {
  writeFileSync(target, output);
  console.log(`已生成 docs/分地区市场知识库.md（${lines.length} 行）`);
}
