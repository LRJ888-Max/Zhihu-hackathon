import {useEffect, useState} from 'react';
import App, {TradeGlobe} from './App.jsx';
import {Heading, InquiryPage, Insights, NewInquiryDialog, OrdersPage, ReviewLabel, formatTime} from './WorkbenchPages.jsx';
import {associateMessage, attachReview, createInquiry, detachMessage, identifyMessage, inquiryPrefill, marketCurrencies,
  marketOptions, matchInquiry, orderLabel, referenceRates, reviewContext, reviewSnapshot, sampleId, searchKnowledge,
  updateReferenceRates, workspaceRecord} from './workbench-state.js';
import zhihuLogo from '../zhihu/zhihu-logo.png';
import './workbench-preview.css';

const pages = [
  ['inquiries','询盘体检','inbox'], ['saved','已存询单','list'], ['orders','订单跟进','ship'],
  ['overview','业务概览','grid'], ['insights','复盘记录','chart'],
];
const paths = {
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  inbox:'M3 5h18v14H3z M3 13h5l2 3h4l2-3h5',
  list:'M8 5h13 M8 12h13 M8 19h13 M3 5h1 M3 12h1 M3 19h1',
  chart:'M4 4v16h16 M8 16v-4 M12 16V8 M16 16v-6 M20 16V5',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z M2 12h20 M12 2c5 5 5 15 0 20 M12 2c-5 5-5 15 0 20',
  arrow:'M5 12h14 M13 6l6 6-6 6', plus:'M12 5v14 M5 12h14',
  tax:'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h4', fx:'M4 8h15l-3-3 M20 16H5l3 3',
  shield:'M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9Z M9 12l2 2 4-4',
  ship:'M3 13l9-4 9 4-3 6H6z M7 11V5h10v6 M3 22c3 0 3-1 6-1s3 1 6 1 3-1 6-1',
  card:'M3 5h18v14H3z M3 10h18 M7 15h4', clock:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z M12 6v6l4 2',
};

function Icon({name, size = 20}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

function readView() {
  const key = location.hash.slice(1);
  return pages.some(([id])=>id===key) ? key : 'overview';
}

const formatRate = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:4});

function MarketBoard({market,inquiry,onMarketChange}) {
  const [query,setQuery] = useState('');
  const [rates,setRates] = useState(referenceRates);
  useEffect(()=>{
    const controller = new AbortController();
    fetch('https://api.frankfurter.dev/v2/rates?base=USD&quotes=CNY,ZAR,MXN,VND',{
      signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer',
    }).then(response=>response.ok ? response.json() : null).then(rows=>{
      if (!controller.signal.aborted) setRates(current=>updateReferenceRates(current,rows));
    }).catch(()=>{});
    return ()=>controller.abort();
  },[]);
  const sources = searchKnowledge(market,query);
  const official = searchKnowledge(market,'');
  const tax = official.find(entry=>entry.topic==='进口税费');
  const access = official.find(entry=>entry.topic==='进口准入');
  const currency = Object.hasOwn(marketCurrencies,market) ? marketCurrencies[market] : 'CNY';
  const localRate = rates[currency];
  const yuanRate = rates.CNY;
  const message = inquiry?.market===market ? inquiry.messages.at(-1) : null;
  const payment = message?.review?.fields.付款方式;
  const port = message?.review?.fields.目的港;
  const cards = [
    ['tax','进口税费',tax?.value ?? '选择税费市场',tax?.note ?? '选择南非、越南或墨西哥查看税率。',tax],
    ['fx','结算汇率',`1 USD ≈ ${formatRate.format(localRate.rate)} ${currency}`,
      currency==='CNY' ? '美元兑人民币参考汇率。' : `人民币参考 · 1 USD ≈ ${formatRate.format(yuanRate.rate)} CNY${yuanRate.date!==localRate.date ? `（${yuanRate.date}）` : ''}`,
      {title:'Frankfurter · 参考汇率',url:'https://frankfurter.dev/',date:localRate.date}],
    ['shield','进口准入',access?.value ?? '选择准入市场',access?.note ?? '选择南非、越南或墨西哥查看准入要求。',access],
    ['ship','物流与港口',port || '从询盘提取目的港',port ? '航期和运费按实际航线询价。' : '体检后显示买家指定的目的港。',null,port],
    ['card','付款条件',payment || '从询盘提取付款条款',payment ? '当前询单的付款方式和账期。' : '体检后显示买家提出的付款条件。',null,payment],
  ];
  return <section aria-labelledby="market-heading" className="wb-market-section">
    <div className="wb-section-title"><h2 id="market-heading">地区经营速览</h2>
      <label className="wb-picker"><Icon name="globe" size={15} />
        <select aria-label="地区市场" value={market} onChange={event=>onMarketChange(event.target.value)}>
          {[...new Set([...marketOptions,inquiry?.market ?? market])].map(item=><option key={item}>{item}</option>)}
        </select>
      </label>
    </div>
    <div className="wb-markets">{cards.map(([icon,label,value,detail,source,fromInquiry])=>
      <article className="wb-market" key={label}>
        <div><Icon name={icon} size={19} /><h3>{label}</h3></div><strong>{value}</strong><p>{detail}</p>
        {source ? <p><a className="wb-link" href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
          <small>{source.date ? `汇率日期 · ${source.date}` : `来源核对 · ${source.checked}`}</small></p>
          : fromInquiry ? <p>{inquiry.sample ? '示例询单' : '最新来信'} · {formatTime(message.at)}</p>
          : null}
      </article>)}</div>
    <details className="wb-panel wb-knowledge"><summary>查找本地区政策来源</summary>
      <div className="wb-form-body">
        <label className="wb-picker">关键词<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="例如：HS、认证" /></label>
        {sources.length ? sources.map(source=><div key={source.url} className="wb-source">
          <a className="wb-link" href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
          <p>{source.note}</p><small className="wb-muted">来源核对于 {source.checked}</small>
        </div>) : <p className="wb-muted">当前地区没有匹配的已录入来源。</p>}
      </div>
    </details>
  </section>;
}

function Overview({record,inquiry,market,onMarketChange,onSelect}) {
  const cases = [...record.cases].reverse();
  const tasks = [];
  for (const item of cases.filter(candidate=>!candidate.sample)) {
    const latest = item.messages.at(-1);
    const order = item.order?.events.at(-1);
    if (!latest) tasks.push(['待补充','neutral','添加询盘消息',item]);
    else if (!latest.review) tasks.push(['待体检','neutral','体检最新消息',item,latest.at]);
    else if (latest.review.level==='red' && !latest.review.checkedAt && !['已完成','已取消'].includes(order?.state)) {
      tasks.push(['待核实','red','核对最新交易条件',item,latest.at]);
    }
    if (order && !['已完成','已取消'].includes(order.state)) tasks.push(['待跟进','neutral','订单'+orderLabel(order.state),item,order.at]);
  }
  return <>
    <Heading title="业务概览" description="查看待办、地区经营条件和最近询单。">
      <div className="wb-heading-tools"><TradeGlobe /><a className="wb-primary" href="#inquiries"><Icon name="plus" size={18} /> 快速体检</a></div>
    </Heading>
    <MarketBoard market={market} inquiry={inquiry} onMarketChange={onMarketChange} />
    <div className="wb-columns">
      <section className="wb-panel" aria-labelledby="tasks-heading">
        <div className="wb-panel-head"><h2 id="tasks-heading">今日待办 <span className="wb-count">{tasks.length}</span></h2><Icon name="clock" size={18} /></div>
        <div className="wb-task-list">{tasks.length ? tasks.map(([status,tone,title,item,at])=><a key={item.id+'-'+status} className="wb-task" href={status==='待跟进' ? '#orders' : '#saved'}
          onClick={()=>onSelect(item.id)}>
          <span className={'wb-badge wb-'+tone}>{status}</span><span className="wb-task-text"><strong>{title}</strong><small>{item.title} · {item.id}</small></span>
          {at && <time>{formatTime(at)}</time>}<Icon name="arrow" size={16} />
        </a>) : <p className="wb-form-body wb-muted">新建询单后，待补充、待体检和待核实的事项会出现在这里。</p>}</div>
      </section>
      <section className="wb-panel" aria-labelledby="actions-heading">
        <div className="wb-panel-head"><h2 id="actions-heading">快捷入口</h2></div>
        <div className="wb-shortcuts">{[['saved','查看询单','list'],['insights','查看复盘','chart']].map(([key,label,icon])=>
          <a href={'#'+key} key={key}><Icon name={icon} size={19} /><strong>{label}</strong><Icon name="arrow" size={15} /></a>)}</div>
      </section>
    </div>
    <section className="wb-panel wb-recent" aria-labelledby="recent-heading">
      <div className="wb-panel-head"><h2 id="recent-heading">最近询单</h2><a href="#saved">查看全部 <Icon name="arrow" size={15} /></a></div>
      {cases.slice(0,5).map(item=><a className="wb-recent-row" href="#saved" key={item.id} onClick={()=>onSelect(item.id)}>
        <span className="wb-case-mark"><Icon name="inbox" /></span><span className="wb-task-text">
          <strong>{item.title}{item.sample && <small>　示例</small>}</strong><small>{item.id} · {item.market}</small></span>
        <ReviewLabel review={item.messages.at(-1)?.review} /><Icon name="arrow" size={17} />
      </a>)}
    </section>
  </>;
}

function readCaseId(key = 'inquiry-desk.case') {
  try { return sessionStorage.getItem(key) ?? sessionStorage.getItem('inquiry-desk.case') ?? sampleId; }
  catch { return sampleId; }
}

export default function WorkbenchPreview() {
  const [view,setView] = useState(readView);
  const [inquiryOpened,setInquiryOpened] = useState(()=>readView()==='inquiries');
  const [caseId,setCaseId] = useState(readCaseId);
  const [draftCaseId,setDraftCaseId] = useState(()=>readCaseId('inquiry-desk.draft-case'));
  const [registerId,setRegisterId] = useState(null);
  const [createFrom,setCreateFrom] = useState(null);
  const [market,setMarket] = useState(null);
  const [sample,setSample] = useState(null);
  const [intake,setIntake] = useState(null);
  const [identified,setIdentified] = useState(null);
  const [prefillRequest,setPrefillRequest] = useState(null);
  const [record,setRecord] = useState(null);
  const [problem,setProblem] = useState('');
  const [notice,setNotice] = useState('');
  const inquiry = record?.cases.find(item=>item.id===caseId) ?? record?.cases[0];
  const currentMarket = market ?? inquiry?.market ?? marketOptions[0];
  const mailSource = intake?.source;
  const resolvedIntake = !mailSource ? intake : identified?.source===mailSource ? {...intake,origin:identified.origin} : null;
  const suggested = record && matchInquiry(record.cases,resolvedIntake);

  useEffect(()=>{
    if (!mailSource) return;
    let current = true;
    identifyMessage(mailSource).then(origin=>{
      if (current) setIdentified({source:mailSource,origin});
    }).catch(()=>{
      if (current) setIdentified({source:mailSource,origin:null});
    });
    return ()=>{current = false;};
  },[mailSource]);

  useEffect(()=>{
    let active = true;
    workspaceRecord().then(data=>{if (active) setRecord(data);}).catch(()=>{
      if (active) setProblem('打开本机工作区失败，请检查浏览器站点存储后刷新。');
    });
    return ()=>{active = false;};
  },[]);
  useEffect(()=>{
    function onHashChange() {
      const next = readView();
      if (location.hash && location.hash!=='#'+next) history.replaceState(null,'','#'+next);
      setView(next);
      setCreateFrom(null);
      if (next!=='orders') setRegisterId(null);
      if (next==='inquiries') setInquiryOpened(true);
      window.scrollTo(0,0);
    }
    onHashChange();
    window.addEventListener('hashchange',onHashChange);
    return ()=>window.removeEventListener('hashchange',onHashChange);
  },[]);
  useEffect(()=>{document.title = '询岸 · '+pages.find(([id])=>id===view)[1];},[view]);
  useEffect(()=>{
    if (!notice) return;
    const timeout = setTimeout(()=>setNotice(''),4200);
    return ()=>clearTimeout(timeout);
  },[notice]);
  useEffect(()=>{
    try { sessionStorage.setItem('inquiry-desk.draft-case',draftCaseId); } catch { /* Draft remains available during this visit. */ }
  },[draftCaseId]);

  function selectCase(id) {
    setCaseId(id);
    setMarket(null);
    setNotice('');
    try { sessionStorage.setItem('inquiry-desk.case',id); } catch { /* Selection still works during this visit. */ }
  }

  async function commit(update,success) {
    setProblem('');
    setNotice('');
    try {
      const next = await workspaceRecord(update);
      setRecord(next);
      if (success) setNotice(success);
      return next;
    } catch (error) {
      setProblem(error instanceof DOMException ? '本机工作区保存失败，请检查浏览器站点存储。' : error.message);
      return null;
    }
  }

  async function changeCase(id,change,success) {
    const next = await commit(data=>{
      if (!data.cases.some(item=>item.id===id)) throw new Error('找不到此询单。');
      return {...data,cases:data.cases.map(item=>item.id===id ? change(item) : item)};
    },success);
    return next?.cases.find(item=>item.id===id);
  }

  async function create(values,source) {
    const item = createInquiry(values,source);
    if (matchInquiry(record.cases,source)?.kind==='duplicate') throw new Error('这条来信已经保存，请打开已有询单。');
    if (!(await commit(data=>{
      if (matchInquiry(data.cases,source)?.kind==='duplicate') throw new Error('这条来信已经保存，请打开已有询单。');
      return {...data,cases:[...data.cases,item]};
    }))) throw new Error('保存询单失败，请重试。');
    selectCase(item.id);
    if (source) {
      setPrefillRequest(null);
      setSample(null);
      if (!source.origin) {
        setIntake(null);
        setDraftCaseId(item.id);
      }
    }
    setCreateFrom(null);
    setNotice('询单已保存。');
    location.hash = 'saved';
  }

  function loadMessage(item,messageId,source) {
    const context = reviewContext(item,messageId);
    if (!context || context.text.length>5000) {
      setProblem('无法载入所选消息，请重新打开询单。');
      return;
    }
    setProblem('');
    setNotice('');
    setIntake(null);
    setPrefillRequest(null);
    setDraftCaseId(item.id);
    setSample({caseId:item.id,messageId,...context,mode:item.sample ? 'sample' : 'manual',source});
    location.hash = 'inquiries';
  }

  function archive(review,submission) {
    return changeCase(submission.caseId,item=>attachReview(item,submission.messageId,reviewSnapshot(review),submission.text),'体检已保存到对应消息。');
  }

  async function appendIntake(id,source) {
    const next = await commit(data=>associateMessage(data,id,source));
    if (!next) throw new Error('无法追加来信，请确认询单归属和正文后重试。');
    const item = next.cases.find(entry=>entry.id===id);
    const message = item.messages.find(entry=>entry.origin?.scope===source.origin.scope && entry.origin.uid===source.origin.uid);
    setCreateFrom(null);
    selectCase(item.id);
    loadMessage(item,message.id,source.source);
    setNotice('来信已追加到原询单，正在结合历史消息体检。');
  }

  function openOrder(item) {
    selectCase(item.id);
    setRegisterId(item.order ? null : item.id);
    location.hash = 'orders';
  }

  async function changeOrder(id,change) {
    const saved = await changeCase(id,change,'订单进度已保存。');
    if (saved && registerId===id) {
      selectCase(id);
      setRegisterId(null);
      setNotice('订单已登记。');
    }
    return saved;
  }

  async function split(messageId) {
    let newId;
    const next = await commit(data=>{
      const existing = data.cases.find(item=>item.id===inquiry.id);
      const message = existing?.messages.find(entry=>entry.id===messageId);
      if (!message || existing.messages.length<2) throw new Error('所选消息已经移动，或询单只剩一条消息。');
      const {market} = inquiryPrefill({review:message.review});
      const newCase = createInquiry({title:existing.title.slice(0,75)+' · 拆分',market:market || existing.market,sourceId:existing.sourceId});
      newId = newCase.id;
      const at = new Date().toISOString();
      const remaining = {...detachMessage(existing,messageId),splits:[...(existing.splits ?? []),{caseId:newCase.id,at}]};
      return {...data,cases:[...data.cases.map(item=>item.id===existing.id ? remaining : item),
        {...newCase,messages:[{...message,title:'首次消息',review:null,association:{reason:`由 ${existing.id} 拆分`,at}}]}]};
    });
    if (next) {
      selectCase(newId);
      setNotice('已拆为新询单。受影响的消息可重新体检。');
    }
  }

  return <div className="wb-shell" lang="zh-CN">
    <header className="wb-navigation">
      <a href="#overview" className="wb-brand"><strong>询岸</strong><span aria-hidden="true">×</span><img src={zhihuLogo} alt="知乎" /></a>
      <nav aria-label="工作台导航">{pages.map(([key,label,icon])=><a href={'#'+key} key={key} aria-current={view===key ? 'page' : undefined}>
        <Icon name={icon} size={18} /><span>{label}</span>
      </a>)}</nav>
    </header>
    <div className="wb-body">
      <main className={view==='inquiries' ? 'wb-content wb-content-intake' : 'wb-content'}>
        {problem && <p className="wb-feedback wb-error" role="alert">{problem}</p>}
        {notice && <p className="wb-feedback" role="status">{notice}</p>}
        {!record && !problem && <p className="wb-muted" role="status">正在打开工作区…</p>}
        {record && <>
          {view==='overview' && <Overview record={record} inquiry={inquiry} market={currentMarket} onMarketChange={setMarket} onSelect={selectCase} />}
          {view==='saved' && <InquiryPage inquiry={inquiry} record={record} onSelect={selectCase}
            onNew={()=>setCreateFrom('manual')} onOrder={openOrder}
            change={fn=>changeCase(inquiry.id,fn,'询单已保存。')} loadMessage={loadMessage} split={split} />}
          {view==='orders' && <OrdersPage record={record} inquiry={inquiry} registerId={registerId}
            onRegister={setRegisterId} onSelect={selectCase} change={changeOrder} />}
          {view==='insights' && <Insights record={record} onSelect={selectCase} />}
          {createFrom && <NewInquiryDialog intake={createFrom==='intake' ? resolvedIntake : null} create={create}
            suggestion={createFrom==='intake' ? suggested : null} cases={record.cases} append={appendIntake} onClose={()=>setCreateFrom(null)} />}
          {inquiryOpened && <div className="wb-inquiry" hidden={view!=='inquiries'}><App key={draftCaseId}
            workspace={'inquiry-desk.edit.'+draftCaseId} restoreLegacy={draftCaseId===sampleId} sample={sample} archive={archive}
            intakeChanged={setIntake} prefillRequest={prefillRequest} embedded
            intakeAction={(locale,reviewed)=>resolvedIntake && (suggested?.kind==='duplicate' ? <button type="button" className="desk-button" onClick={()=>{
              selectCase(suggested.caseId);location.hash='saved';
            }}>{locale==='en' ? 'View saved inquiry' : '查看已存询单'}</button> : <button type="button" className={'desk-button'+(reviewed ? ' desk-primary' : '')} onClick={()=>{
              setPrefillRequest({});setCreateFrom('intake');
            }}>{locale==='en' ? 'Save inquiry message' : suggested?.kind==='same' ? '保存到已有询单' : '存为询单'}</button>)} /></div>}
        </>}
      </main>
    </div>
  </div>;
}
