import {useEffect, useRef, useState} from 'react';
import {prepareInquiry} from '../F1/clean.js';
import {ZhihuSourceIcon} from '../F4/LiveEvidence.jsx';
import avatar from './kanshan-avatar.png';
import './assistant.css';

const fields = ['目的国', '数量', '贸易术语', '付款方式'];
const copy = {
  zh: {
    title:'问问看山', source:'知乎直答 · 知乎搜索', close:'关闭助手',
    welcome:'可以问我怎么核对交易条件、查找知乎帖子，或起草一封买家回复。',
    noReview:'先完成一封询盘体检，我会根据识别出的交易条件和风险提示回答。',
    context:'本次体检', data:'发送问题和脱敏后的体检字段，请勿输入客户联系方式。',
    risk:'这封询盘应优先核对什么？', riskAction:'优先核对什么',
    posts:'结合这封询盘，找几篇可参考的知乎文章或实操经验', postsAction:'搜索相关知乎帖子',
    draft:'根据当前体检结果起草一封给买家的回复，重点补齐待核对事项。', draftAction:'起草买家回复',
    sourcesHeading:'知乎搜索结果', searchFound:'找到 {n} 条知乎出处', searchEmpty:'知乎没有返回相关帖子，可以换个关键词再搜。',
    searchWaiting:'正在搜索知乎帖子…',
    input:'输入跟这封询盘有关的问题', send:'发送', waiting:'看山正在回答…', edit:'放入草稿编辑',
    notConfigured:'尚未配置知乎开放平台。', unauthorized:'当前凭证无法使用这项知乎开放平台能力。',
    rateLimited:'知乎接口请求太频繁或额度不足，请稍后重试。', unavailable:'知乎接口暂时未响应，请重试。',
  },
  en: {
    title:'Ask Kanshan', source:'Zhihu Zhida · Zhihu Search', close:'Close assistant',
    welcome:'Ask what to verify, search Zhihu posts, or draft a reply for the buyer.',
    noReview:'Review an inquiry first. I can then answer questions about its terms and risk signals.',
    context:'Current review', data:'Your question and redacted review fields are sent to Zhihu. Omit buyer contact details.',
    risk:'What should I verify first about this inquiry?', riskAction:'What to verify first',
    posts:'Find relevant Zhihu posts or practical guides for this inquiry.', postsAction:'Search Zhihu posts',
    draft:'Draft a reply to the buyer based on this review. Focus on the details that need confirmation.', draftAction:'Draft a reply',
    sourcesHeading:'Zhihu search results', searchFound:'Zhihu returned {n} results', searchEmpty:'Zhihu returned no relevant posts. Try a different query.',
    searchWaiting:'Searching Zhihu posts…',
    input:'Ask about this inquiry', send:'Send', waiting:'Kanshan is answering…', edit:'Open in draft editor',
    notConfigured:'The Zhihu Open Platform is not configured.', unauthorized:'The current key cannot use this Zhihu feature.',
    rateLimited:'Zhihu has reached a request or quota limit. Try again later.', unavailable:'Zhihu is temporarily unavailable. Try again.',
  },
};

function redact(text, analysis) {
  const {buyerContact, buyerPhone} = analysis;
  const sender = buyerContact && (buyerContact.name ? `${buyerContact.name} <${buyerContact.email}>` : buyerContact.email);
  const buyer = buyerPhone || (buyerContact?.name ? {name:buyerContact.name} : undefined);
  return prepareInquiry(text,sender,buyer).text;
}

function reviewContext(analysis) {
  const context = {'风险等级':analysis.level};
  for (const field of fields) {
    const value = analysis.fields[field];
    if (value !== undefined) context[field] = redact(String(value),analysis).slice(0,800);
  }
  if (analysis.hits.length) context.风险提示 = redact(analysis.hits.map(hit=>hit.reason).join('\n'),analysis).slice(0,800);
  if (analysis.needsConfirmation.length) context.待核对事项 = redact(analysis.needsConfirmation.join('\n'),analysis).slice(0,800);
  return context;
}

export default function KanshanAssistant({analysis, locale, draftLang, riskLabel, onDraft}) {
  const t = copy[locale];
  const dialog = useRef(null);
  const log = useRef(null);
  const request = useRef(null);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState([]);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);

  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{log.current.scrollTop = log.current.scrollHeight;},[turns,pending,error]);

  async function send(text, mode, typed = false) {
    if (!analysis || request.current) return;
    const query = redact(text,analysis);
    if (!query) return;
    const controller = new AbortController();
    request.current = controller;
    const language = mode==='draft' ? draftLang : locale;
    if (typed) setQuestion('');
    setPending({question:query,mode});
    setError(null);
    function showError(status) {
      setError(status);
      if (typed) setQuestion(current=>current || text);
    }
    try {
      const previous = turns.at(-1);
      const primaryRule = analysis.hits[0]?.id;
      const response = await fetch('/mail-api/zhihu/answer', {
        method:'POST', headers:{'Content-Type':'application/json'},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)]),
        body:JSON.stringify({question:query, mode, language, review:reviewContext(analysis),
          ...(primaryRule && {primaryRule}),
          ...(previous && {previous:{question:previous.question, answer:redact(previous.answer,analysis).slice(0,1200)}})}),
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || result.status!=='ok') {
        showError(['notConfigured','unauthorized','rateLimited'].includes(result.status) ? result.status : 'unavailable');
        return;
      }
      const isSearch = result.kind==='search';
      const sources = isSearch ? result.sources : [];
      if (isSearch ? typeof result.query!=='string' || !Array.isArray(sources)
        : typeof result.answer!=='string' || !result.answer.trim()) {
        showError('unavailable');
        return;
      }
      const answer = isSearch ? (sources.length ? t.searchFound.replace('{n}',sources.length) : t.searchEmpty) : result.answer;
      setTurns(current=>[...current,{question:query, answer, sources, searchQuery:isSearch ? result.query : null, mode, language}]);
    } catch (failure) {
      if (!controller.signal.aborted) showError('unavailable');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  }

  return <>
    <button type="button" className="kanshan-launch" aria-label={t.title} aria-haspopup="dialog" aria-controls="kanshan-dialog" onClick={()=>dialog.current.showModal()}>
      <img src={avatar} width="34" height="34" alt="" /><span aria-hidden="true">{t.title}</span>
    </button>
    <dialog id="kanshan-dialog" className="kanshan-dialog" ref={dialog} aria-labelledby="kanshan-title"
      onClick={event=>{if (event.target===dialog.current) dialog.current.close();}}>
      <div className="kanshan-frame">
        <header className="kanshan-header">
          <img src={avatar} width="44" height="44" alt="" />
          <div><h2 id="kanshan-title">{t.title}</h2><p>{t.source}</p></div>
          <button type="button" className="kanshan-close" aria-label={t.close} onClick={()=>dialog.current.close()}>×</button>
        </header>
        {analysis && <p className="kanshan-context" data-level={analysis.level}><span />{t.context} · {riskLabel}</p>}
        <div className="kanshan-log" ref={log} role="log" aria-label={t.title}>
          <p className="kanshan-reply">{analysis ? t.welcome : t.noReview}</p>
          {turns.map((turn,index)=><div className="kanshan-turn" key={index}>
            <p className="kanshan-question">{turn.question}</p>
            <p className="kanshan-reply" lang={turn.language}>{turn.answer}</p>
            {turn.sources?.length > 0 && <div className="kanshan-sources">
              <p className="kanshan-sources-label">{t.sourcesHeading} · {turn.searchQuery}</p>
              <ul>
                {turn.sources.map(entry=><li key={entry.kind+':'+entry.contentId}>
                  <a href={entry.url} target="_blank" rel="noreferrer">
                    <ZhihuSourceIcon /><span>{entry.title} ↗</span>
                  </a>
                  {entry.author && <small>{entry.author}</small>}
                  {entry.summary && <p className="kanshan-source-excerpt line-clamp-3">{entry.summary}</p>}
                </li>)}
              </ul>
            </div>}
            {turn.mode==='draft' && turn.language===draftLang && onDraft &&
              <button type="button" className="kanshan-chip" onClick={()=>{dialog.current.close();onDraft(turn.answer);}}>{t.edit}</button>}
          </div>)}
          {pending && <div className="kanshan-turn"><p className="kanshan-question">{pending.question}</p><p className="kanshan-wait">{pending.mode==='search' ? t.searchWaiting : t.waiting}</p></div>}
          {error && <p className="kanshan-error" role="alert">{t[error]}</p>}
        </div>
        {analysis && <form className="kanshan-compose" onSubmit={event=>{event.preventDefault();send(question,'ask',true);}}>
          <div className="kanshan-shortcuts">
            <button type="button" className="kanshan-chip" disabled={!!pending} onClick={()=>send(t.risk,'ask')}>{t.riskAction}</button>
            <button type="button" className="kanshan-chip" disabled={!!pending} onClick={()=>send(t.posts,'search')}>{t.postsAction}</button>
            <button type="button" className="kanshan-chip" disabled={!!pending} onClick={()=>send(t.draft,'draft')}>{t.draftAction}</button>
          </div>
          <div className="kanshan-input-row">
            <textarea rows="2" aria-label={t.input} placeholder={t.input} maxLength={500} value={question} enterKeyHint="send"
              onChange={event=>setQuestion(event.target.value)} onKeyDown={event=>{
                if (event.key!=='Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode===229) return;
                event.preventDefault();
                event.currentTarget.form.requestSubmit();
              }} />
            <button type="submit" disabled={!!pending || !question.trim()}>{t.send}</button>
          </div>
          <p>{t.data}</p>
        </form>}
      </div>
    </dialog>
  </>;
}
