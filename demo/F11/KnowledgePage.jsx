import {useEffect, useRef, useState} from 'react';
import {rules} from '../F3/rules.js';
import {findEvidence} from '../F4/evidence.js';
import {MARKET_DATA_VERSION, fxLine, marketFor, staleFacts} from '../F20/index.js';
import regionalData from '../F20/markets.json' with {type:'json'};
import {Heading} from './WorkbenchPages.jsx';

const dimensions = [...new Set(rules.map(rule=>rule.dimension))];
const marketCatalogue = [...regionalData.markets,...Object.keys(regionalData.euMembers).map(country=>({
  ...marketFor(country),id:country,nameZh:regionalData.euMembers[country].nameZh,
}))];

function includes(query, ...values) {
  return query.split(/\s+/).every(word=>values.some(value=>typeof value==='string' && value.toLowerCase().includes(word)));
}

function RuleTable({ruleId}) {
  const [query,setQuery] = useState(ruleId ?? '');
  const [dimension,setDimension] = useState('');
  const [highlight,setHighlight] = useState(ruleId);
  const term = query.trim().toLowerCase();
  const visible = rules.filter(rule=>(!dimension || dimension===rule.dimension) &&
    includes(term,rule.id,rule.dimension,rule.field,rule.signalDescription,rule.reason,rule.action,
      ...rule.evidenceIds.map(id=>findEvidence(id).title)));
  return <section className="wb-panel wb-knowledge-library" aria-labelledby="rule-library-heading">
    <div className="wb-panel-head"><h2 id="rule-library-heading">体检风险规则</h2><span>{visible.length} / {rules.length} 条</span></div>
    <div className="wb-form-body wb-form">
      <div className="wb-rule-search">
        <label>查找规则<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="按编号、风险或帖子标题查找" /></label>
        <label>规则分类<select value={dimension} onChange={event=>setDimension(event.target.value)}>
          <option value="">全部分类</option>{dimensions.map(item=><option key={item}>{item}</option>)}
        </select></label>
        {highlight && <button className="wb-secondary" type="button" onClick={()=>{setHighlight(null);setQuery('');setDimension('');}}>显示全部规则</button>}
      </div>
      {!visible.length && <p role="status" className="wb-muted">没有找到匹配的规则。</p>}
      <div className="wb-knowledge-list">{visible.map(rule=><details className="wb-knowledge-item" key={rule.id}
        data-highlighted={rule.id===highlight} open={rule.id===highlight ? true : undefined}>
        <summary><span><strong>{rule.id}</strong>　{rule.signalDescription}</span>
          <span className={'wb-badge wb-'+rule.level}>{rule.level==='red' ? '优先核实' : '补充核实'}</span>
        </summary>
        <dl>
          <div><dt>风险说明</dt><dd>{rule.reason}</dd></div>
          <div><dt>处理建议</dt><dd>{rule.action}</dd></div>
          <div><dt>建议追问</dt><dd>{rule.questions.zh}</dd></div>
        </dl>
        <ul>{rule.evidenceIds.map(id=>{
          const entry = findEvidence(id);
          return <li key={id}><SourceBadge type={entry.sourceCategory ?? 'reading'} />
            <a className="wb-link" href={entry.url} target="_blank" rel="noreferrer">{entry.title} ↗</a>
            <small className="wb-muted"> · {entry.author} · {entry.editedOn}</small>
            {entry.officialUrl && <div><SourceBadge type="official" /><a className="wb-link" href={entry.officialUrl} target="_blank" rel="noreferrer">查看原始来源 ↗</a></div>}
          </li>;
        })}</ul>
        <p className="wb-muted">版本 {rule.version} · {rule.businessReview==='approved' ? `业务已复核 · ${rule.effectiveDate}` : '候选规则 · 待业务复核'}</p>
      </details>)}</div>
    </div>
  </section>;
}

function SourceBadge({type}) {
  const [label,tone] = {
    official:['官方政策来源','info'],experience:['知乎亲历经验','green'],reading:['延伸阅读','neutral'],
  }[type];
  return <span className={'wb-badge wb-source-badge wb-'+tone}>{label}</span>;
}

function MarketLibrary({initialMarket}) {
  const [marketId,setMarketId] = useState(()=>marketCatalogue.find(market=>market.nameZh===initialMarket)?.id ?? marketCatalogue[0].id);
  const [query,setQuery] = useState('');
  const market = marketCatalogue.find(item=>item.id===marketId);
  const term = query.trim().toLowerCase();
  const facts = market.facts.filter(fact=>includes(term,fact.topic,fact.label,fact.value,fact.note,...fact.sources.map(source=>source.name)));
  const tips = (market.tips ?? []).filter(tip=>includes(term,tip));
  const unverified = (market.unverified ?? []).filter(item=>includes(term,item));
  const zhihu = (market.zhihu ?? []).filter(entry=>includes(term,entry.title,entry.why,entry.account,entry.status));
  const stale = new Set(staleFacts(market));
  return <section className="wb-panel wb-knowledge-library" aria-labelledby="market-library-heading">
    <div className="wb-panel-head"><h2 id="market-library-heading">分地区市场知识库</h2><span>资料版本 {MARKET_DATA_VERSION}</span></div>
    <div className="wb-form-body wb-form">
      <div className="wb-two-fields">
        <label>市场<select value={marketId} onChange={event=>{setMarketId(event.target.value);setQuery('');}}>
          {marketCatalogue.map(item=><option key={item.id} value={item.id}>{item.nameZh}</option>)}
        </select></label>
        <label>查找市场资料<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="例如：关税、准入、小包裹" /></label>
      </div>
      <div><p>{market.summary}</p>{market.fx && <p className="wb-muted">{fxLine(market)} · <a className="wb-link" href={market.fx.source.url} target="_blank" rel="noreferrer">汇率出处 ↗</a></p>}</div>
      {!facts.length && !tips.length && !unverified.length && !zhihu.length && <p role="status" className="wb-muted">当前市场没有匹配的资料条目。</p>}
      <div className="wb-knowledge-list">{facts.map(fact=><article className="wb-knowledge-item" key={fact.label}>
        <h3><strong>{fact.label}</strong><span className="wb-badge wb-neutral">{fact.topic}</span></h3>
        <p>{fact.value}</p>{fact.note && <p className="wb-muted">{fact.note}</p>}
        {stale.has(fact) && <p className="wb-muted">来源日期距今超过一年，请核对现行规定。</p>}
        <ul>{fact.sources.map((source,index)=><li key={`${source.url}-${index}`}>
          <SourceBadge type={['官方','现行法规'].includes(source.kind) ? 'official' : 'reading'} />
          <a className="wb-link" href={source.url} target="_blank" rel="noreferrer">{source.name} ↗</a>
          <small className="wb-muted"> · {source.kind} · {source.date}{source.dateType && `（${source.dateType}）`}</small>
        </li>)}</ul>
      </article>)}</div>
      {(tips.length || unverified.length || zhihu.length) ? <details className="wb-knowledge-item" open={term ? true : undefined}>
        <summary>业务提示与延伸阅读</summary>
        {tips.length>0 && <><p><strong>业务提示</strong></p><ul>{tips.map(tip=><li key={tip}>{tip}</li>)}</ul></>}
        {unverified.length>0 && <><p><strong>待核对资料</strong></p><ul>
          {unverified.map(item=><li key={item}>{item}</li>)}
        </ul></>}
        {zhihu.length>0 && <><p><strong>知乎延伸阅读</strong></p><ul>{zhihu.map(entry=><li key={entry.url}>
          <SourceBadge type="reading" />
          <a className="wb-link" href={entry.url} target="_blank" rel="noreferrer">{entry.title} ↗</a>
          <small className="wb-muted"> · {entry.status}{entry.account && ` · ${entry.account}`}</small>{entry.why && <p className="wb-muted">{entry.why}</p>}
        </li>)}</ul></>}
      </details> : null}
      <p className="wb-muted">{regionalData.disclaimer}</p>
    </div>
  </section>;
}

export default function KnowledgePage({market,initialTab = 'rules',ruleId,onClose}) {
  const [tab,setTab] = useState(initialTab);
  const tabs = <div className="wb-flow-row wb-library-tabs" role="group" aria-label="资料分类">
      <button type="button" className="wb-secondary" aria-pressed={tab==='rules'} onClick={()=>setTab('rules')}>风险规则库</button>
      <button type="button" className="wb-secondary" aria-pressed={tab==='markets'} onClick={()=>setTab('markets')}>市场知识库</button>
    </div>;
  return <>
    {onClose ? <header className="wb-drawer-head">{tabs}
      <button className="wb-secondary" type="button" onClick={onClose} autoFocus>关闭 ×</button></header> : <>
      <Heading title="资料库" description="查阅体检规则、知乎出处和各市场的来源资料。" />{tabs}
    </>}
    <div hidden={tab!=='rules'}><RuleTable ruleId={ruleId} /></div>
    <div hidden={tab!=='markets'}><MarketLibrary initialMarket={market} /></div>
  </>;
}

export function KnowledgeDrawer({market,tab,ruleId,onClose}) {
  const dialog = useRef(null);
  useEffect(()=>{
    const element = dialog.current;
    const opener = document.activeElement;
    element.showModal();
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return ()=>{
      document.body.style.overflow = oldOverflow;
      element.close();
      queueMicrotask(()=>{if (opener?.isConnected) opener.focus({preventScroll:true});});
    };
  },[]);
  return <dialog ref={dialog} className="wb-knowledge-drawer" aria-label="规则与政策资料" onCancel={event=>{event.preventDefault();onClose();}}
    onClick={event=>{if (event.target===dialog.current) {const rect=dialog.current.getBoundingClientRect();
      if (event.clientX<rect.left || event.clientX>rect.right) onClose();}}}>
    <KnowledgePage market={market} initialTab={tab} ruleId={ruleId} onClose={onClose} />
  </dialog>;
}
