import {workbenchCopy, marketLabel} from './workbench-copy.js';
import {useRef, useState} from 'react';
import {rules} from '../F3/rules.js';
import {findEvidence} from '../F4/evidence.js';
import {MARKET_DATA_VERSION, marketFor, staleFacts} from '../F20/index.js';
import regionalData from '../F20/markets.json' with {type:'json'};
import {Heading, useWorkbenchDialog} from './WorkbenchPages.jsx';

const dimensions = [...new Set(rules.map(rule=>rule.dimension))];
const marketCatalogue = [...regionalData.markets,...Object.keys(regionalData.euMembers).map(country=>({
  ...marketFor(country),id:country,nameZh:regionalData.euMembers[country].nameZh,
}))];

function includes(query, ...values) {
  return query.split(/\s+/).every(word=>values.some(value=>typeof value==='string' && value.toLowerCase().includes(word)));
}

function RuleTable({locale,ruleId}) {
  const t = workbenchCopy(locale);
  const [query,setQuery] = useState(ruleId ?? '');
  const [dimension,setDimension] = useState('');
  const [highlight,setHighlight] = useState(ruleId);
  const term = query.trim().toLowerCase();
  const visible = rules.filter(rule=>(!dimension || dimension===rule.dimension) &&
    includes(term,rule.id,rule.dimension,t(rule.dimension),rule.field,rule.signalDescription,rule.reason,rule.action,rule.reasonEn,rule.actionEn,
      ...rule.evidenceIds.map(id=>findEvidence(id).title)));
  return <section className="wb-panel wb-knowledge-library" aria-labelledby="rule-library-heading">
    <div className="wb-panel-head"><h2 id="rule-library-heading">{t("体检风险规则")}</h2><span>{t("{} / {} 条",visible.length,rules.length)}</span></div>
    <div className="wb-form-body wb-form">
      <div className="wb-rule-search">
        <label>{t("查找规则")}<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder={t("按编号、风险或帖子标题查找")} /></label>
        <label>{t("规则分类")}<select value={dimension} onChange={event=>setDimension(event.target.value)}>
          <option value="">{t("全部分类")}</option>{dimensions.map(item=><option key={item} value={item}>{t(item)}</option>)}
        </select></label>
        {highlight && <button className="wb-secondary" type="button" onClick={()=>{setHighlight(null);setQuery('');setDimension('');}}>{t("显示全部规则")}</button>}
      </div>
      {!visible.length && <p role="status" className="wb-muted">{t("没有找到匹配的规则。")}</p>}
      <div className="wb-knowledge-list">{visible.map(rule=><details className="wb-knowledge-item" key={rule.id}
        data-highlighted={rule.id===highlight} open={rule.id===highlight ? true : undefined}>
        <summary><span><strong>{rule.id}</strong> · {locale==='en' ? rule.reasonEn : rule.signalDescription}</span>
          <span className={'wb-badge wb-'+rule.level}>{rule.level==='red' ? t("优先核实") : t("补充核实")}</span>
        </summary>
        <dl>
          <div><dt>{t("风险说明")}</dt><dd>{locale==='en' ? rule.reasonEn : rule.reason}</dd></div>
          <div><dt>{t("处理建议")}</dt><dd>{locale==='en' ? rule.actionEn : rule.action}</dd></div>
          <div><dt>{t("建议追问")}</dt><dd>{rule.questions[locale==='en' ? 'en' : 'zh']}</dd></div>
        </dl>
        <ul>{rule.evidenceIds.map(id=>{
          const entry = findEvidence(id);
          return <li key={id}><SourceBadge locale={locale} type={entry.sourceCategory ?? 'reading'} />
            <a className="wb-link" href={entry.url} target="_blank" rel="noreferrer">{entry.title} ↗</a>
            <small className="wb-muted"> · {entry.author} · {entry.editedOn}</small>
            {entry.officialUrl && <div><SourceBadge locale={locale} type="official" /><a className="wb-link" href={entry.officialUrl} target="_blank" rel="noreferrer">{t("查看原始来源 ↗")}</a></div>}
          </li>;
        })}</ul>
        <p className="wb-muted">{t("版本")} {rule.version} · {rule.businessReview==='approved' ? t("业务已复核 · {}", rule.effectiveDate) : t("候选规则 · 待业务复核")}</p>
      </details>)}</div>
    </div>
  </section>;
}

function SourceBadge({locale,type}) {
  const t = workbenchCopy(locale);
  const [label,tone] = {
    official:[t("官方政策来源"),'info'],experience:[t("知乎亲历经验"),'green'],reading:[t("延伸阅读"),'neutral'],
  }[type];
  return <span className={'wb-badge wb-source-badge wb-'+tone}>{label}</span>;
}

function MarketLibrary({locale,initialMarket}) {
  const t = workbenchCopy(locale);
  const [marketId,setMarketId] = useState(()=>marketCatalogue.find(market=>market.nameZh===initialMarket)?.id ?? marketCatalogue[0].id);
  const [query,setQuery] = useState('');
  const market = marketCatalogue.find(item=>item.id===marketId);
  const term = query.trim().toLowerCase();
  const facts = market.facts.filter(fact=>includes(term,fact.topic,t(fact.topic),fact.label,t(fact.label),fact.value,t(fact.value),fact.note,t(fact.note),...fact.sources.map(source=>source.name)));
  const tips = (market.tips ?? []).filter(tip=>includes(term,tip));
  const unverified = (market.unverified ?? []).filter(item=>includes(term,item));
  const zhihu = (market.zhihu ?? []).filter(entry=>includes(term,entry.title,entry.why,entry.account,entry.status));
  const stale = new Set(staleFacts(market));
  return <section className="wb-panel wb-knowledge-library" aria-labelledby="market-library-heading">
    <div className="wb-panel-head"><h2 id="market-library-heading">{t("分地区市场知识库")}</h2><span>{t("资料版本")} {MARKET_DATA_VERSION}</span></div>
    <div className="wb-form-body wb-form">
      <div className="wb-two-fields">
        <label>{t("市场")}<select value={marketId} onChange={event=>{setMarketId(event.target.value);setQuery('');}}>
          {marketCatalogue.map(item=><option key={item.id} value={item.id}>{marketLabel(item.nameZh,locale)}</option>)}
        </select></label>
        <label>{t("查找市场资料")}<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder={t("例如：关税、准入、小包裹")} /></label>
      </div>
      <div><p>{t(market.summary)}</p>{market.fx && <p className="wb-muted">{market.fx.display} · {market.fx.date} · {market.fx.source.name} · <a className="wb-link" href={market.fx.source.url} target="_blank" rel="noreferrer">{t("汇率出处 ↗")}</a></p>}</div>
      {!facts.length && !tips.length && !unverified.length && !zhihu.length && <p role="status" className="wb-muted">{t("当前市场没有匹配的资料条目。")}</p>}
      <div className="wb-knowledge-list">{facts.map(fact=><article className="wb-knowledge-item" key={fact.label}>
        <h3><strong>{market.member && fact===market.facts[0] ? t("{}增值税标准税率",marketLabel(market.nameZh,locale)) : t(fact.label)}</strong><span className="wb-badge wb-neutral">{t(fact.topic)}</span></h3>
        <p>{t(fact.value)}</p>{fact.note && <p className="wb-muted">{t(fact.note)}</p>}
        {stale.has(fact) && <p className="wb-muted">{t("来源日期距今超过一年，请核对现行规定。")}</p>}
        <ul>{fact.sources.map((source,index)=><li key={`${source.url}-${index}`}>
          <SourceBadge locale={locale} type={['官方','现行法规'].includes(source.kind) ? 'official' : 'reading'} />
          <a className="wb-link" href={source.url} target="_blank" rel="noreferrer">{source.name} ↗</a>
          <small className="wb-muted"> · {t(source.kind)} · {source.date}{source.dateType && `（${t(source.dateType)}）`}</small>
        </li>)}</ul>
      </article>)}</div>
      {(tips.length || unverified.length || zhihu.length) ? <details className="wb-knowledge-item" open={term ? true : undefined}>
        <summary>{t("业务提示与延伸阅读")}</summary>
        {tips.length>0 && <><p><strong>{t("业务提示")}</strong></p><ul>{tips.map(tip=><li key={tip}>{tip}</li>)}</ul></>}
        {unverified.length>0 && <><p><strong>{t("待核对资料")}</strong></p><ul>
          {unverified.map(item=><li key={item}>{item}</li>)}
        </ul></>}
        {zhihu.length>0 && <><p><strong>{t("知乎延伸阅读")}</strong></p><ul>{zhihu.map(entry=><li key={entry.url}>
          <SourceBadge locale={locale} type="reading" />
          <a className="wb-link" href={entry.url} target="_blank" rel="noreferrer">{entry.title} ↗</a>
          <small className="wb-muted"> · {t(entry.status)}{entry.account && ` · ${entry.account}`}</small>{entry.why && <p className="wb-muted">{entry.why}</p>}
        </li>)}</ul></>}
      </details> : null}
      <p className="wb-muted">{t(regionalData.disclaimer)}</p>
    </div>
  </section>;
}

export default function KnowledgePage({locale,market,initialTab = 'rules',ruleId,onClose}) {
  const t = workbenchCopy(locale);
  const [tab,setTab] = useState(initialTab);
  const tabs = <div className="wb-flow-row wb-library-tabs" role="group" aria-label={t("资料分类")}>
      <button type="button" className="wb-secondary" aria-pressed={tab==='rules'} onClick={()=>setTab('rules')}>{t("风险规则库")}</button>
      <button type="button" className="wb-secondary" aria-pressed={tab==='markets'} onClick={()=>setTab('markets')}>{t("市场知识库")}</button>
    </div>;
  return <>
    {onClose ? <header className="wb-drawer-head">{tabs}
      <button className="wb-secondary" type="button" onClick={onClose} autoFocus>{t("关闭 ×")}</button></header> : <>
      <Heading title={t("资料库")} description={t("查阅体检规则、知乎出处和各市场的来源资料。")} />{tabs}
    </>}
    <div hidden={tab!=='rules'}><RuleTable locale={locale} ruleId={ruleId} /></div>
    <div hidden={tab!=='markets'}><MarketLibrary locale={locale} initialMarket={market} /></div>
  </>;
}

export function KnowledgeDrawer({locale,market,tab,ruleId,onClose}) {
  const t = workbenchCopy(locale);
  const dialog = useRef(null);
  useWorkbenchDialog(dialog,onClose);
  return <dialog ref={dialog} className="wb-knowledge-drawer" aria-label={t("规则与政策资料")}>
    <KnowledgePage locale={locale} market={market} initialTab={tab} ruleId={ruleId} onClose={onClose} />
  </dialog>;
}
