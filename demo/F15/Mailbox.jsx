import {useCallback, useEffect, useRef, useState} from 'react';

const inboxFilters = [['all','全部','All'], ['pending','待处理','Pending'], ['processed','已处理','Processed']];

function displaySender(value) {
  const match = value.match(/^(.*?)\s*<([^>]+)>$/);
  return match ? {name:match[1].trim().replace(/^"|"$/g, '') || match[2], address:match[2]} : {name:value || '—', address:''};
}

function displayDate(value, locale) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'zh-CN', {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'}).format(date);
}


async function request(path, data, key='', signal) {
  const response = await fetch('/mail-api/'+path, {
    method:'POST', headers:{'Content-Type':'application/json', ...(key ? {'X-Session':key} : {})},
    body:JSON.stringify(data), signal
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('MAIL_SERVICE_UNAVAILABLE');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export default function Mailbox({onChoose, onActionStateChange, draftSource, draft, editingDraft, locale}) {
  const [address,setAddress] = useState('');
  const [code,setCode] = useState('');
  const [token,setToken] = useState('');
  const [autoConnecting,setAutoConnecting] = useState(true);
  const [items,setItems] = useState([]);
  const [selected,setSelected] = useState(null);
  const [status,setStatus] = useState('');
  const [busy,setBusy] = useState(false);
  const [canDraft,setCanDraft] = useState(false);
  const [loading,setLoading] = useState(false);
  const [refresh,setRefresh] = useState(0);
  const [processed,setProcessed] = useState([]);
  const [filter,setFilter] = useState('all');
  const running = useRef(false);
  const en = locale === 'en';
  const button = 'desk-button';
  const clearConnection = useCallback(()=>{
    setToken('');
    setCode('');
    setSelected(null);
    setItems([]);
    setProcessed([]);
    setFilter('all');
    setCanDraft(false);
    setLoading(false);
  },[]);
  useEffect(() => {
    const controller = new AbortController();
    async function connectConfiguredMailbox() {
      try {
        const result = await request('connect',{auto:true},'',controller.signal);
        if (controller.signal.aborted || result.configured === false) return;
        if (result.token) {
          if (result.address) setAddress(result.address);
          setCanDraft(Boolean(result.canDraft));
          setToken(result.token);
        }
      } catch (error) {
        if (!controller.signal.aborted) setStatus(error.message);
      } finally {
        if (!controller.signal.aborted) setAutoConnecting(false);
      }
    }
    // Defer the request so a discarded effect can cancel before opening a session.
    const timer = setTimeout(connectConfiguredMailbox, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let syncing = false;
    async function sync() {
      if (syncing) return;
      syncing = true;
      setLoading(true);
      try {
        const result = await request('list',{},token,controller.signal);
        if (!controller.signal.aborted) setItems(result.items);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.message === 'MAIL_SESSION_EXPIRED') clearConnection();
        setStatus(error.message);
      } finally {
        syncing = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    sync();
    const timer = setInterval(sync, 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [token, refresh, clearConnection]);
  const run = useCallback(async (action, draftUid)=>{
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setStatus('');
    try { await action(); }
    catch (error) {
      if (error.message === 'MAIL_SESSION_EXPIRED') clearConnection();
      const unconfirmed = draftUid && (error.message === 'MAIL_DRAFT_UNCONFIRMED' ||
        error.message === 'MAIL_SERVICE_UNAVAILABLE' || error instanceof TypeError || error instanceof SyntaxError);
      if (unconfirmed) {
        setItems(previous=>previous.map(item=>item.uid===draftUid ? {...item, unconfirmed:true} : item));
        setRefresh(previous=>previous+1);
      }
      setStatus(unconfirmed ? 'MAIL_DRAFT_UNCONFIRMED' : error.message);
    }
    finally {
      running.current = false;
      setBusy(false);
    }
  },[clearConnection]);
  function choose(item) {
    setSelected(item);
    setStatus('');
    onChoose(item);
  }
  const isProcessed = item=>item.processed===true || processed.includes(item.uid);
  const visible = filter==='all' ? items : items.filter(item=>isProcessed(item)===(filter==='processed'));
  const liveSelection = items.find(item=>item.uid===selected?.uid);
  const saved = Boolean(liveSelection && isProcessed(liveSelection));
  const unconfirmed = Boolean(liveSelection?.unconfirmed);
  const draftMatchesSelection = draftSource===selected;
  const canWrite = Boolean(token && !busy && canDraft && liveSelection && draft && !saved && !unconfirmed && draftMatchesSelection);
  const writeDraft = useCallback(()=>{
    if (!canWrite) return;
    const {uid} = selected;
    run(async()=>{
      const receipt = await request('draft',{uid,body:draft},token);
      if (receipt?.ok !== true) throw new Error('MAIL_DRAFT_UNCONFIRMED');
      setProcessed(previous=>[...previous,uid]);
      setStatus(en ? 'Draft saved. Check your QQ Mail Drafts folder.' : '草稿已写入，请在 QQ 邮箱草稿箱核对。');
    },uid);
  },[canWrite, selected, run, draft, token, en]);
  const hasSelection = Boolean(token && selected);
  useEffect(()=>{
    onActionStateChange?.({visible:hasSelection, canWrite, busy, saved, unconfirmed,
      matchesSelection:draftMatchesSelection, writeDraft});
  },[onActionStateChange, hasSelection, canWrite, busy, saved, unconfirmed, draftMatchesSelection, writeDraft]);
  const errors = {
    MAIL_SESSION_EXPIRED:en ? 'Mailbox disconnected. Reconnect or paste an inquiry.' : '邮箱连接已断开，可重新连接或手动粘贴询盘。',
    MAIL_SERVICE_UNAVAILABLE:en ? 'Local mailbox service is unavailable.' : '本机邮箱服务没有正常响应。',
    MAIL_AUTH_FAILED:en ? 'QQ rejected the credentials. Check the address, authorization code and IMAP settings.' : 'QQ 邮箱认证失败，请核对地址、授权码和 IMAP 设置。',
    MAIL_SERVER_UNAVAILABLE:en ? 'QQ Mail is unreachable. Retry or paste the inquiry manually.' : '暂时连不上 QQ 邮箱，可重试或手动粘贴询盘。',
    MAIL_DRAFT_UNCONFIRMED:en ? 'Draft write is unconfirmed. Check QQ Mail Drafts before retrying.' : '草稿写入结果待确认，请先查看 QQ 邮箱草稿箱。',
    MAIL_OPERATION_FAILED:en ? 'Mailbox operation failed. Try again.' : '邮箱操作失败，请重试。'
  };
  const statusCode = status === 'Failed to fetch' ? 'MAIL_SERVICE_UNAVAILABLE' : status;
  const statusText = errors[statusCode] ?? status;
  return <section className="desk-card desk-mailbox">
    <div className="flex items-center justify-between gap-3"><div><h2 className="text-base font-bold">{en ? 'QQ Mail' : 'QQ 邮箱'}</h2><p className="mt-1 text-xs text-neutral-500">{en ? 'Select a message and prepare a reply' : '选择询盘，体检后写入草稿箱'}</p></div>{token && <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-xs text-emerald-800"><span className="size-1.5 rounded-full bg-emerald-600" />{en ? 'Connected' : '已连接'}</span>}</div>
    {autoConnecting ? <p role="status" className="desk-mail-status">{en ? 'Connecting configured mailbox…' : '正在自动连接邮箱…'}</p>
      : !token ? <form className="desk-mail-form" onSubmit={event=>{
      event.preventDefault();
      run(async()=>{
        const result=await request('connect',{address,code});
        setCanDraft(result.canDraft);
        setToken(result.token);
        setCode('');
        setStatus('');
      });
    }}>
      <label>{en ? 'Email' : '邮箱地址'}<input required type="email" value={address} onChange={event=>setAddress(event.target.value)} className="desk-input" /></label>
      <label>{en ? 'Authorization code' : '授权码'}<input required type="password" autoComplete="off" value={code} onChange={event=>setCode(event.target.value)} className="desk-input" /></label>
      <button disabled={busy} className={button}>{en ? 'Connect' : '连接邮箱'}</button>
    </form> : <>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={button} disabled={busy || loading} onClick={()=>{setStatus('');setRefresh(refresh+1);}}>{loading ? (en ? 'Syncing…' : '正在同步…') : (en ? 'Refresh inbox' : '刷新收件箱')}</button>
        <button className={button} disabled={busy} onClick={()=>run(async()=>{await request('disconnect',{},token);clearConnection();setStatus(en ? 'Disconnected.' : '已断开。');})}>{en ? 'Disconnect' : '断开连接'}</button>
      </div>
      <div className="mt-3 overflow-hidden rounded-xl border border-[#e5e7eb]">
        <div className="flex items-center justify-between gap-2 bg-[#fafafa] px-3 py-2">
          <div><h3 className="text-sm font-semibold text-neutral-900">{en ? 'Inbox' : '收件箱'}</h3>
            <p className="mt-0.5 text-xs text-neutral-500">{en ? 'Select a message to review' : '选择一封邮件开始体检'}</p></div>
          <span className="shrink-0 whitespace-nowrap rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-500">{visible.length} {en ? 'messages' : '封'}</span>
        </div>
        {items.length > 0 && <div className="desk-filters px-3" role="group" aria-label={en ? 'Inbox filter' : '收件箱筛选'}>
          {inboxFilters.map(([id,zh,label])=><button type="button" key={id} aria-pressed={id===filter} className={button}
            onClick={()=>setFilter(id)}>{en ? label : zh}</button>)}
        </div>}
        {visible.length === 0 ? <p className="border-t border-neutral-100 px-4 py-6 text-sm text-neutral-500">
          {items.length ? (en ? 'No messages match this filter.' : '没有符合筛选条件的邮件。') : (en ? 'Recent messages will appear here.' : '最近邮件将显示在这里。')}
        </p> :
          <ul className="desk-thin-scroll max-h-[340px] min-w-0 max-w-full overflow-x-hidden overflow-y-auto border-t border-neutral-100">
            {visible.map(item => {
              const sender = displaySender(item.from);
              const active = selected?.uid === item.uid;
              return <li key={item.uid} className="min-w-0 max-w-full overflow-hidden border-b border-neutral-100 last:border-b-0">
                <button type="button" aria-pressed={active} onClick={()=>choose(item)} disabled={busy}
                  className="desk-mail-row group flex min-h-[64px] w-full min-w-0 max-w-full overflow-hidden items-start gap-2 px-3 py-2 text-left">
                  <span aria-hidden="true" className={'mt-0.5 grid size-8 shrink-0 place-items-center rounded-md text-xs font-semibold '+(active?'bg-[#d9e8da] text-[#305641]':'bg-neutral-100 text-neutral-600')}>{sender.name.trim().slice(0,1).toUpperCase() || '·'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-baseline justify-between gap-3">
                      <span className="truncate text-sm font-semibold leading-4 text-neutral-900">{sender.name}</span>
                      <time className="shrink-0 text-xs leading-4 text-neutral-500" dateTime={Number.isNaN(new Date(item.date).getTime()) ? undefined : new Date(item.date).toISOString()}>{displayDate(item.date,locale)}</time>
                    </span>
                    <span className="block truncate text-sm leading-4 text-neutral-800">{item.subject || (en ? '(No subject)' : '（无主题）')}</span>
                    <span className="block text-xs leading-3.5 text-neutral-500">{item.unconfirmed ? (en ? 'Check Drafts' : '草稿待核对') : isProcessed(item) ? (en ? 'Draft saved' : '已处理') : (en ? 'Pending' : '待处理')}{item.threadSize > 1 && (' · '+item.threadSize+(en ? ' messages in thread' : ' 封会话邮件'))}</span>
                    {sender.address && <span className="block truncate text-xs leading-3.5 text-neutral-500">{sender.address}</span>}
                  </span>
                  <span aria-hidden="true" className="mt-1 shrink-0 text-sm text-neutral-400">{active ? '✓' : '›'}</span>
                </button>
              </li>;
            })}
          </ul>}
      </div>
      {selected && <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-[#f0f4ed] px-2 py-1">
        <p className="min-w-0 flex-1 truncate text-xs text-neutral-700" title={selected.subject}><span className="text-neutral-500">{en ? 'Selected' : '已选择'} · </span><span className="font-medium">{selected.subject || (en ? '(No subject)' : '（无主题）')}</span></p>
        <button className={button+' text-xs'} disabled={!canWrite} onClick={writeDraft}>{en ? 'Save reply to Drafts' : '写入邮箱草稿箱'}</button>
        {(saved || unconfirmed) && <a href="https://mail.qq.com/" target="_blank" rel="noreferrer" className="text-xs underline">
          {en ? 'Open QQ Mail ↗' : '打开 QQ 邮箱 ↗'}
        </a>}
        {!canDraft && <p className="w-full text-xs text-neutral-500">{en ? 'Drafts folder is unavailable. Copy the generated reply.' : '未识别到可用的草稿箱，请复制生成的回复。'}</p>}
        {!draft && <p className="w-full text-xs text-neutral-500">{editingDraft
          ? (en ? 'Apply your draft changes before saving.' : '请先应用草稿修改，再写入邮箱。')
          : (en ? 'Review this inquiry before saving a draft.' : '请先体检所选邮件，生成草稿后再写入。')}</p>}
        {draft && !draftMatchesSelection && <p className="w-full text-xs text-neutral-600">{en ? 'Select this email again to review it before saving.' : '请重新选择这封邮件并完成体检后写入。'}</p>}
        {!liveSelection && <p className="w-full text-xs text-neutral-600">{en ? 'This email is no longer in the current list.' : '这封邮件已不在当前收件列表中。'}</p>}
      </div>}

    </>}
    <p role="status" className="desk-mail-status">{statusText}</p>
  </section>;
}
