import {workbenchCopy, marketLabel} from './workbench-copy.js';
import {lazy, Suspense, useCallback, useEffect, useState} from 'react';
import App, {readLocale, saveLocale, TradeGlobe} from './App.jsx';
import {Heading, FollowupPage, NewInquiryDialog, ReviewLabel, formatTime} from './WorkbenchPages.jsx';
import {interfaceCopy} from './locale.js';
import {marketFor} from '../F20/index.js';
import regionalData from '../F20/markets.json' with {type:'json'};
import {associateMessage, attachReview, createInquiry, detachMessage, identifyMessage, inquiryPrefill, marketCurrencies,
  followupStage, followupStages, marketOptions, matchInquiry, orderLabel, referenceRates, reviewContext, reviewSnapshot, sampleId, searchKnowledge,
  updateReferenceRates, workspaceRecord} from './workbench-state.js';
import zhihuLogo from '../zhihu/zhihu-logo.png';
import ZhihuAccount from '../zhihu/ZhihuAccount.jsx';
import {GmailOAuthContext} from '../F15/Mailbox.jsx';
import './workbench-preview.css';

const PromotionPage = lazy(()=>import('./TeamTools.jsx').then(module=>({default:module.PromotionPage})));
const QuotePage = lazy(()=>import('./TeamTools.jsx').then(module=>({default:module.QuotePage})));
const KnowledgeDrawer = lazy(()=>import('./KnowledgePage.jsx').then(module=>({default:module.KnowledgeDrawer})));


const pages = [
  ['overview','业务概览','grid'], ['promotion','宣传获客','promotion'], ['inquiries','询盘体检','inbox'], ['saved','询盘跟进','list'],
  ['quotes','报价成交','card'],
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
  promotion:'M3 10v4h4l10 4V6L7 10H3Z M7 14l2 6h3l-2-5 M20 9l2-2 M20 15l2 2',
};

function Icon({name, size = 20}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

function readView() {
  const key = location.hash==='#orders' ? 'saved' : location.hash.slice(1);
  return pages.some(([id])=>id===key) ? key : pages[0][0];
}

function useOAuthStatus(provider) {
  const [status,setStatus] = useState(undefined);
  useEffect(()=>{
    const controller = new AbortController();
    fetch(`/mail-api/${provider}/oauth/status`,{signal:controller.signal})
      .then(response=>response.ok ? response.json() : null)
      .then(result=>{if (!controller.signal.aborted) setStatus(result);})
      .catch(()=>{if (!controller.signal.aborted) setStatus(null);});
    return ()=>controller.abort();
  },[provider]);
  return [status,setStatus];
}

function ConnectionPill({label, status, connected, active, inactive, en}) {
  const [tone,text] = status===undefined ? ['neutral',en ? 'Checking' : '检查中']
    : status===null ? ['warning',en ? 'Status unavailable' : '状态暂不可用']
    : connected ? ['connected',active]
    : !status.configured ? ['warning',en ? 'Setup required' : '待配置'] : ['neutral',inactive];
  return <span className="wb-status-pill" aria-live="polite">
    <span className="wb-status-dot" data-tone={tone} aria-hidden="true" />
    <strong>{label}</strong> {text}
  </span>;
}

function WorkbenchStatus({gmail, zhihu, locale}) {
  const en = locale==='en';
  return <section className="wb-status-bar" aria-label={en ? 'Workspace status' : '工作台状态'}>
    <div className="wb-status-inner">
      <ConnectionPill label="Gmail" status={gmail} connected={Boolean(gmail?.account)} en={en}
        active={en ? 'Authorized' : '已授权'} inactive={en ? 'Not authorized' : '未授权'} />
      <ConnectionPill label={en ? 'Zhihu' : '知乎'} status={zhihu} connected={Boolean(zhihu?.user)} en={en}
        active={en ? 'Connected' : '已绑定'} inactive={en ? 'Not connected' : '未绑定'} />
    </div>
  </section>;
}

function MarketBoard({locale,market,inquiry,onOpenPolicy}) {
  const t = workbenchCopy(locale);
  const formatRate = new Intl.NumberFormat(locale==='en' ? 'en' : 'zh-CN',{maximumFractionDigits:4});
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
  const official = searchKnowledge(market,'');
  const member = Object.entries(regionalData.euMembers).find(([,entry])=>entry.nameZh===market)?.[0];
  const region = member ? marketFor(member) : regionalData.markets.find(entry=>entry.nameZh===market);
  const tax = official.find(entry=>entry.topic==='进口税费');
  const access = official.find(entry=>entry.topic==='进口准入');
  const currency = Object.hasOwn(marketCurrencies,market) ? marketCurrencies[market] : 'CNY';
  const localRate = rates[currency];
  const yuanRate = rates.CNY;
  const regionalFx = currency==='CNY' ? region?.fx : null;
  const message = inquiry?.market===market ? inquiry.messages.at(-1) : null;
  const payment = message?.review?.fields.付款方式;
  const port = message?.review?.fields.目的港;
  const vat = region?.facts.find(fact=>fact.topic==='增值税');
  const compliance = region?.facts.find(fact=>fact.topic==='合规');
  const regionSource = fact=>fact && {title:fact.sources[0].name,url:fact.sources[0].url,checked:fact.sources[0].date};
  const cards = [
    ['tax',t("进口税费"),tax?.value ?? vat?.value ?? t("按商品和目的市场查询"),tax?.note ?? vat?.note ?? t("查看下方政策资料和来源。"),tax ?? regionSource(vat)],
    ['fx',t("结算汇率"),regionalFx?.display ?? `1 USD ≈ ${formatRate.format(localRate.rate)} ${currency}`,
      regionalFx ? t("该市场的历史参考汇率。") : currency==='CNY' ? t("美元兑人民币参考汇率。") : t("人民币参考 · 1 USD ≈ {} CNY{}", formatRate.format(yuanRate.rate), yuanRate.date!==localRate.date ? `（${yuanRate.date}）` : ''),
      regionalFx ? {title:regionalFx.source.name,url:regionalFx.source.url,date:regionalFx.date}
        : {title:'Frankfurter · 参考汇率',url:'https://frankfurter.dev/',date:localRate.date}],
    ['shield',t("进口准入"),access?.value ?? compliance?.label ?? t("按商品核对准入"),access?.note ?? compliance?.note ?? t("查看下方政策资料和来源。"),access ?? regionSource(compliance)],
    ['ship',t("物流与港口"),port || t("从询盘提取目的港"),port ? t("航期和运费按实际航线询价。") : t("体检后显示买家指定的目的港。"),null,port],
    ['card',t("付款条件"),payment || t("从询盘提取付款条款"),payment ? t("当前询单的付款方式和账期。") : t("体检后显示买家提出的付款条件。"),null,payment],
  ];
  return <section aria-labelledby="market-heading" className="wb-market-section">
    <div className="wb-section-title"><h2 id="market-heading">{t("地区经营速览")}</h2>

    </div>
    <div className="wb-markets">{cards.map(([icon,label,value,detail,source,fromInquiry])=>
      <article className="wb-market" key={icon}>
        <div><Icon name={icon} size={19} /><h3>{label}</h3></div><strong>{t(value)}</strong><p>{t(detail)}</p>
        {source ? <p><a className="wb-link" href={source.url} target="_blank" rel="noopener noreferrer">{t(source.title)}</a>
          <small>{source.date ? t("汇率日期 · {}", source.date) : t("来源核对 · {}", source.checked)}</small></p>
          : fromInquiry ? <p>{inquiry.sample ? t("示例询单") : t("最新来信")} · {formatTime(message.at,locale)}</p>
          : null}
      </article>)}</div>
    <button type="button" className="wb-secondary wb-policy-trigger" onClick={onOpenPolicy}>{t("查看政策来源与市场资料 →")}</button>
  </section>;
}

function Overview({locale,record,inquiry,market,onOpenPolicy,onSelect,onFilter}) {
  const t = workbenchCopy(locale);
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
    if (order && !['已完成','已取消'].includes(order.state)) tasks.push(['待跟进','neutral',t("订单{}", t(orderLabel(order.state))),item,order.at]);
  }
  tasks.sort((left,right)=>Number(right[1]==='red')-Number(left[1]==='red'));
  return <>
    <Heading title={t("业务概览")} description={t("处理待核对的询盘和跟进中的订单。")}>
      <div className="wb-heading-tools"><TradeGlobe /><a className="wb-primary" href="#inquiries"><Icon name="plus" size={18} /> {t("快速体检")}</a></div>
    </Heading>
    <section className="wb-stage-summary" aria-label={t("业务进度")}>
      {followupStages.filter(stage=>stage!=='已取消').map(stage=><button type="button" key={stage} data-stage={stage}
        title={t("查看{}的询单",t(stage))} onClick={()=>onFilter(stage)}>
        <span>{t(stage)}</span><strong>{record.cases.filter(item=>!item.sample && followupStage(item,record.quotations)===stage).length}</strong><Icon name="arrow" size={17} />
      </button>)}
    </section>
    <div className="wb-columns wb-home-actions">
      <section className="wb-panel wb-today" aria-labelledby="tasks-heading">
        <div className="wb-panel-head"><h2 id="tasks-heading">{t("今日待办")} <span className="wb-count">{tasks.length}</span></h2><Icon name="clock" size={18} /></div>
        <div className="wb-task-list">{tasks.length ? tasks.map(([status,tone,title,item,at])=><a key={item.id+'-'+status} className="wb-task" href={status==='待跟进' ? '#orders' : '#saved'}
          onClick={()=>onSelect(item.id)}>
          <span className={'wb-badge wb-'+tone}>{t(status)}</span><span className="wb-task-text"><strong>{t(title)}</strong><small>{item.title} · {item.id}</small></span>
          {at && <time>{formatTime(at,locale)}</time>}<Icon name="arrow" size={16} />
        </a>) : <p className="wb-form-body wb-today-empty">{t("目前没有待处理事项。")}</p>}</div>
      </section>
      <section className="wb-panel" aria-labelledby="actions-heading">
        <div className="wb-panel-head"><h2 id="actions-heading">{t("快捷入口")}</h2></div>
        <div className="wb-shortcuts">{[['saved',t("查看询单"),'list'],['quotes',t("试算报价"),'card'],
          ['promotion',t("准备宣传"),'promotion']].map(([key,label,icon])=>
          <a href={'#'+key} key={key}>
            <Icon name={icon} size={19} /><strong>{label}</strong><Icon name="arrow" size={15} /></a>)}</div>
      </section>
    </div>
    <MarketBoard locale={locale} market={market} inquiry={inquiry} onOpenPolicy={onOpenPolicy} />
    <section className="wb-panel wb-recent" aria-labelledby="recent-heading">
      <div className="wb-panel-head"><h2 id="recent-heading">{t("最近询单")}</h2><a href="#saved">{t("查看全部")} <Icon name="arrow" size={15} /></a></div>
      {cases.slice(0,5).map(item=><a className="wb-recent-row" href="#saved" key={item.id} onClick={()=>onSelect(item.id)}>
        <span className="wb-case-mark"><Icon name="inbox" /></span><span className="wb-task-text">
          <strong>{item.title}{item.sample && <small>　{t("示例")}</small>}</strong><small>{item.id} · {marketLabel(item.market,locale)}</small></span>
        <ReviewLabel locale={locale} review={item.messages.at(-1)?.review} /><Icon name="arrow" size={17} />
      </a>)}
    </section>
    <Insights record={record} />
  </>;
}

function readCaseId(key = 'inquiry-desk.case') {
  try { return sessionStorage.getItem(key) ?? sessionStorage.getItem('inquiry-desk.case') ?? sampleId; }
  catch { return sampleId; }
}

export default function WorkbenchPreview() {
  const [view,setView] = useState(readView);
  const [locale,setLocale] = useState(readLocale);
  const t = workbenchCopy(locale);
  const [zhihuOAuth] = useOAuthStatus('zhihu');
  const [gmailOAuth,setGmailOAuth] = useOAuthStatus('gmail');
  const clearGmailOAuth = useCallback(()=>setGmailOAuth(status=>status?.account ? {...status,account:null} : status),[setGmailOAuth]);
  const [inquiryOpened,setInquiryOpened] = useState(()=>readView()==='inquiries');
  const [caseId,setCaseId] = useState(readCaseId);
  const [draftCaseId,setDraftCaseId] = useState(()=>readCaseId('inquiry-desk.draft-case'));
  const [registerId,setRegisterId] = useState(null);
  const [createFrom,setCreateFrom] = useState(null);
  const [market,setMarket] = useState(()=>{try {return localStorage.getItem('inquiry-desk.market') ?? marketOptions[0];} catch {return marketOptions[0];}});
  const [filter,setFilter] = useState('全部');
  const [dismissedMarket,setDismissedMarket] = useState(null);
  const [drawer,setDrawer] = useState(null);
  const overlayOpen = Boolean(drawer || createFrom);
  const [sample,setSample] = useState(null);
  const [intake,setIntake] = useState(null);
  const [identified,setIdentified] = useState(null);
  const [prefillRequest,setPrefillRequest] = useState(null);
  const [record,setRecord] = useState(null);
  const [problem,setProblem] = useState('');
  const [notice,setNotice] = useState('');
  const inquiry = record?.cases.find(item=>item.id===caseId) ?? record?.cases[0];
  const followupItems = record?.cases.filter(item=>filter==='全部' || followupStage(item,record.quotations)===filter);
  const followupItem = followupItems?.find(item=>item.id===inquiry?.id) ?? followupItems?.at(-1);
  const currentMarket = market;
  const knownMarkets = [...new Set([...marketOptions,...regionalData.markets.map(item=>item.nameZh),...Object.values(regionalData.euMembers).map(item=>item.nameZh),market])];
  useEffect(()=>{try {localStorage.setItem('inquiry-desk.market',market);} catch { /* Selection is usable during this visit. */ }},[market]);
  const mailSource = intake?.source;
  const resolvedIntake = !mailSource ? intake : identified?.source===mailSource ? {...intake,origin:identified.origin} : null;
  const detectedMarket = view==='inquiries' ? inquiryPrefill(resolvedIntake).market : (view==='saved' ? followupItem : inquiry)?.market;
  const marketPromptKey = view==='inquiries' ? resolvedIntake?.key : (view==='saved' ? followupItem : inquiry)?.id;
  useEffect(()=>setDismissedMarket(null),[marketPromptKey,detectedMarket,market]);
  const suggested = record && matchInquiry(record.cases,resolvedIntake);

  useEffect(()=>{
    let cancelled = false;
    import('./TeamTools.jsx').then(module=>{if (!cancelled) module.preloadTeamOptions();}).catch(()=>{});
    return ()=>{cancelled = true;};
  },[]);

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
      if (active) setProblem("打开本机工作区失败，请检查浏览器站点存储后刷新。");
    });
    return ()=>{active = false;};
  },[]);
  useEffect(()=>{
    function onHashChange() {
      const next = readView();
      if (location.hash==='#knowledge') setDrawer({tab:'rules'});
      if (location.hash && location.hash!=='#'+next) history.replaceState(null,'','#'+next);
      setView(next);
      setCreateFrom(null);
      if (next!=='saved') setRegisterId(null);
      if (next==='inquiries') setInquiryOpened(true);
      if (location.hash===reviewAnchor) openInsights();
      else window.scrollTo(0,0);
    }
    onHashChange();
    window.addEventListener('hashchange',onHashChange);
    return ()=>window.removeEventListener('hashchange',onHashChange);
  },[]);
  useEffect(()=>saveLocale(locale),[locale]);
  useEffect(()=>{
    const copy = workbenchCopy(locale);
    document.title = copy("询岸")+' · '+copy(pages.find(([id])=>id===view)[1]);
  },[view,locale]);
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
      setProblem(error instanceof DOMException ? "本机工作区保存失败，请检查浏览器站点存储。" : error.message);
      return null;
    }
  }

  async function changeCase(id,change,success) {
    const next = await commit(data=>{
      if (!data.cases.some(item=>item.id===id)) throw new Error("找不到此询单。");
      return {...data,cases:data.cases.map(item=>item.id===id ? change(item) : item)};
    },success);
    return next?.cases.find(item=>item.id===id);
  }

  async function create(values,source) {
    const item = createInquiry(values,source);
    if (matchInquiry(record.cases,source)?.kind==='duplicate') throw new Error("这条来信已经保存，请打开已有询单。");
    if (!(await commit(data=>{
      if (matchInquiry(data.cases,source)?.kind==='duplicate') throw new Error("这条来信已经保存，请打开已有询单。");
      return {...data,cases:[...data.cases,item]};
    }))) throw new Error("保存询单失败，请重试。");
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
    setFilter('全部');
    setNotice('询单已保存。');
    location.hash = 'saved';
  }

  function loadMessage(item,messageId,source,focusDraft = false) {
    const context = reviewContext(item,messageId);
    if (!context || context.text.length>5000) {
      setProblem("无法载入所选消息，请重新打开询单。");
      return;
    }
    setProblem('');
    setNotice('');
    setIntake(null);
    setPrefillRequest(null);
    setDraftCaseId(item.id);
    setSample({caseId:item.id,messageId,...context,mode:item.sample ? 'sample' : 'manual',source,focusDraft});
    location.hash = 'inquiries';
  }

  function archive(review,submission) {
    return changeCase(submission.caseId,item=>attachReview(item,submission.messageId,reviewSnapshot(review),submission.text),'体检已保存到对应消息。');
  }

  async function appendIntake(id,source) {
    const next = await commit(data=>associateMessage(data,id,source));
    if (!next) throw new Error("无法追加来信，请确认询单归属和正文后重试。");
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
    setFilter('全部');
    location.hash = 'saved';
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

  async function split(messageId,sourceCaseId = inquiry.id) {
    let newId;
    const next = await commit(data=>{
      const existing = data.cases.find(item=>item.id===sourceCaseId);
      const message = existing?.messages.find(entry=>entry.id===messageId);
      if (!message || existing.messages.length<2) throw new Error("所选消息已经移动，或询单只剩一条消息。");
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
      setFilter('全部');
      setNotice('已拆为新询单。受影响的消息可重新体检。');
    }
  }

  return <div className="wb-shell" lang={locale==='en' ? 'en' : 'zh-CN'}>
    <header className="wb-navigation">
      <a href="#overview" className="wb-brand" inert={overlayOpen}><strong>{t("询岸")}</strong><span aria-hidden="true">×</span><img src={zhihuLogo} alt={t("知乎")} /></a>
      <nav inert={overlayOpen} aria-label={t("工作台导航")}>{pages.map(([key,label,icon])=><a href={'#'+key} key={key} aria-current={view===key ? 'page' : undefined}>
        <Icon name={icon} size={18} /><span>{t(label)}</span>
      </a>)}</nav>
      <div className="wb-global-tools">
        <label className="wb-global-market" inert={overlayOpen}>{t("当前市场")}
          <span className="wb-market-select">
            <span aria-hidden="true">{marketLabel(market,locale)}</span>
            <select value={market} onChange={event=>setMarket(event.target.value)}>
              {knownMarkets.map(item=><option key={item} value={item}>{marketLabel(item,locale)}</option>)}
            </select>
          </span>
        </label>
        <select className="wb-global-language" aria-label={interfaceCopy(locale).language} value={locale} onChange={event=>setLocale(event.target.value)}>
          <option value="zh" lang="zh-CN">简体中文</option><option value="en" lang="en">English</option>
        </select>
        <ZhihuAccount t={interfaceCopy(locale)} account={zhihuOAuth} inactive={overlayOpen} />
      </div>
    </header>
    <WorkbenchStatus gmail={gmailOAuth} zhihu={zhihuOAuth} locale={locale} />
    <div className="wb-body" inert={overlayOpen}>
      <main className={view==='inquiries' ? 'wb-content wb-content-intake' : 'wb-content'}>
        {problem && <p className="wb-feedback wb-error" role="alert">{t(problem)}</p>}
        {notice && <p className="wb-feedback" role="status">{t(notice)}</p>}
        {!record && !problem && <p className="wb-muted" role="status">{t("正在打开工作区…")}</p>}
        {record && <>
          {view==='overview' && <Overview locale={locale} record={record} inquiry={inquiry} market={currentMarket} onOpenPolicy={()=>setDrawer({tab:'markets'})} onSelect={selectCase} onFilter={stage=>{setFilter(stage);location.hash='saved';}} />}
          {['saved','quotes','inquiries'].includes(view) && detectedMarket && detectedMarket!=='其他或待确认' && detectedMarket!==market && dismissedMarket!==marketPromptKey && <div className="wb-market-prompt">
            <span>{t("本询盘市场为{}，当前市场是{}。",marketLabel(detectedMarket,locale),marketLabel(market,locale))}</span>
            <div className="wb-flow-row"><button className="wb-secondary" onClick={()=>setMarket(detectedMarket)}>{t("切换为{}",marketLabel(detectedMarket,locale))}</button>
              <button className="wb-secondary" onClick={()=>setDismissedMarket(marketPromptKey)}>{t("暂不切换")}</button></div>
          </div>}
          {view==='saved' && <FollowupPage locale={locale} inquiry={inquiry} record={record} onSelect={selectCase}
            onNew={()=>setCreateFrom('manual')} onOrder={openOrder} registerId={registerId} onRegister={setRegisterId}
            changeOrder={changeOrder} filter={filter} setFilter={setFilter}
            change={(id,fn)=>changeCase(id,fn,"询单已保存。")} loadMessage={loadMessage}
            openDraft={(item,messageId)=>loadMessage(item,messageId,undefined,true)} split={split} />}
          {(view==='promotion' || view==='quotes') && <Suspense fallback={<p role="status">{t("正在打开业务模块…")}</p>}>
            {view==='promotion' ? <PromotionPage locale={locale} record={record} commit={commit} market={market} />
              : <QuotePage locale={locale} record={record} inquiry={inquiry} onSelect={selectCase} commit={commit} />}
          </Suspense>}
          {inquiryOpened && <div className="wb-inquiry" hidden={view!=='inquiries'}>
            <GmailOAuthContext.Provider value={{status:gmailOAuth,clear:clearGmailOAuth}}><App key={draftCaseId}
            workspace={'inquiry-desk.edit.'+draftCaseId} restoreLegacy={draftCaseId===sampleId} sample={sample} archive={archive}
            intakeChanged={setIntake} prefillRequest={prefillRequest} interfaceLocale={locale} onRuleOpen={ruleId=>setDrawer({tab:'rules',ruleId})} embedded
            intakeAction={(locale,reviewed)=>resolvedIntake && (suggested?.kind==='duplicate' ? <button type="button" className="desk-button" onClick={()=>{
              selectCase(suggested.caseId);location.hash='saved';
            }}>{locale==='en' ? 'View saved inquiry' : '查看已存询单'}</button> : <button type="button" className={'desk-button'+(reviewed ? ' desk-primary' : '')} onClick={()=>{
              setPrefillRequest({});setCreateFrom('intake');
            }}>{locale==='en' ? 'Save inquiry message' : suggested?.kind==='same' ? '保存到已有询单' : '存为询单'}</button>)} />
            </GmailOAuthContext.Provider></div>}
        </>}
      </main>
    </div>
    {overlayOpen && <div className="wb-overlay" aria-hidden="true" onClick={drawer ? ()=>setDrawer(null) : undefined} />}
    {createFrom && record && <NewInquiryDialog locale={locale} intake={createFrom==='intake' ? resolvedIntake : null} create={create}
      suggestion={createFrom==='intake' ? suggested : null} cases={record.cases} append={appendIntake} onClose={()=>setCreateFrom(null)} />}
    {drawer && <Suspense fallback={<p role="status">{t("正在打开资料…")}</p>}><KnowledgeDrawer locale={locale} key={drawer.ruleId ?? drawer.tab}
      market={market} tab={drawer.tab} ruleId={drawer.ruleId} onClose={()=>setDrawer(null)} /></Suspense>}
  </div>;
}
