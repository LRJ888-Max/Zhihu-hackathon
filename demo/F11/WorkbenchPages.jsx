import {useEffect, useRef, useState} from 'react';
import {advanceOrder, appendMessage, beginOrder, confirmRiskReview, editOrderDetails, inquiryPrefill, levelLabels,
  marketOptions, orderLabel, orderStages} from './workbench-state.js';

export const formatTime = value=>new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));

export function Heading({title, description, children}) {
  return <header className="wb-page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>;
}

export function ReviewLabel({review}) {
  return <span className={'wb-badge wb-'+(review?.level ?? 'neutral')}>{review ? levelLabels[review.level] : '待体检'}</span>;
}

function CaseList({items,selected,onSelect,orders = false}) {
  return <nav className="wb-case-list" aria-label={orders ? '订单列表' : '已存询单列表'}>{[...items].reverse().map(item=>
    <button type="button" key={item.id} aria-current={item.id===selected ? 'true' : undefined} onClick={()=>onSelect(item.id)}>
      <strong>{item.title}</strong><span className="wb-case-list-meta"><span>{item.market}{item.sample && ' · 示例'}</span>
        {orders ? <span className="wb-badge wb-neutral">{orderLabel(item.order.events.at(-1).state)}</span>
          : <ReviewLabel review={item.messages.at(-1)?.review} />}</span>
    </button>)}</nav>;
}

function OrderPanel({inquiry,change,initialRegistering,onCancelRegistration}) {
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
      <p>{inquiry.market} · {inquiry.sample ? '示例询单' : inquiry.id}</p></div>
      <span className="wb-badge wb-neutral">{state ? orderLabel(state) : '待登记'}</span></div>
    {registering && <form className="wb-form wb-form-body" onSubmit={async event=>{
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const details = {reference:data.get('reference'),shipBy:data.get('shipBy')};
      const result = await save(item=>order ? editOrderDetails(item,order,details) : beginOrder(item,details));
      if (result) setRegistering(false);
    }}><div className="wb-two-fields"><label>订单编号（可选）<input name="reference" maxLength="60" autoFocus defaultValue={order?.reference} placeholder="例如：买家的 PO 编号" /></label>
      <label>预计发货日（可选）<input name="shipBy" type="date" defaultValue={order?.shipBy} /></label></div>
      <div className="wb-flow-row"><button className="wb-primary" type="submit" disabled={saving}>{order ? '保存订单信息' : '确认登记'}</button>
        <button className="wb-secondary" type="button" disabled={saving} onClick={()=>order ? setRegistering(false) : onCancelRegistration()}>取消</button></div>
    </form>}
    {order && !registering && <div className="wb-form-body">{(order.reference || order.shipBy) && <dl className="wb-order-meta">
      {order.reference && <div><dt>订单编号</dt><dd>{order.reference}</dd></div>}
      {order.shipBy && <div><dt>预计发货</dt><dd>{order.shipBy}</dd></div>}
    </dl>}
      {state!=='已取消' && <ol className="wb-order-progress" aria-label="订单进度">{orderStages.map(({state:stepState,label},position)=><li key={stepState}
        aria-current={position===index ? 'step' : undefined} data-done={position<index}><span aria-hidden="true" />{label}</li>)}</ol>}
      {next && <div className="wb-order-next"><button type="button" className="wb-primary" disabled={saving}
        onClick={()=>save(item=>advanceOrder(item,state,next.state))}>{step.action}</button>
        <button type="button" className="wb-secondary" disabled={saving} onClick={()=>setRegistering(true)}>修改订单信息</button></div>}
      <details className="wb-order-history"><summary>查看跟进记录（{order.events.length}）</summary>
        <ol className="wb-order-events">{order.events.map((event,position)=><li key={position}>
          <strong>{orderLabel(event.state)}</strong><time dateTime={event.at}>{formatTime(event.at)}</time></li>)}</ol>
        {next && (cancel ? <div className="wb-flow-row"><button type="button" className="wb-secondary" disabled={saving}
          onClick={async()=>{if (await save(item=>advanceOrder(item,state,'已取消'))) setCancel(false);}}>确认取消订单</button>
          <button type="button" className="wb-secondary" disabled={saving} onClick={()=>setCancel(false)}>返回</button></div> :
          <button type="button" className="wb-order-cancel" disabled={saving} onClick={()=>setCancel(true)}>取消订单</button>)}
      </details>
    </div>}
  </section>;
}

export function NewInquiryDialog({intake,create,onClose,suggestion,cases,append}) {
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
  useEffect(()=>{dialog.current.showModal();},[]);
  function close() {dialog.current.close();onClose();}
  return <dialog ref={dialog} className="wb-dialog" aria-labelledby="wb-create-heading" onCancel={event=>{
    event.preventDefault();
    if (!creating) close();
  }}>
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
      <div className="wb-case-title"><div><h2 id="wb-create-heading">{showLink ? '追加到已有询单' : intake ? '存为询单' : '手动新建询单'}</h2>
        {showLink ? <p>{suggestion?.reason ?? '选择这条来信所属的询单。'}</p>
          : intake && <p>{suggestion?.kind==='new' ? suggestion.reason+'。' : '当前消息及已有体检会一起保存。'}</p>}</div></div>
      <div className="wb-form-body">
        {showLink ? <label>归入询单<select key={`${mode}-${suggestion?.kind}`} name="existingCase" required
          defaultValue={suggestion?.kind==='same' && mode==='suggested' ? choices[0].id : ''}>
          <option value="" disabled>请选择</option>{choices.map(item=><option key={item.id} value={item.id}>
            {item.title} · {item.market} · {item.id}</option>)}
        </select></label> : <><label>询单名称<input name="title" maxLength="80" required placeholder="例如：太阳能灯补货"
          value={overrides?.title ?? suggested.title} onChange={event=>editField('title',event.target.value)} autoFocus /></label>
        <label>目的市场<input name="market" list="wb-inquiry-markets" maxLength="80" placeholder="其他或待确认"
          value={overrides?.market ?? suggested.market} onChange={event=>editField('market',event.target.value)} /></label>
        <datalist id="wb-inquiry-markets">{marketOptions.map(item=><option key={item} value={item} />)}</datalist></>}
        {intake?.status==='modelChecking' && <p className="wb-muted" role="status">正在完成询盘体检…</p>}
        {intake?.status==='modelFailed' && <p className="wb-muted" role="status">体检未完成，可以手动填写。</p>}
        {problem && <p className="wb-feedback wb-error" role="alert">{problem}</p>}
        <div className="wb-dialog-actions"><button className="wb-secondary" type="button" disabled={creating} onClick={close}>取消</button>
          {eligible.length>0 && <button className="wb-secondary" type="button" disabled={creating} onClick={()=>{
            setMode(showLink ? 'new' : 'append');setProblem('');
          }}>{showLink ? '另建询单' : '追加到已有询单'}</button>}
          <button className="wb-primary" type="submit" disabled={creating || intake?.status==='modelChecking'}>
            {creating ? '正在保存…' : showLink ? '追加并体检' : '保存询单'}</button></div>
      </div>
    </form>
  </dialog>;
}

function InquiryDetail({inquiry,change,loadMessage,split,onOrder}) {
  const [messageId,setMessageId] = useState();
  const [text,setText] = useState('');
  const [adding,setAdding] = useState(false);
  const selected = inquiry.messages.find(item=>item.id===messageId) ?? inquiry.messages.at(-1);
  const previous = selected && inquiry.messages[inquiry.messages.indexOf(selected)-1];
  const changed = selected?.review && previous?.review
    ? Object.entries(selected.review.fields).filter(([key,value])=>previous.review.fields[key] && previous.review.fields[key]!==value) : [];
  return <section className="wb-panel wb-case" aria-labelledby="case-heading">
    <div className="wb-case-title"><div><h2 id="case-heading">{inquiry.title}</h2>
      <p>{inquiry.market} · {inquiry.messages.length} 条消息 · {inquiry.sample ? '示例询单' : inquiry.id}</p></div>
      <button type="button" className="wb-secondary" onClick={()=>onOrder(inquiry)}>{inquiry.order ? '查看订单' : '登记订单'}</button></div>
    <div className="wb-form-body">
      {selected && <>
          <div className="wb-versions" aria-label="消息版本">{inquiry.messages.map((item,index)=><button type="button" key={item.id}
            aria-pressed={item.id===selected.id} onClick={()=>setMessageId(item.id)}>{item.title} {index+1}<time>{formatTime(item.at)}</time></button>)}</div>
          <div className="wb-term"><div className="wb-message-status"><ReviewLabel review={selected.review} />
            {selected.review?.fields.付款方式 && <strong>{selected.review.fields.付款方式}</strong>}</div>
            {selected.review?.hits[0]?.reason && <p className="wb-message-reason">{selected.review.hits[0].reason}</p>}
            {selected.review?.unverifiedFields?.length>0 && <p className="wb-message-reason">仍需核对{selected.review.unverifiedFields.join('、')}</p>}
            {selected.review?.extractionSource==='rule' && <p className="wb-message-reason">本轮使用规则提取，请按原文核对。</p>}
            {selected.review?.checkedAt && <p className="wb-message-reason">人工核对 · {formatTime(selected.review.checkedAt)}</p>}
            <span className="wb-message-text">{selected.text}</span>
            {selected.review?.hits.some(hit=>hit.evidence?.length) && <details className="wb-case-more">
              <summary>查看本轮知乎依据</summary>
              {selected.review.hits.filter(hit=>hit.evidence?.length).map(hit=><p key={hit.id} className="wb-message-reason">
                {hit.id} · {hit.version}{hit.evidence.map(source=><span key={source.url}><br />
                  <a className="wb-link" href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a> · {source.editedOn}</span>)}
              </p>)}
            </details>}
            {selected.association && <p className="wb-message-reason">{selected.association.reason} · {formatTime(selected.association.at)}</p>}
            {changed.length>0 && <dl className="wb-field-changes">{changed.map(([key,value])=><div key={key}>
              <dt>{key}</dt><dd>{previous.review.fields[key]} <span aria-label="变更为">→</span> {value}</dd>
            </div>)}</dl>}
          </div>
          <div className="wb-flow-actions"><button type="button" className="wb-primary" onClick={()=>loadMessage(inquiry,selected.id)}>{selected.review ? '重新体检这条消息' : '体检这条消息'}</button>
            {!inquiry.sample && selected===inquiry.messages.at(-1) && selected.review?.level==='red' && !selected.review.checkedAt &&
              <button type="button" className="wb-secondary" onClick={()=>change(item=>confirmRiskReview(item,selected.id,selected.review))}>标记已核对</button>}
            {!inquiry.sample && inquiry.messages.length>1 && <details className="wb-case-more"><summary>更多操作</summary>
              <button type="button" className="wb-secondary" onClick={()=>split(selected.id)}>拆为新询单</button></details>}
          </div>
      </>}
      {inquiry.splits?.map(event=><p key={event.caseId} className="wb-muted">消息已拆至 {event.caseId} · {formatTime(event.at)}</p>)}
      {!inquiry.sample && (adding ? <form className="wb-form wb-add-message" onSubmit={async event=>{
          event.preventDefault();
          const result = await change(item=>appendMessage(item,text));
          if (result) {setMessageId(result.messages.at(-1).id);setText('');setAdding(false);}
        }}><label>买家消息<textarea value={text} onChange={event=>setText(event.target.value)} required minLength="20" maxLength="5000" rows="3" autoFocus /></label>
          <div className="wb-flow-row"><button type="submit" className="wb-primary">保存消息</button>
            <button type="button" className="wb-secondary" onClick={()=>setAdding(false)}>取消</button></div>
        </form> : <button type="button" className="wb-secondary" onClick={()=>setAdding(true)}>{selected ? '添加买家回复' : '添加第一条消息'}</button>)}
    </div>
  </section>;
}

export function InquiryPage({inquiry,record,onSelect,onNew,change,loadMessage,split,onOrder}) {
  return <>
    <Heading title="已存询单" description="查看买家来信、补充消息和每轮体检。">
      <div className="wb-flow-row"><button type="button" className="wb-secondary" onClick={onNew}>手动新建</button>
        <a className="wb-secondary" href="#quotes">试算关联报价</a>
        <a className="wb-primary" href="#inquiries">处理新询盘</a></div>
    </Heading>
    <div className="wb-record-layout"><CaseList items={record.cases} selected={inquiry.id} onSelect={onSelect} />
      <InquiryDetail key={inquiry.id} {...{inquiry,change,loadMessage,split,onOrder}} />
    </div>
  </>;
}

export function OrdersPage({record,inquiry,registerId,onRegister,onSelect,change}) {
  const [choosing,setChoosing] = useState(false);
  const orders = record.cases.filter(item=>item.order);
  const available = record.cases.filter(item=>!item.order);
  const current = record.cases.find(item=>item.id===registerId) ?? (inquiry.order ? inquiry : orders.at(-1));
  function selectOrder(id) {onRegister(null);onSelect(id);}
  return <>
    <Heading title="订单跟进" description="买家确认采购后登记，按实际进度更新备货和发货。">
      {available.length>0 && !registerId && <button type="button" className="wb-primary" aria-expanded={choosing}
        onClick={()=>setChoosing(!choosing)}>{choosing ? '收起' : '登记订单'}</button>}
    </Heading>
    {choosing && !registerId && <div className="wb-panel wb-form wb-form-body wb-order-picker">
      <label>选择已确认采购的询单<select value="" onChange={event=>{onRegister(event.target.value);setChoosing(false);}}>
        <option value="" disabled>请选择询单</option>{available.map(item=><option key={item.id} value={item.id}>
          {item.title}{item.sample ? '（示例）' : ''}</option>)}
      </select></label>
    </div>}
    {current ? <div className={orders.length ? 'wb-record-layout' : ''}>
      {orders.length>0 && <CaseList items={orders} selected={current.id} onSelect={selectOrder} orders />}
      <OrderPanel key={current.id} inquiry={current} change={fn=>change(current.id,fn)} initialRegistering={!current.order}
        onCancelRegistration={()=>onRegister(null)} />
    </div> : <section className="wb-panel wb-empty-orders"><h2>还没有登记订单</h2>
      <p>选一张买家已确认采购的询单，就可以开始跟进。</p><a className="wb-secondary" href="#saved">查看已存询单</a>
    </section>}
  </>;
}

export function Insights({record,onSelect}) {
  const list = record.cases.filter(item=>!item.sample);
  const [draftCase,setDraftCase] = useState('');
  const [draft,setDraft] = useState('');
  const [copyState,setCopyState] = useState('');
  const reviewed = list.filter(item=>item.messages.at(-1)?.review);
  const stages = [['业务询单',list.length],['已体检',reviewed.length],['已登记订单',list.filter(item=>item.order).length],
    ['订单已完成',list.filter(item=>item.order?.events.at(-1).state==='已完成').length]];
  const levels = [['red','优先核实'],['yellow','补充核实'],['green','未发现风险信号']];
  return <section className="wb-overview-review" id="overview-review" aria-labelledby="overview-review-heading">
    <div className="wb-section-title"><h2 id="overview-review-heading">复盘记录</h2></div>
    <div className="wb-columns wb-form-columns">
      <section className="wb-panel"><div className="wb-panel-head"><h3>业务进度</h3></div>
        <div className="wb-form-body wb-funnel">{stages.map(([label,count])=><div key={label}><span>{label}</span>
          <meter min="0" max={Math.max(1,list.length)} value={count} aria-label={label}>{count}</meter><strong>{count}</strong></div>)}</div>
      </section>
      <section className="wb-panel"><div className="wb-panel-head"><h3>最新一轮体检</h3></div><dl className="wb-form-body wb-risk-counts">
        {levels.map(([level,label])=><div key={level}><dt><span className={'wb-badge wb-'+level}>{label}</span></dt>
          <dd>{reviewed.filter(item=>item.messages.at(-1).review.level===level).length}</dd></div>)}
        <div><dt>待体检</dt><dd>{list.length-reviewed.length}</dd></div>
      </dl></section>
    </div>
    <details className="wb-panel wb-flow-panel wb-review-fold"><summary>询单回顾</summary>
      {list.length ? list.map(item=><a key={item.id} className="wb-recent-row" href="#saved" onClick={()=>onSelect(item.id)}>
        <span className="wb-task-text"><strong>{item.title}</strong><small>{item.id} · {item.market}</small></span>
        <div className="wb-flow-row"><ReviewLabel review={item.messages.at(-1)?.review} />
          {item.order && <span className="wb-badge wb-neutral">{orderLabel(item.order.events.at(-1).state)}</span>}</div>
      </a>) : <p className="wb-form-body wb-muted">保存第一张业务询单后，这里会显示处理进度。</p>}
    </details>
    {reviewed.length>0 && <section className="wb-panel wb-form wb-flow-panel">
      <div className="wb-panel-head"><h3>知乎复盘草稿</h3></div><div className="wb-form-body">
        <label>已体检询单<select value={draftCase} onChange={event=>{
          setDraftCase(event.target.value);
          setDraft('');
          setCopyState('');
        }}><option value="">请选择</option>{reviewed
          .map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        <button className="wb-secondary" type="button" disabled={!draftCase} onClick={()=>{
          const item = list.find(entry=>entry.id===draftCase);
          const hasUpdates = item.messages.length>1;
          setDraft((hasUpdates ? '买家更新了交易条件，外贸询单该怎么核对？' : '处理外贸询盘时，应该先核对哪些交易条件？')+
            '\n\n想请教有经验的同行：应怎样书面确认付款安排和交付责任？遇到条件变更时，怎样保留双方确认的记录？');
          setCopyState('');
        }}>生成提问草稿</button>
        {draft && <><label>提问内容<textarea rows="5" value={draft} onChange={event=>{setDraft(event.target.value);setCopyState('');}} /></label>
          <button className="wb-secondary" type="button" onClick={async()=>{
            try {await navigator.clipboard.writeText(draft);setCopyState('草稿已复制。');}
            catch {setCopyState('浏览器无法访问剪贴板，可选中文字手动复制。');}
          }}>复制草稿</button>{copyState && <p className="wb-muted" role="status">{copyState}</p>}</>}
      </div>
    </section>}
  </section>;
}
