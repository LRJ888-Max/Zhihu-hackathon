import {workbenchCopy, marketLabel} from './workbench-copy.js';
import {localTerm} from './locale.js';
import {rules} from '../F3/rules.js';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {advanceOrder, appendMessage, beginOrder, confirmRiskReview, editOrderDetails, inquiryPrefill, levelLabels,
  marketOptions, orderLabel, orderStages, followupStage, followupStages} from './workbench-state.js';

const timeOptions = {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'};
const timeFormatters = {zh:new Intl.DateTimeFormat('zh-CN',timeOptions), en:new Intl.DateTimeFormat('en',timeOptions)};
export const formatTime = (value,locale)=>timeFormatters[locale==='en' ? 'en' : 'zh'].format(new Date(value));

// Keep the global language control reachable while the workbench body is inert.
export function useWorkbenchDialog(dialog, onEscape) {
  const escape = useRef(onEscape);
  escape.current = onEscape;
  useLayoutEffect(()=>{
    const element = dialog.current;
    const opener = document.activeElement;
    const oldOverflow = document.body.style.overflow;
    element.show();
    document.body.style.overflow = 'hidden';
    function onKeyDown(event) {
      if (event.key==='Escape' && !event.defaultPrevented) {
        event.preventDefault();
        escape.current();
      }
    }
    window.addEventListener('keydown',onKeyDown);
    return ()=>{
      window.removeEventListener('keydown',onKeyDown);
      document.body.style.overflow = oldOverflow;
      element.close();
      queueMicrotask(()=>{if (opener?.isConnected) opener.focus({preventScroll:true});});
    };
  },[dialog]);
}

export function Heading({title, description, children}) {
  return <header className="wb-page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>;
}

export function ReviewLabel({locale,review}) {
  const t = workbenchCopy(locale);
  return <span className={'wb-badge wb-'+(review?.level ?? 'neutral')}>{review ? t(levelLabels[review.level]) : t("待体检")}</span>;
}

const stageTones = {'待体检':'yellow','待回复':'yellow','报价中':'info','已成交':'green','已完成':'neutral','已取消':'neutral'};
const summaryFields = ['目的国','品类','数量','贸易术语','付款方式'];

function CaseList({locale,items,selected,onSelect,quotations}) {
  const t = workbenchCopy(locale);
  return <nav className="wb-case-list" aria-label={t("已存询单列表")}>{[...items].reverse().map(item=>{
    const stage = followupStage(item,quotations);
    return (
    <button type="button" key={item.id} aria-current={item.id===selected ? 'true' : undefined} onClick={()=>onSelect(item.id)}>
      <strong>{item.title}</strong><span className="wb-case-list-meta"><span>{marketLabel(item.market,locale)}{item.sample && ' '+t("· 示例")}</span>
        <span className={'wb-badge wb-'+stageTones[stage]}>{t(stage)}</span></span>
    </button>);
  })}</nav>;
}

function OrderPanel({locale,inquiry,change,initialRegistering,onCancelRegistration}) {
  const t = workbenchCopy(locale);
  const [registering,setRegistering] = useState(initialRegistering);
  const [cancel,setCancel] = useState(false);
  const [saving,setSaving] = useState(false);
  const inFlight = useRef(false);
  const order = inquiry.order;
  const state = order?.events.at(-1).state;
  const index = orderStages.findIndex(step=>step.state===state);
  const step = orderStages[index];
  const next = index>=0 ? orderStages[index+1] : undefined;
  async function save(update) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try { return await change(update); }
    finally { inFlight.current = false; setSaving(false); }
  }
  return <section className="wb-panel" aria-labelledby="order-heading">
    <div className="wb-case-title"><div><h2 id="order-heading">{inquiry.title}</h2>
      <p>{marketLabel(inquiry.market,locale)} · {inquiry.sample ? t("示例询单") : inquiry.id}</p></div>
      <span className="wb-badge wb-neutral">{state ? t(orderLabel(state)) : t("待登记")}</span></div>
    {registering && <form className="wb-form wb-form-body" onSubmit={async event=>{
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const details = {reference:data.get('reference'),shipBy:data.get('shipBy')};
      const result = await save(item=>order ? editOrderDetails(item,order,details) : beginOrder(item,details));
      if (result) setRegistering(false);
    }}><div className="wb-two-fields"><label>{t("订单编号（可选）")}<input name="reference" maxLength="60" autoFocus defaultValue={order?.reference} placeholder={t("例如：买家的 PO 编号")} /></label>
      <label>{t("预计发货日（可选）")}<input name="shipBy" type="date" defaultValue={order?.shipBy} /></label></div>
      <div className="wb-flow-row"><button className="wb-primary" type="submit" disabled={saving}>{order ? t("保存订单信息") : t("确认登记")}</button>
        <button className="wb-secondary" type="button" disabled={saving} onClick={()=>order ? setRegistering(false) : onCancelRegistration()}>{t("取消")}</button></div>
    </form>}
    {order && !registering && <div className="wb-form-body">{(order.reference || order.shipBy) && <dl className="wb-order-meta">
      {order.reference && <div><dt>{t("订单编号")}</dt><dd>{order.reference}</dd></div>}
      {order.shipBy && <div><dt>{t("预计发货")}</dt><dd>{order.shipBy}</dd></div>}
    </dl>}
      {state!=='已取消' && <ol className="wb-order-progress" aria-label={t("订单进度")}>{orderStages.map(({state:stepState,label},position)=><li key={stepState}
        aria-current={position===index ? 'step' : undefined} data-done={position<index}><span aria-hidden="true" />{t(label)}</li>)}</ol>}
      {next && <div className="wb-order-next"><button type="button" className="wb-primary" data-next-order disabled={saving}
        onClick={()=>save(item=>advanceOrder(item,state,next.state))}>{t(step.action)}</button>
        <button type="button" className="wb-secondary" disabled={saving} onClick={()=>setRegistering(true)}>{t("修改订单信息")}</button></div>}
      <details className="wb-order-history"><summary>{t("查看跟进记录（{}）",order.events.length)}</summary>
        <ol className="wb-order-events">{order.events.map((event,position)=><li key={position}>
          <strong>{t(orderLabel(event.state))}</strong><time dateTime={event.at}>{formatTime(event.at,locale)}</time></li>)}</ol>
        {next && (cancel ? <div className="wb-flow-row"><button type="button" className="wb-secondary" disabled={saving}
          onClick={async()=>{if (await save(item=>advanceOrder(item,state,'已取消'))) setCancel(false);}}>{t("确认取消订单")}</button>
          <button type="button" className="wb-secondary" disabled={saving} onClick={()=>setCancel(false)}>{t("返回")}</button></div> :
          <button type="button" className="wb-order-cancel" disabled={saving} onClick={()=>setCancel(true)}>{t("取消订单")}</button>)}
      </details>
    </div>}
  </section>;
}

export function NewInquiryDialog({locale,intake,create,onClose,suggestion,cases,append}) {
  const t = workbenchCopy(locale);
  const dialog = useRef(null);
  const [edits,setEdits] = useState(null);
  const [creating,setCreating] = useState(false);
  const [mode,setMode] = useState('suggested');
  const suggested = inquiryPrefill(intake);
  const intakeKey = intake?.key;
  const overrides = edits?.key===intakeKey ? edits : null;
  const editField = (field,value)=>setEdits({...overrides,key:intakeKey,[field]:value});
  const [problem,setProblem] = useState('');
  const eligible = intake?.origin ? cases.filter(item=>!item.sample && item.messages.every(message=>
    !message.origin || message.origin.scope===intake.origin.scope)) : [];
  const showLink = eligible.length>0 && (mode==='append' || (mode==='suggested' && suggestion?.candidates?.length>0));
  const choices = mode==='suggested' ? suggestion?.candidates : eligible;
  useWorkbenchDialog(dialog,()=>{if (!creating) onClose();});
  return <dialog ref={dialog} className="wb-dialog" aria-labelledby="wb-create-heading">
    <form className="wb-form" onSubmit={async event=>{
      event.preventDefault();
      if (creating) return;
      const data = new FormData(event.currentTarget);
      setCreating(true);
      try {
        if (showLink) await append(data.get('existingCase'),intake);
        else await create({title:data.get('title'),market:data.get('market')},intake);
      }
      catch (error) {setProblem(error.message);setCreating(false);}
    }}>
      <div className="wb-case-title"><div><h2 id="wb-create-heading">{showLink ? t("追加到已有询单") : intake ? t("存为询单") : t("手动新建询单")}</h2>
        {showLink ? <p>{suggestion ? t(suggestion.reason) : t("选择这条来信所属的询单。")}</p>
          : intake && <p>{suggestion?.kind==='new' ? t(suggestion.reason+"。") : t("当前消息及已有体检会一起保存。")}</p>}</div></div>
      <div className="wb-form-body">
        {showLink ? <label>{t("归入询单")}<select key={`${mode}-${suggestion?.kind}`} name="existingCase" required
          defaultValue={suggestion?.kind==='same' && mode==='suggested' ? choices[0].id : ''}>
          <option value="" disabled>{t("请选择")}</option>{choices.map(item=><option key={item.id} value={item.id}>
            {item.title} · {marketLabel(item.market,locale)} · {item.id}</option>)}
        </select></label> : <><label>{t("询单名称")}<input name="title" maxLength="80" required placeholder={t("例如：太阳能灯补货")}
          value={overrides?.title ?? suggested.title} onChange={event=>editField('title',event.target.value)} autoFocus /></label>
        <label>{t("目的市场")}<input name="market" list="wb-inquiry-markets" maxLength="80" placeholder={t("其他或待确认")}
          value={overrides?.market ?? suggested.market} onChange={event=>editField('market',event.target.value)} /></label>
        <datalist id="wb-inquiry-markets">{marketOptions.map(item=><option key={item} value={item} label={marketLabel(item,locale)} />)}</datalist></>}
        {intake?.status==='modelChecking' && <p className="wb-muted" role="status">{t("正在完成询盘体检…")}</p>}
        {intake?.status==='modelFailed' && <p className="wb-muted" role="status">{t("体检未完成，可以手动填写。")}</p>}
        {problem && <p className="wb-feedback wb-error" role="alert">{t(problem)}</p>}
        <div className="wb-dialog-actions"><button className="wb-secondary" type="button" disabled={creating} onClick={onClose}>{t("取消")}</button>
          {eligible.length>0 && <button className="wb-secondary" type="button" disabled={creating} onClick={()=>{
            setMode(showLink ? 'new' : 'append');setProblem('');
          }}>{showLink ? t("另建询单") : t("追加到已有询单")}</button>}
          <button className="wb-primary" type="submit" disabled={creating || intake?.status==='modelChecking'}>
            {creating ? t("正在保存…") : showLink ? t("追加并体检") : t("保存询单")}</button></div>
      </div>
    </form>
  </dialog>;
}

function InquiryDetail({locale,inquiry,stage,change,loadMessage,openDraft,split,onOrder,onQuote}) {
  const t = workbenchCopy(locale);
  const [messageId,setMessageId] = useState();
  const [showHistory,setShowHistory] = useState(false);
  const [text,setText] = useState('');
  const [adding,setAdding] = useState(false);
  const latest = inquiry.messages.at(-1);
  const selected = inquiry.messages.find(item=>item.id===messageId) ?? latest;
  const firstVisible = showHistory ? 0 : Math.max(0,inquiry.messages.length-3);
  const previous = selected && inquiry.messages[inquiry.messages.indexOf(selected)-1];
  const hit = selected?.review?.hits[0];
  const reason = locale==='en' && hit ? rules.find(rule=>rule.id===hit.id && rule.version===hit.version)?.reasonEn ?? hit.reason : hit?.reason;
  const changed = selected?.review && previous?.review
    ? Object.entries(selected.review.fields).filter(([key,value])=>previous.review.fields[key] && previous.review.fields[key]!==value) : [];
  const nextStep = {
    '待体检': latest ? t("体检最新来信并核对交易条件。") : t("添加买家来信后即可开始体检。"),
    '待回复':t("核对回复草稿，再由业务员决定如何回复。"),
    '报价中':t("进入报价成交查看已存报价或试算下一版。"),
    '已成交':t("按实际履约情况更新订单进度。"),
    '已完成':t("订单流程已完成，可以查看跟进记录。"),
    '已取消':t("订单已取消，可以查看跟进记录。"),
  }[stage];
  return <><section className="wb-action-banner" aria-label={t("阶段与下一步建议")}>
    <div><span className={'wb-badge wb-'+stageTones[stage]}>{t(stage)}</span><p>{nextStep}</p></div>
    {stage==='待体检' && <button type="button" className="wb-primary"
      onClick={()=>latest ? loadMessage(inquiry,latest.id) : setAdding(true)}>{latest ? t("去体检") : t("添加买家消息")}</button>}
    {stage==='待回复' && <button type="button" className="wb-primary" onClick={()=>openDraft(inquiry,latest.id)}>{t("去处理回复草稿")}</button>}
    {stage==='报价中' && <a className="wb-primary" href="#quotes" onClick={onQuote}>{t("进入报价成交")}</a>}
    {stage==='已成交' && <button type="button" className="wb-primary" onClick={()=>onOrder(inquiry,true)}>{t("推进下一订单节点")}</button>}
  </section><section className="wb-panel wb-case" aria-labelledby="case-heading">
    <div className="wb-case-title"><div><h2 id="case-heading">{inquiry.title}</h2>
      <p>{marketLabel(inquiry.market,locale)} · {t("{} 条消息",inquiry.messages.length)} · {inquiry.sample ? t("示例询单") : inquiry.id}</p></div>
      <button type="button" className="wb-secondary" onClick={()=>onOrder(inquiry,false)}>{inquiry.order ? t("查看订单进度") : t("买家已确认，登记订单")}</button></div>
    <div className="wb-form-body">
      {selected && <>
          {inquiry.messages.length>3 && <button className="wb-secondary" type="button" onClick={()=>setShowHistory(!showHistory)}>
            {showHistory ? t("收起历史消息") : t("查看更早的 {} 条消息", inquiry.messages.length-3)}</button>}
          <div className="wb-versions" aria-label={t("消息版本")}>{inquiry.messages.slice(firstVisible).map((item,index)=><button type="button" key={item.id}
            aria-pressed={item.id===selected.id} onClick={()=>setMessageId(item.id)}>{t("第 {} 轮",firstVisible+index+1)}<time>{formatTime(item.at,locale)}</time></button>)}</div>
          <div className="wb-term"><dl className="wb-inquiry-fields">{summaryFields.map(field=><div key={field}>
            <dt>{localTerm(field,locale)}</dt><dd>{selected.review?.fields[field] || t("待确认")}</dd>
          </div>)}<div><dt>{t("风险等级")}</dt><dd><ReviewLabel locale={locale} review={selected.review} /></dd></div></dl>
            <MessageExcerpt locale={locale} key={selected.id} text={selected.text} />
            <details className="wb-case-more"><summary>{t("查看本轮核对详情")}</summary>
            {reason && <p className="wb-message-reason">{reason}</p>}
            {selected.review?.unverifiedFields?.length>0 && <p className="wb-message-reason">{t("仍需核对")} {new Intl.ListFormat(locale).format(selected.review.unverifiedFields.map(field=>localTerm(field,locale)))}</p>}
            {selected.review?.extractionSource==='rule' && <p className="wb-message-reason">{t("本轮使用规则提取，请按原文核对。")}</p>}
            {selected.review?.checkedAt && <p className="wb-message-reason">{t("人工核对 ·")} {formatTime(selected.review.checkedAt,locale)}</p>}
            {selected.review?.hits.some(hit=>hit.evidence?.length) && <details className="wb-case-more">
              <summary>{t("查看本轮知乎依据")}</summary>
              {selected.review.hits.filter(hit=>hit.evidence?.length).map(hit=><p key={hit.id} className="wb-message-reason">
                {hit.id} · {hit.version}{hit.evidence.map(source=><span key={source.url}><br />
                  <a className="wb-link" href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a> · {source.editedOn}</span>)}
              </p>)}
            </details>}
            {selected.association && <p className="wb-message-reason">{t(selected.association.reason)} · {formatTime(selected.association.at,locale)}</p>}
            {changed.length>0 && <dl className="wb-field-changes">{changed.map(([key,value])=><div key={key}>
              <dt>{localTerm(key,locale)}</dt><dd>{previous.review.fields[key]} <span aria-label={t("变更为")}>→</span> {value}</dd>
            </div>)}</dl>}
            </details>
          </div>
          <div className="wb-flow-actions"><button type="button" className="wb-secondary" onClick={()=>loadMessage(inquiry,selected.id)}>{selected.review ? t("重新体检这条消息") : t("体检这条消息")}</button>
            {!inquiry.sample && selected===inquiry.messages.at(-1) && selected.review?.level==='red' && !selected.review.checkedAt &&
              <button type="button" className="wb-secondary" onClick={()=>change(item=>confirmRiskReview(item,selected.id,selected.review))}>{t("标记已核对")}</button>}
            {!inquiry.sample && inquiry.messages.length>1 && <details className="wb-case-more"><summary>{t("更多操作")}</summary>
              <button type="button" className="wb-secondary" onClick={()=>split(selected.id)}>{t("拆为新询单")}</button></details>}
          </div>
      </>}
      {inquiry.splits?.map(event=><p key={event.caseId} className="wb-muted">{t("消息已拆至")} {event.caseId} · {formatTime(event.at,locale)}</p>)}
      {!inquiry.sample && (adding ? <form className="wb-form wb-add-message" onSubmit={async event=>{
          event.preventDefault();
          const result = await change(item=>appendMessage(item,text));
          if (result) {setMessageId(result.messages.at(-1).id);setText('');setAdding(false);}
        }}><label>{t("买家消息")}<textarea value={text} onChange={event=>setText(event.target.value)} required minLength="20" maxLength="5000" rows="3" autoFocus /></label>
          <div className="wb-flow-row"><button type="submit" className="wb-primary">{t("保存消息")}</button>
            <button type="button" className="wb-secondary" onClick={()=>setAdding(false)}>{t("取消")}</button></div>
        </form> : <button type="button" className="wb-secondary" onClick={()=>setAdding(true)}>{selected ? t("添加买家回复") : t("添加第一条消息")}</button>)}
    </div>
  </section></>;
}

function MessageExcerpt({locale,text}) {
  const t = workbenchCopy(locale);
  const paragraph = useRef(null);
  const [overflow,setOverflow] = useState(false);
  const [expanded,setExpanded] = useState(false);
  useEffect(()=>{
    if (expanded) return;
    const element = paragraph.current;
    const measure = ()=>setOverflow(element.scrollHeight>element.clientHeight+1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return ()=>observer.disconnect();
  },[expanded,text]);
  return <><p ref={paragraph} className="wb-message-text" data-expanded={expanded}>{text}</p>
    {overflow && <button type="button" className="wb-link" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded ? t("收起全文") : t("展开全文")}
    </button>}</>;
}

export function FollowupPage({locale,inquiry,record,onSelect,onNew,change,loadMessage,openDraft,split,onOrder,
  registerId,onRegister,changeOrder,filter,setFilter}) {
  const t = workbenchCopy(locale);
  const quotations = record.quotations ?? [];
  const items = record.cases.filter(item=>filter==='全部' || followupStage(item,quotations)===filter);
  const visible = items.find(item=>item.id===inquiry.id) ?? items.at(-1);
  const orderRef = useRef(null);
  useEffect(()=>{
    if (visible && visible.id!==inquiry.id) onSelect(visible.id);
  },[visible?.id,inquiry.id,onSelect]);
  useEffect(()=>{
    if (registerId && visible?.id===registerId) orderRef.current?.scrollIntoView({behavior:'smooth',block:'start'});
  },[registerId,visible?.id]);
  return <>
    <Heading title={t("询盘跟进")} description={t("选择询单，查看最新来信、报价和成交后的订单进度。")}>
      <div className="wb-flow-row"><button type="button" className="wb-secondary" onClick={onNew}>{t("手动新建")}</button>
        <a className="wb-primary" href="#inquiries">{t("处理新询盘")}</a></div>
    </Heading>
    <div className="wb-followup-filters" role="group" aria-label={t("跟进阶段")}>
      {['全部',...followupStages].map(stage=><button type="button" className="wb-secondary" key={stage}
        aria-pressed={filter===stage} onClick={()=>{setFilter(stage);onRegister(null);}}>{t(stage)}
        <span>{record.cases.filter(item=>stage==='全部' || followupStage(item,quotations)===stage).length}</span></button>)}
    </div>
    {visible ? <div className="wb-record-layout"><CaseList locale={locale} items={items} selected={visible.id} quotations={quotations} onSelect={id=>{onRegister(null);onSelect(id);}} />
      <div className="wb-followup-detail">
        <InquiryDetail locale={locale} key={visible.id} inquiry={visible} stage={followupStage(visible,quotations)}
          change={fn=>change(visible.id,fn)} loadMessage={loadMessage} openDraft={openDraft} onQuote={()=>onSelect(visible.id)}
          split={id=>split(id,visible.id)} onOrder={(item,focusNext)=>{
            if (!item.order) return onOrder(item);
            orderRef.current?.scrollIntoView({behavior:'smooth',block:'start'});
            if (focusNext) orderRef.current?.querySelector('[data-next-order]')?.focus({preventScroll:true});
          }} />
        <section className="wb-panel"><div className="wb-panel-head"><h2>{t("报价记录")}</h2><a className="wb-link" href="#quotes" onClick={()=>onSelect(visible.id)}>{t("进入报价成交 →")}</a></div>
          <div className="wb-form-body">{quotations.filter(row=>row.caseId===visible.id).length ?
            quotations.filter(row=>row.caseId===visible.id).map(row=><p key={row.reference.quote_id}>
              <a className="wb-link" href="#quotes" onClick={()=>onSelect(visible.id)}>{row.reference.quote_id} · {row.reference.currency} {row.reference.total}</a>
              <span className="wb-muted"> · {row.reference.confirmed_by} · {formatTime(row.reference.confirmed_at,locale)}</span>
            </p>) : <p className="wb-muted">{t("尚无已保存的报价。需要时进入报价页试算。")}</p>}</div>
        </section>
        {(visible.order || registerId===visible.id) && <div ref={orderRef} className="wb-order-section">
          <OrderPanel locale={locale} key={visible.id+Boolean(visible.order)} inquiry={visible} change={fn=>changeOrder(visible.id,fn)}
            initialRegistering={!visible.order} onCancelRegistration={()=>onRegister(null)} />
        </div>}
      </div>
    </div> : <section className="wb-panel wb-form-body"><p>{t("该阶段暂无询单。")}</p>
      <button className="wb-secondary" onClick={()=>setFilter('全部')}>{t("查看全部询单")}</button></section>}
  </>;
}

