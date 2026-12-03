import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import Mailbox, {mailChannels} from '../F15/Mailbox.jsx';
import {prepareInquiry, restorePastedLineBreaks} from '../F1/clean.js';
import {fieldValues} from '../F2/extract.js';
import {extractModelDetails, modelRequest, selectModelDrafts} from '../F2/model-client.js';
import {LiveEvidence, lookupZhihu, ZhihuSourceIcon} from '../F4/LiveEvidence.jsx';
import {grade} from '../F5/grade.js';
import {draft, draftQuestions} from '../F6/draft.js';
import {allowed, draftIssue} from '../F7/guard.js';
import {inquiryLanguage} from '../F6/language.js';
import {describeField, interfaceCopy, localTerm} from './locale.js';
import {useReviewReveal} from './review-reveal.js';
import {recommend} from '../F8/experts.js';
import {buyerDomain, checkBusinessDomain, compareBuyerDomains, domainSignal, unreachableSignal} from '../F13/domain.js';
import {feedbackReasons, readFeedback, recordFeedback, undoFeedback} from '../F14/feedback.js';
import inquirySamples from '../F12/multilingual-inquiries.json';
import KanshanAssistant from '../zhihu/KanshanAssistant.jsx';
import zhihuLogo from '../zhihu/zhihu-logo.png';

const sidebarTabs = ['mail', 'samples', 'domain'];

function useAutosizeTextarea(ref, value) {
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    function resize() {
      if (getComputedStyle(field).flexGrow==='1') {
        field.style.removeProperty('height');
        field.style.removeProperty('overflow-y');
        return;
      }
      field.style.overflowY = 'hidden';
      field.style.height = '0px';
      const border = field.offsetHeight - field.clientHeight;
      field.style.height = (field.scrollHeight + border) + 'px';
      if (field.scrollHeight > field.clientHeight) field.style.overflowY = 'auto';
    }
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [ref, value]);
}

function TradeGlobe() {
  const canvas = useRef(null);
  useEffect(() => {
    const ctx = canvas.current.getContext('2d');
    if (!ctx) return;
    const cx = 200, cy = 132, radius = 105;
    ctx.clearRect(0, 0, 400, 264);
    ctx.fillStyle = '#171717';
    for (let y = -104; y <= 104; y += 3) {
      for (let x = -104; x <= 104; x += 3) {
        const nx = x / radius, ny = y / radius;
        if (nx * nx + ny * ny >= 1) continue;
        const nz = Math.sqrt(1 - nx * nx - ny * ny);
        const longitude = Math.atan2(nx, nz);
        const latitude = Math.asin(ny);
        const tracks = Math.abs(Math.sin(longitude * 9)) < .14 || Math.abs(Math.sin(latitude * 10)) < .16;
        const land = Math.sin(longitude * 8 + latitude * 5) + Math.cos(latitude * 12 - longitude * 4) > .48;
        const shade = Math.max(.12, .73 - .44 * (nx - ny + nz));
        ctx.beginPath();
        ctx.arc(cx + x, cy + y, tracks ? 1.16 : Math.min(1.38, shade + (land ? .65 : .05)), 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.strokeStyle = '#121212';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 171, 35, -.32, 0, 2 * Math.PI);
    ctx.stroke();
    for (const [x,y] of [[38,171],[151,175],[310,110]]) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(x - 4, y - 4, 8, 8);
      ctx.strokeRect(x - 4, y - 4, 8, 8);
    }
  }, []);
  return <figure className="desk-globe" aria-hidden="true">
    <canvas ref={canvas} width="400" height="264" className="block w-full" />
  </figure>;
}


const prepaid = {
  id:'RFQ-01', title:'标准预付询盘', type:'付款', preview:'PREPAY',
  text:'This is our first order with you. We need 5,000 pcs, FOB Ningbo. Payment before shipment.',
  zh:'这是我们首次合作。拟采购 5,000 件，FOB 宁波，发货前付款。'
};
const cases = [
  prepaid,
  {
    ...prepaid, id:'RFQ-02', title:'货到后 60 天付款', type:'账期', preview:'NET 60',
    text:prepaid.text.replace('Payment before shipment.','We request 60-day payment terms after delivery.'),
    zh:prepaid.zh.replace('发货前付款','到货后 60 天付款')
  },
  {id:'RFQ-03', title:'付款条件待补充', type:'缺失信息', preview:'RFQ', text:'We need 800 pieces. Please send your FOB quotation.', zh:'我们需要采购 800 件，请提供 FOB 报价。'}
];
const example = {text:`Hello,
We are interested in purchasing 5,000 pieces of your insulated bottles.
Could you please provide your FOB quotation and let us know the estimated lead time?
We would also like to discuss payment 60 days after shipment.
Please let us know what information you need from us.
Best regards,
Alex`};
const filters = ['全部', '付款', '账期', '缺失信息', '已收藏'];
const sampleLanguages = {zh:'中文', en:'English', es:'Español', fr:'Français', pt:'Português'};
const multilingualCases = inquirySamples.map(({id,subject,language,text,expected})=>({
  id, title:subject, language, text, preview:sampleLanguages[language],
  keywords:[expected.payment,expected.trade,expected.country].filter(Boolean)
}));
const searchKey = text=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
const frame = 'desk-card';
const button = 'desk-button';
const textButton = button+' desk-text-button';

function localFeedbackCount() {
  try { return readFeedback().length; }
  catch { return null; }
}

function EvidenceCard({entry, t, localized}) {
  const isArticle = entry.kind === 'article';
  const title = localized(entry,'title');
  return <div className="mt-2 rounded-md border border-neutral-200 bg-neutral-50 p-2">
    <p className="text-xs text-neutral-600">{entry.author}</p>
    <p className="mt-1 flex items-start gap-1.5">
      <ZhihuSourceIcon />
      <span className="min-w-0 break-words">{title}</span>
    </p>
    {!isArticle && <p className="mt-1 line-clamp-4 break-words text-xs text-neutral-700">{localized(entry,'summary')}</p>}
    <a className="mt-1 inline-flex min-h-11 items-center underline" href={entry.url} target="_blank" rel="noreferrer"
      aria-label={(isArticle ? t.openZhihuArticle : t.openZhihuAnswer)+' · '+title}>
      {isArticle ? t.openZhihuArticle : t.openZhihuAnswer} ↗
    </a>
  </div>;
}

function nextStep(analysis, confirmations, t, locale, localized) {
  const [hit] = analysis.hits;
  if (hit) return {title:localized(hit,'action') || t.verifyBuyer, reason:localized(hit,'reason'), target:'first-risk'};
  if (confirmations.length) return {title:t.verifyTerms, reason:confirmations[0], target:'risk-status'};
  const required = [
    [t.quoteProduct,analysis.fields.品类],
    [localTerm('数量',locale),analysis.fields.数量],
    [t.destination,analysis.fields.目的港 || analysis.fields.目的国],
    [t.quotePayment,analysis.fields.付款方式]
  ];
  const missing = required.filter(([,value])=>!value).map(([label])=>label.toLowerCase());
  return missing.length
    ? {title:t.clarifyTerms.replace('{fields}',new Intl.ListFormat(locale).format(missing)), reason:t.missingTerms, target:'reply-draft'}
    : {title:t.prepareQuote, reason:t.knownTerms+' · '+required.map(([label,value])=>label+' '+value).join(' / '), target:'reply-draft'};
}

function focusResult(id) {
  const target = document.getElementById(id);
  const disclosure = target.closest('details');
  if (disclosure) disclosure.open = true;
  const card = id==='first-risk' ? disclosure : id==='reply-draft' ? target.closest('.desk-draft') : null;
  target.focus({preventScroll:true});
  if (!card) {
    target.scrollIntoView({block:'nearest'});
    return;
  }
  card.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',block:'center'});
  card.removeAttribute('data-flash');
  void card.offsetWidth;
  card.dataset.flash = 'true';
}

function fieldDisplayValue(name, detail, locale, t) {
  return name==='数量' && detail.value!==null
    ? new Intl.NumberFormat(locale).format(BigInt(detail.value))
    : describeField(name,detail,locale,t);
}

function OrderField({name, detail, locale, t, highlight, value, ready}) {
  const label = localTerm(name,locale);
  const displayValue = value && highlight && detail.status!=='missing' ? <span className="desk-term-highlight">{value}</span> : value;
  return <div>
    <dt>{label}</dt>
    <dd data-missing={detail.status==='missing'}>
      {ready && detail.quotes?.length>0 ? <details className="desk-source-quote">
        <summary aria-label={t.sourceQuote+' · '+label+' '+value}>{displayValue}</summary>
        {detail.quotes.map((quote,index)=><blockquote key={index}>{quote}</blockquote>)}
      </details> : displayValue}
    </dd>
  </div>;
}

export default function App() {
  const [locale, setLocale] = useState('zh');
  const t = interfaceCopy(locale);
  const [inquiry, setInquiry] = useState('');
  const [sidebarTab, setSidebarTab] = useState('mail');
  const [mailSource, setMailSource] = useState(null);
  const [activeChannel, setActiveChannel] = useState('qq');
  const [intakeSource, setIntakeSource] = useState('manual');
  const [feedbackCount, setFeedbackCount] = useState(localFeedbackCount);
  const [mailDraftAction, setMailDraftAction] = useState(null);
  const [knownBuyerDomain, setKnownBuyerDomain] = useState('');
  const [review, setAnalysis] = useState(null);
  const [lang, setLang] = useState('en');
  const [version, setVersion] = useState(0);
  const [draftEdits, setDraftEdits] = useState({});
  const [draftBuffer, setDraftBuffer] = useState(null);
  const [draftError, setDraftError] = useState(null);
  const [message, setMessage] = useState('');
  const [validation, setValidation] = useState('');
  const [receipts, setReceipts] = useState({});
  const [feedbackDraft, setFeedbackDraft] = useState(null);
  const [query, setQuery] = useState('');
  const [sampleScope, setSampleScope] = useState('quick');
  const [filter, setFilter] = useState('全部');
  const [saved, setSaved] = useState([]);
  const input = useRef(null);
  const draftInput = useRef(null);
  const clearInboxSource = useCallback((provider, source)=>{
    if (mailSource?.provider !== provider || (source && mailSource.source !== source)) return;
    setInquiry('');
    setIntakeSource('manual');
    setMailSource(null);
    setMailDraftAction(null);
    setAnalysis(null);
    setDraftBuffer(null);
    setDraftEdits({});
    setFeedbackDraft(null);
    setValidation('');
    setMessage('');
  },[mailSource]);

  useEffect(() => {
    document.documentElement.lang = locale==='en' ? 'en' : 'zh-CN';
    document.title = t.brand+' · '+t.title;
  }, [locale, t.title, t.brand]);

  useEffect(()=>{
    if (!message) return;
    const timer = setTimeout(()=>setMessage(''),4500);
    return ()=>clearTimeout(timer);
  },[message]);

  const analysis = review?.details ? review : null;
  useAutosizeTextarea(input, inquiry);
  useAutosizeTextarea(draftInput, analysis ? draftBuffer : null);
  const reviewing = review?.modelStatus === 'modelChecking';
  const domain = analysis?.domain;
  const reviewId = review?.id;
  const modelInput = review?.modelInput;
  useEffect(()=>{
    if (!modelInput) return;
    const controller = new AbortController();
    const request = modelRequest(controller.signal);
    const apply = update=>{
      if (controller.signal.aborted) return;
      setAnalysis(previous=>{
        if (previous?.id!==reviewId) return previous;
        if (update.hits && previous.domainStatus==='unreachable') {
          return {...previous,...update,level:update.level==='red' ? 'red' : 'yellow',
            hits:[...update.hits,unreachableSignal(previous.domain)]};
        }
        return {...previous,...update};
      });
    };
    async function enrich() {
      const extraction = await extractModelDetails(modelInput.text,request).catch(()=>null);
      if (controller.signal.aborted) return;
      if (!extraction) {
        apply({modelStatus:'modelFailed'});
        return;
      }
      const fields = fieldValues(extraction.details);
      const risk = grade(fields,modelInput.signals,modelInput.text,modelInput.domainComparison);
      apply({details:extraction.details, fields, ...risk, modelStatus:'modelReady', draftPending:extraction.attempts===1});
      if (extraction.attempts===1) {
        const modelDrafts = await selectModelDrafts(fields,risk.hits,modelInput.language,request,extraction.details).catch(()=>({}));
        apply({modelDrafts, modelDraftHits:risk.hits, draftPending:false});
      }
    }
    enrich();
    return ()=>controller.abort();
  },[modelInput,reviewId]);
  useEffect(() => {
    if (!domain) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]);
    async function check() {
      let status;
      try {
        status = await checkBusinessDomain(domain, signal);
      } catch {
        status = 'unknown';
      }
      if (controller.signal.aborted) return;
      setAnalysis(previous => {
        if (previous?.id !== reviewId) return previous;
        if (status !== 'unreachable') return {...previous, domainStatus:status};
        return {...previous, domainStatus:status, level:previous.level==='red' ? 'red' : 'yellow',
          hits:[...previous.hits,unreachableSignal(domain)]};
      });
    }
    check();
    return () => controller.abort();
  }, [domain, reviewId]);

  const quickScope = sampleScope === 'quick';
  const search = searchKey(query.trim());
  const visible = (quickScope ? cases : multilingualCases).filter(item =>
    (quickScope || sampleScope === 'all' || sampleScope === item.language) &&
    (filter === '全部' || (filter === '已收藏' ? saved.includes(item.id) : filter === item.type)) &&
    [item.id, item.title, item.preview, item.type, localTerm(item.title,'en'), localTerm(item.type,'en'), ...(item.keywords ?? [])]
      .some(value => typeof value === 'string' && searchKey(value).includes(search))
  );

  const fields = analysis ? Object.entries(analysis.details).sort(([,a],[,b])=>
    Number(a.status==='missing') - Number(b.status==='missing')) : [];
  const completeness = analysis && t[analysis.completeness >= 4 ? 'complete' : analysis.completeness >= 2 ? 'partial' : 'incomplete'];
  const confirmations = analysis && (locale==='en' ? analysis.needsConfirmationEn : analysis.needsConfirmation);
  const localized = (record,key) => locale==='en' ? record[key+'En'] ?? record[key] : record[key];
  const experts = analysis ? recommend(analysis.hits,undefined,analysis.zhihuSearches) : [];
  const recommendation = analysis && nextStep(analysis,confirmations,t,locale,localized);
  const primaryHit = analysis?.hits[0];
  const riskCount = analysis?.hits.length;
  const riskCountLabel = analysis && (analysis.level==='red'
    ? t.riskCount.replace('{n}',riskCount)
    : riskCount || confirmations.length
      ? t.checkCount.replace('{n}',riskCount+confirmations.length)
      : analysis.level==='green' ? t.noSignals : t.pendingDetails);
  const paymentConcern = analysis && (confirmations.length>0 || analysis.hits.some(hit=>hit.id.startsWith('PAY-')));
  const paymentDetail = analysis?.details.付款方式;
  const riskQuote = primaryHit?.signal ?? (confirmations?.length ? paymentDetail?.quotes?.[0] : null);
  const riskHeadline = primaryHit ? localized(primaryHit,'reason')
    : confirmations?.length && paymentDetail?.value ? t.buyerPayment.replace('{terms}',paymentDetail.value)
    : confirmations?.[0] ?? recommendation?.title;
  const sourceChannel = mailSource && mailChannels.find(([id])=>id===mailSource.provider);
  const sourceLabel = mailSource?.provider==='custom' ? t.customSource
    : sourceChannel ? sourceChannel[locale==='en' ? 2 : 1]
    : intakeSource==='sample' ? t.samplesTab : t.manualSource;
  const modelDraft = version===0 && analysis?.modelDraftHits===analysis?.hits ? analysis?.modelDrafts?.[lang] : null;
  const editedDraft = draftEdits[lang];
  const editingDraft = draftBuffer !== null;
  const candidate = analysis ? editedDraft ?? modelDraft ?? draft(analysis.fields, analysis.hits, lang, version, analysis.details) : null;
  const draftText = !editingDraft && candidate && allowed(candidate, lang) ? candidate : null;
  const mailAction = mailDraftAction?.visible && mailDraftAction.matchesSelection &&
    mailDraftAction.source===analysis?.source ? mailDraftAction : null;
  const gmailDraft = mailAction?.provider === 'gmail';
  const customDraft = mailAction?.provider === 'custom';
  const buyerName = analysis?.buyerContact?.name || analysis?.buyerPhone?.name;
  const buyerFields = [
    [t.buyerSender,buyerName], [t.buyerEmail,analysis?.buyerContact?.email], [t.buyerPhone,analysis?.buyerPhone?.phone]
  ].filter(([,value])=>value);
  const nextAdvice = analysis && (primaryHit || !confirmations.length ? recommendation.title : t.confirmPaymentAdvice);
  const readyRisk = analysis && analysis.domainStatus!=='checking';
  const {step, visible:[shownFields,[shownLevel,shownHeadline,shownQuote,shownAdvice,...shownSignals],[shownDraft]]} = useReviewReveal(analysis?.id, [
    [...fields.map(([name,detail])=>fieldDisplayValue(name,detail,locale,t)), ...buyerFields.map(([,value])=>value)],
    readyRisk ? [t[analysis.level+'Eyebrow'], riskHeadline, riskQuote || '', nextAdvice, ...analysis.hits.map(hit=>hit.signal)] : null,
    analysis && !analysis.draftPending ? [draftText ?? t.blocked] : null,
  ]);
  const fieldsReady = step>0;
  const risksReady = step>1;
  const draftReady = step>2;
  const shownQuestions = draftText ? draftQuestions(analysis.fields,analysis.hits,lang,analysis.details)
    .filter(question=>draftText.split(/\n+/).some(line=>line.trim()===question.text)) : [];

  function applyDraftEdit() {
    const text = draftBuffer.trim();
    const issue = draftIssue(text,lang);
    if (issue) {
      setDraftError(issue);
      return;
    }
    setDraftEdits(previous=>({...previous,[lang]:text}));
    setDraftBuffer(null);
    setDraftError(null);
    setMessage('draftApplied');
  }

  function restoreDraft() {
    setDraftEdits(previous=>{
      const next = {...previous};
      delete next[lang];
      return next;
    });
    setMessage('draftRestored');
  }

  function edit(text, source='manual') {
    setInquiry(text);
    setIntakeSource(source);
    setMailSource(null);
    setAnalysis(null);
    setValidation('');
    setMessage('');
  }

  async function searchZhihu(ruleId) {
    const update = result=>setAnalysis(previous=>previous?.id===reviewId
      ? {...previous, zhihuSearches:{...previous.zhihuSearches,[ruleId]:result}}
      : previous);
    update({status:'loading'});
    const result = await lookupZhihu(ruleId).catch(()=>({status:'unavailable'}));
    update(result);
  }

  function loadCase(item) {
    setKnownBuyerDomain('');
    edit(locale==='zh' && item.zh ? item.zh : item.text,'sample');
    input.current.focus();
  }

  function switchSidebarTab(event) {
    const index = sidebarTabs.indexOf(sidebarTab);
    const last = sidebarTabs.length - 1;
    const next = {ArrowLeft: (index + last) % sidebarTabs.length,
      ArrowRight: (index + 1) % sidebarTabs.length, Home: 0, End: last}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setSidebarTab(sidebarTabs[next]);
    event.currentTarget.querySelectorAll('[role="tab"]')[next].focus();
  }

  function analyze(event) {
    event.preventDefault();
    if (reviewing) return;
    const text = restorePastedLineBreaks(inquiry);
    if (text !== inquiry) setInquiry(text);
    analyzeText(text,knownBuyerDomain,mailSource);
  }

  function analyzeText(text, knownDomain, source) {
    const {text:cleaned, domainSource, buyerContact, buyerPhone} = prepareInquiry(text,source?.from,
      source?.provider === 'whatsapp' ? source : undefined);
    if (cleaned.length < 20) {
      setValidation('short');
      input.current.focus();
      return;
    }
    const language = inquiryLanguage(cleaned) ?? locale;
    setLang(language);
    const signals = domainSignal(domainSource);
    const businessDomain = signals.length ? undefined : buyerDomain(domainSource);
    const domainComparison = compareBuyerDomains(buyerDomain(domainSource),knownDomain);
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte=>byte.toString(16).padStart(2,'0')).join('');
    setAnalysis({id, source, buyerContact, buyerPhone, domain:businessDomain, domainStatus:businessDomain ? 'checking' : null,
      modelInput:{text:cleaned,signals,domainComparison,language}, modelStatus:'modelChecking'});
    setVersion(0);
    setDraftEdits({});
    setDraftBuffer(null);
    setDraftError(null);
    setReceipts({});
    setFeedbackDraft(null);
    setValidation('');
    setMessage('');
    if (source || matchMedia('(width < 768px)').matches) focusResult('parsed-status');
  }

  function chooseMail(item) {
    setKnownBuyerDomain('');
    edit(item.body);
    setMailSource(item);
    analyzeText(item.body,'',item);
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage('copied');
    } catch {
      setMessage('clipboardError');
    }
  }

  function submitFeedback(event, hit) {
    event.preventDefault();
    const {reason} = feedbackDraft;
    try {
      const id = recordFeedback(hit.id,analysis.id,{reason,ruleVersion:hit.version});
      setReceipts(previous=>({...previous,[hit.id]:{id,reason}}));
      setFeedbackDraft(null);
      setFeedbackCount(localFeedbackCount());
      setMessage('reported');
    } catch {
      setFeedbackDraft(previous=>({...previous,error:true}));
    }
  }

  function removeFeedback(ruleId) {
    try {
      undoFeedback(receipts[ruleId].id);
      setReceipts(previous=>({...previous,[ruleId]:null}));
      setFeedbackCount(localFeedbackCount());
      setMessage('undone');
    } catch {
      setMessage('reportError');
    }
  }

  function exportFeedback() {
    try {
      const entries = readFeedback();
      if (!entries.length) {
        setMessage('noReports');
        return;
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(entries, null, 2)], {type:'application/json'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'kanshan-feedback.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('exported');
    } catch {
      setMessage('exportError');
    }
  }

  return (
    <main className="desk">
      <div className="desk-shell">
        <div className="desk-workspace">
          <aside className="desk-sidebar" aria-label={t.sources}>
            <div className="desk-sidebar-tabs" role="tablist" aria-label={t.sources} onKeyDown={switchSidebarTab}>
              {sidebarTabs.map(tab => <button key={tab} type="button" role="tab" id={'desk-tab-'+tab}
                aria-controls={'desk-panel-'+tab} aria-selected={sidebarTab===tab}
                aria-describedby={tab==='domain' && knownBuyerDomain.trim() ? 'desk-domain-set' : undefined}
                tabIndex={sidebarTab===tab ? 0 : -1} onClick={()=>setSidebarTab(tab)}>
                {t[tab+'Tab']}
                {tab==='domain' && knownBuyerDomain.trim() && <span className="desk-domain-dot" aria-hidden="true" />}
              </button>)}
            </div>
            <span id="desk-domain-set" hidden>{t.domainSet}</span>
            <div id="desk-panel-mail" role="tabpanel" aria-labelledby="desk-tab-mail" hidden={sidebarTab !== 'mail'} className="desk-sidebar-panel">
              <Mailbox onChoose={chooseMail} onSignOut={clearInboxSource} onActionStateChange={setMailDraftAction}
                onChannelChange={setActiveChannel} draftSource={analysis?.source}
                draft={draftReady ? draftText : null} editingDraft={editingDraft && Boolean(analysis)} locale={locale} />
            </div>
            <section id="desk-panel-samples" role="tabpanel" aria-labelledby="desk-tab-samples"
              hidden={sidebarTab !== 'samples'} className="desk-sidebar-panel desk-library">
              <label className="grid gap-1 text-sm mb-3">
                {t.sampleScope}
                <select className="desk-input" value={sampleScope} onChange={event=>{
                  setSampleScope(event.target.value);
                  setFilter('全部');
                }}>
                  <option value="quick">{t.quickCases}</option>
                  <optgroup label={t.multilingualSamples}>
                    <option value="all">{t.allLanguages} · {multilingualCases.length}</option>
                    {Object.entries(sampleLanguages).map(([code,label])=><option key={code} value={code}>{label}</option>)}
                  </optgroup>
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                {t.search}
                <input type="search" value={query} onChange={event=>setQuery(event.target.value)}
                  placeholder={t.searchPlaceholder} className="desk-input" />
              </label>
              <div className="desk-filters" role="group" aria-label={t.filters}>
                {(quickScope ? filters : ['全部','已收藏']).map(label=><button key={label} aria-pressed={label===filter} onClick={()=>setFilter(label)}
                  className={button}>{localTerm(label,locale)}</button>)}
              </div>
              {quickScope && <p className="mb-2 text-xs text-neutral-600">{t.quickPair}</p>}
              <div className="desk-example-list desk-example-scroll desk-thin-scroll">
                {visible.map(item=><article key={item.id} className="desk-example">
                  <button className="desk-example-load" onClick={()=>loadCase(item)}>
                    <span className="font-mono text-xs">{item.id} · {item.preview}</span>
                    <strong>{localTerm(item.title,locale)}</strong>
                  </button>
                  <button className={button+' desk-save'} aria-label={t.save+' '+localTerm(item.title,locale)} aria-pressed={saved.includes(item.id)}
                    onClick={()=>setSaved(previous=>previous.includes(item.id)?previous.filter(id=>id!==item.id):[...previous,item.id])}>
                    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill={saved.includes(item.id)?'currentColor':'none'} stroke="currentColor" strokeWidth="1.5"><path d="M6 4h12v16l-6-4-6 4z" /></svg>
                  </button>
                </article>)}
              </div>
              {!visible.length && <p className="py-2 text-sm text-neutral-600">{t.noCases}</p>}
            </section>
            <section id="desk-panel-domain" role="tabpanel" aria-labelledby="desk-tab-domain"
              hidden={sidebarTab !== 'domain'} className="desk-sidebar-panel desk-library desk-domain">
              <h2 className="mb-2 text-sm font-semibold text-neutral-900">{t.buyerDomainOptions}</h2>
              <label className="grid gap-1.5">
                {t.knownBuyerDomain}
                <input value={knownBuyerDomain} maxLength={253} autoCapitalize="none" spellCheck={false} placeholder="example.com"
                  className="desk-input"
                  onChange={event=>{setKnownBuyerDomain(event.target.value);setAnalysis(null);setValidation('');setMessage('');}} />
              </label>
            </section>
            <div className="desk-sidebar-footer">
              <label className="desk-interface-language">
                <span className="sr-only">{t.language}</span>
                <select value={locale} onChange={event=>setLocale(event.target.value)} className="desk-button desk-select">
                  <option value="zh" lang="zh-CN">简体中文</option><option value="en" lang="en">English</option>
                </select>
              </label>
              <a href="/assets/mailbox-setup.html" target="_blank" rel="noopener"
                className="desk-text-button inline-flex min-h-11 items-center gap-1 text-xs font-medium underline underline-offset-2">
                {t.mailSetupGuide} <span aria-hidden="true">↗</span>
              </a>
            </div>
          </aside>
          <div className="desk-main">
            <section className="desk-intro">
              <div>
                <h1 className="desk-brand-lockup">
                  <span>{t.brand}</span>
                  <span className="desk-brand-times" aria-hidden="true">×</span>
                  <img src={zhihuLogo} alt={t.zhihuBrand} className="desk-brand-zhihu" />
                </h1>
                <p>{t.description}</p>
              </div>
              <TradeGlobe />
            </section>
            <div className="desk-intake-grid">
              <form className={frame+' desk-intake'} onSubmit={analyze}>
                <div className="desk-intake-heading">
                  <label htmlFor="inquiry">{t.inquiry}</label>
                  {inquiry && <span>{t.source} · {sourceLabel}</span>}
                </div>
                <textarea id="inquiry" ref={input} rows={5} maxLength={5000} value={inquiry}
                  onChange={event=>edit(event.target.value)} placeholder={t.placeholder}
                  aria-invalid={Boolean(validation)} aria-describedby={validation ? 'inquiry-error' : undefined}
                  className="desk-input desk-inquiry desk-autosize desk-thin-scroll" />
                <div className="desk-actions">
                  <button className={button+' desk-primary'} type="submit" disabled={reviewing}>{reviewing ? t.reviewing : t.run}</button>
                  <button className={textButton} type="button" onClick={()=>loadCase(example)}>{t.load}</button>
                  <span className="desk-counter">{inquiry.length} / 5000</span>
                </div>
                {validation && <p id="inquiry-error" role="alert" className="desk-intake-error">{t[validation]}</p>}
              </form>

              <section className={frame+' desk-result desk-parsed'} aria-labelledby="parsed-status">
                <div className="desk-result-heading"><h2 id="parsed-status" tabIndex={-1}>{t.parsed}</h2>{analysis && <span title={t.model}>{t.fromInquiry}</span>}</div>
                <div className="desk-result-body">
                  {!analysis && (review
                    ? <p role={reviewing ? 'status' : 'alert'} className="desk-review-status" data-state={reviewing ? 'loading' : 'error'}>{t[review.modelStatus]}</p>
                    : <p className="mt-2 text-sm text-neutral-500">{t.parsedEmpty}</p>)}
                  {analysis && <dl className="desk-fields" aria-busy={!fieldsReady}>
                    {fields.map(([name,detail],index)=><OrderField key={name} name={name} detail={detail} locale={locale} t={t}
                      value={shownFields[index]} ready={fieldsReady} highlight={name==='付款方式' && paymentConcern} />)}
                  </dl>}
                  {buyerFields.length>0 && <section className="desk-buyer" aria-labelledby="buyer-contact-heading">
                    <h3 id="buyer-contact-heading" className="text-sm font-semibold">{t.buyerInformation}</h3>
                    <dl className="desk-buyer-fields" aria-busy={!fieldsReady}>
                      {buyerFields.map(([label],index)=><div key={label}>
                        <dt className="text-neutral-500">{label}</dt>
                        <dd className="break-words">{shownFields[fields.length+index]}</dd>
                      </div>)}
                    </dl>
                  </section>}
                </div>
              </section>
            </div>

            <section id="review-results" aria-label={t.results} className="desk-results">
              <div className="desk-results-heading">
                <h2>{t.results}</h2>
                <button className={button} disabled={!risksReady} onClick={()=>copy([
                  recommendation.title, t[analysis.level], completeness+' · '+analysis.completeness+'/5',
                  ...fields.map(([name,detail])=>localTerm(name,locale)+': '+describeField(name,detail,locale,t)),
                  ...confirmations, ...analysis.hits.map(hit=>hit.signal+': '+localized(hit,'reason'))
                ].join('\n'))}>{t.summary}</button>
              </div>
              <div className="desk-results-grid" data-ready={Boolean(analysis)}>
                <article className={frame+' desk-result desk-risk'}>
                  <div className="desk-result-heading">
                    <h3 id="risk-status" tabIndex={-1}>{t.risk}</h3>
                    {risksReady && <span>{riskCountLabel}</span>}
                  </div>
                  <div className="desk-result-body">
                    {!shownLevel && <p className="text-sm text-neutral-500">{reviewing || analysis ? t.riskQueued : t.riskEmpty}</p>}
                    {shownLevel && <>
                      <div className="desk-risk-state" data-level={analysis.level} aria-busy={!risksReady}>
                        <p>{shownLevel}</p>
                        <strong>{shownHeadline}</strong>
                      </div>
                      {(shownQuote || shownAdvice) && <div className="desk-risk-summary" data-has-quote={Boolean(shownQuote)}>
                        {shownQuote && <section className="desk-risk-section">
                          <h4>{t.originalEvidence}</h4>
                          <blockquote>{shownQuote}</blockquote>
                        </section>}
                        <section className="desk-risk-section">
                          <h4>{t.nextStep}</h4>
                          <p>{shownAdvice}</p>
                          {risksReady && <details className="desk-recommendation">
                            <summary>{t.reviewDetails}</summary>
                            <p className="mt-2 text-neutral-600">{recommendation.reason}</p>
                            <div className="desk-completeness">
                              <span aria-hidden="true" className="desk-completeness-meter">
                                {Array.from({length:5},(_,index)=><i key={index} data-filled={index<analysis.completeness} />)}
                              </span>
                              <span>{completeness} · {analysis.completeness}/5</span>
                            </div>
                            <button className={button+' mt-2'} onClick={()=>focusResult(recommendation.target)}>
                              {recommendation.target==='reply-draft' ? t.checkDraft : t.checkRisk}
                            </button>
                          </details>}
                        </section>
                      </div>}
                      {risksReady && analysis.domain && analysis.domainStatus !== 'unreachable' && <p className="mt-2 text-xs text-neutral-600" role="status">
                        {t[analysis.domainStatus]} · {analysis.domain}
                      </p>}
                      {risksReady && confirmations.slice(primaryHit ? 0 : 1).map(note=><p key={note} className="mt-2 text-sm text-amber-800">{note}</p>)}
                      {analysis.hits.map((hit,index) => shownSignals[index] && <details key={reviewId+':'+hit.id} className="desk-risk-hit" inert={!risksReady}>
                        <summary id={index===0 ? 'first-risk' : undefined}>
                          <strong>{shownSignals[index]}</strong>
                          <span className="desk-risk-tag" data-level={hit.level}>{t[hit.level+'Tag']}</span>
                        </summary>
                        {hit.context && <p className="mt-1 text-xs text-neutral-600">{t.context}: {hit.context}</p>}
                        {hit.businessReview==='pending' && <p className="mt-1 text-xs text-amber-800">{t.pending}</p>}
                        {hit.version && <p className="mt-1 text-xs text-neutral-600">
                          {hit.id} · {t.version} {hit.version}{hit.effectiveDate && ' · '+t.effective+' '+hit.effectiveDate}
                        </p>}
                        <p className="mt-1 text-neutral-700">{localized(hit,'reason')}</p>
                        {hit.action && <p className="mt-1 text-sm">{t.action}: {localized(hit,'action')}</p>}
                        {hit.questions && <p className="mt-1 text-sm">{t.ask}: {hit.questions[locale]}</p>}
                        {hit.evidence ? <EvidenceCard entry={hit.evidence} t={t} localized={localized} />
                          : <p className="mt-1 text-xs text-neutral-500">{t.noEvidence}</p>}
                        {hit.evidenceList?.length>1 && <details className="mt-2">
                          <summary className="w-fit cursor-pointer py-1 text-xs font-medium text-neutral-700">
                            {t.extraEvidence} ({hit.evidenceList.length-1})
                          </summary>
                          {hit.evidenceList.slice(1).map(entry=>
                            <EvidenceCard key={entry.url} entry={entry} t={t} localized={localized} />
                          )}
                        </details>}
                        <LiveEvidence hit={hit} result={analysis.zhihuSearches?.[hit.id]}
                          search={()=>searchZhihu(hit.id)} t={t} locale={locale} />
                        {receipts[hit.id] ? <div className="mt-2 flex flex-wrap items-center gap-2">
                          <p className="text-xs text-neutral-600">{t[receipts[hit.id].reason]}</p>
                          <button className={button} onClick={()=>removeFeedback(hit.id)}>{t.undo}</button>
                        </div> : <>
                          <button className={button+' mt-2'} aria-expanded={feedbackDraft?.ruleId===hit.id}
                            aria-controls={feedbackDraft?.ruleId===hit.id ? 'feedback-'+hit.id : undefined}
                            onClick={()=>setFeedbackDraft(previous=>previous?.ruleId===hit.id ? null : {ruleId:hit.id,reason:''})}>{t.report}</button>
                          {feedbackDraft?.ruleId===hit.id && <form id={'feedback-'+hit.id} className="mt-2 rounded-md border border-neutral-200 bg-neutral-50 p-2"
                            onSubmit={event=>submitFeedback(event,hit)}>
                            <label className="grid gap-1 text-sm">
                              {t.feedbackReason}
                              <select className="desk-input" required value={feedbackDraft.reason}
                                onChange={event=>setFeedbackDraft({ruleId:hit.id,reason:event.target.value})}>
                                <option value="">{t.chooseFeedbackReason}</option>
                                {feedbackReasons.map(reason=><option key={reason} value={reason}>{t[reason]}</option>)}
                              </select>
                            </label>
                            {feedbackDraft.error && <p role="alert" className="mt-2 text-sm text-red-700">{t.reportError}</p>}
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button className={button+' desk-primary'} type="submit" disabled={!feedbackDraft.reason}>{t.submitFeedback}</button>
                              <button className={button} type="button" onClick={()=>setFeedbackDraft(null)}>{t.cancelFeedback}</button>
                            </div>
                          </form>}
                        </>}
                      </details>)}
                      {risksReady && experts.length>0 && <section aria-labelledby="related-zhihu-authors" className="desk-risk-section border-t border-neutral-200 pt-3">
                        <h4 id="related-zhihu-authors">{t.relatedZhihuAuthors}</h4>
                        <ul className="mt-2 grid gap-2">
                          {experts.map(expert=><li key={expert.url} className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 pt-3">
                            <p className="flex items-center gap-1.5 text-sm font-semibold text-neutral-900"><ZhihuSourceIcon />{expert.name}</p>
                            <p className="mt-1 text-sm leading-relaxed">{t.zhihuAuthorContext.replace(/\{(signal|topic)\}/g,
                              (_,key)=>key==='signal' ? expert.riskSignal : localized(expert,'market'))}</p>
                            {expert.evidenceCount>0 && <p className="mt-1 text-xs text-neutral-500">{t.relatedZhihuAnswerCount.replace('{n}',expert.evidenceCount)}</p>}
                            <a href={expert.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-neutral-900 underline underline-offset-4">{t.openZhihuProfile} ↗</a>
                          </li>)}
                        </ul>
                      </section>}
                    </>}
                  </div>
                </article>
                <article className={frame+' desk-result desk-draft'}>
                  <div className="desk-result-heading">
                    <h3 id="reply-draft" tabIndex={-1}>{t.draft}</h3>
                    <select aria-label={t.draftLang} value={lang} onChange={event=>setLang(event.target.value)} disabled={!draftReady || editingDraft} className="desk-draft-language">
                      <option value="en">English</option><option value="zh">中文</option>
                      <option value="es">Español</option><option value="fr">Français</option><option value="pt">Português</option>
                    </select>
                  </div>
                  <div className="desk-result-body">
                    {!editingDraft && (shownDraft ? <div className="desk-draft-sheet" aria-busy={!draftReady}>
                      <p lang={lang==='zh' ? 'zh-CN' : lang}>{shownDraft}</p>
                    </div> : <p className="text-sm text-neutral-500">{reviewing || analysis ? t.draftQueued : t.draftEmpty}</p>)}
                    {analysis && editingDraft && <>
                      <label className="mt-3 grid gap-1 text-sm">
                        {t.draftInput}
                        <textarea ref={draftInput} className="desk-input desk-draft-input desk-autosize desk-thin-scroll" autoFocus rows={5} maxLength={10000}
                          value={draftBuffer} lang={lang==='zh' ? 'zh-CN' : lang}
                          aria-invalid={Boolean(draftError)} aria-describedby={draftError ? 'draft-edit-error' : undefined}
                          onChange={event=>{setDraftBuffer(event.target.value);setDraftError(null);}} />
                      </label>
                      {draftError && <p id="draft-edit-error" role="alert" className="mt-2 text-sm text-red-700">{t[draftError]}</p>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button className={button+' desk-primary'} onClick={applyDraftEdit}>{t.applyDraft}</button>
                        <button className={button} onClick={()=>{setDraftBuffer(null);setDraftError(null);}}>{t.cancelDraft}</button>
                      </div>
                    </>}
                    {draftReady && !editingDraft && <>
                      <div className="desk-draft-actions">
                        {mailAction && draftText && !mailAction.saved && !mailAction.unconfirmed &&
                          <button className={button+' desk-primary'} disabled={!mailAction.canWrite} onClick={mailAction.writeDraft}>
                            {mailAction.busy ? t.savingMailDraft : customDraft ? t.fillCustomMailDraft : gmailDraft ? t.fillGmailDraft : t.fillMailDraft}
                          </button>}
                        {draftText && analysis.buyerPhone?.whatsapp &&
                          (analysis.source?.provider === 'whatsapp' ? Boolean(analysis.source.whatsapp)
                            : !analysis.source && activeChannel === 'whatsapp') &&
                          <a className={button+' desk-primary'} target="_blank" rel="noreferrer"
                            href={'https://wa.me/'+analysis.buyerPhone.whatsapp+'?text='+encodeURIComponent(draftText)}>{t.openWhatsApp}</a>}
                        {mailAction?.draftUrl && (mailAction.saved || mailAction.unconfirmed) &&
                          <a href={mailAction.draftUrl} target="_blank" rel="noreferrer" className={button+' desk-primary'}>
                            {customDraft ? (mailAction.saved ? t.openCustomMailToSend : t.openCustomMailToCheck)
                              : gmailDraft ? (mailAction.saved ? t.openGmailToSend : t.openGmailToCheck)
                              : (mailAction.saved ? t.openMailToSend : t.openMailToCheck)}
                          </a>}
                        <button className={mailAction ? button : button+' desk-primary'} disabled={!draftText} onClick={()=>copy(draftText)}>{t.copyDraft}</button>
                        <button className={button} onClick={()=>{setDraftBuffer(draftText ?? '');setMessage('');}}>{t.editDraft}</button>
                        {editedDraft ? <button className={textButton+' desk-regenerate'} onClick={restoreDraft}>{t.restoreDraft}</button>
                          : <button className={textButton+' desk-regenerate'} disabled={version >= 3} onClick={()=>{setVersion(version+1); setMessage('regenerated');}}>{t.regenerate}</button>}
                      </div>
                      {shownQuestions.length>0 && <details className="desk-question-sources">
                        <summary className="cursor-pointer">{t.questionSources} ({shownQuestions.length})</summary>
                        <ul className="mt-2 space-y-2">
                          {shownQuestions.map(question=><li key={question.text}>
                            <strong>{question.hit ? question.hit.signal : localTerm(question.field,locale)}</strong><br />
                            <span lang={lang}>{question.text}</span>
                          </li>)}
                        </ul>
                      </details>}
                    </>}
                    {draftReady && mailAction && (mailAction.saved || mailAction.unconfirmed) &&
                      <div className={'mt-3 grid justify-items-start gap-2 rounded-md p-3 text-sm '+
                        (mailAction.saved ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900')}>
                        <p role="status">{mailAction.saved
                          ? (customDraft && !mailAction.draftUrl ? t.customDraftSavedInClient : t.mailDraftSaved)
                          : t.mailDraftUnconfirmed}</p>
                      </div>}
                    {draftReady && draftText && <p className="desk-draft-origin">{editedDraft ? t.draftManual : modelDraft ? t.draftModel : t.draftTemplate}</p>}
                  </div>
                </article>
              </div>
            </section>

            <div className="desk-footer">
              <p role="status">{message ? t[message] : feedbackCount===null ? t.feedbackUnavailable
                : feedbackCount ? t.feedbackCount.replace('{n}',feedbackCount) : t.feedbackEmpty}</p>
              <button className={textButton} onClick={exportFeedback}>{t.export}</button>
            </div>
          </div>
        </div>
      </div>
      <KanshanAssistant key={analysis?.id} analysis={analysis} locale={locale} draftLang={lang}
        riskLabel={analysis && t[analysis.level]} onDraft={!draftReady || editingDraft ? null : text=>{
          setDraftBuffer(text);
          setDraftError(null);
          setMessage('');
        }} />
    </main>
  );
}
