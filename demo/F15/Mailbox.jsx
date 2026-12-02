import {useCallback, useEffect, useRef, useState} from 'react';
import {interfaceCopy} from '../F11/locale.js';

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

const channels = [['qq','QQ 邮箱','QQ Mail'], ['gmail','Gmail','Gmail'], ['whatsapp','WhatsApp','WhatsApp']];
const emptyAccount = {address:'', code:'', token:'', items:[], selected:null, canDraft:false,
  processed:[], manualDisconnect:false, status:'', autoConnecting:true};
export const draftUrls = {qq:'https://mail.qq.com/', gmail:'https://mail.google.com/mail/#drafts'};

export default function Mailbox({onChoose, onActionStateChange, draftSource, draft, editingDraft, locale}) {
  const [channel,setChannel] = useState('qq');
  const [whatsAppOpened,setWhatsAppOpened] = useState(false);
  const [waConnected,setWaConnected] = useState(false);
  const [accounts,setAccounts] = useState({qq:emptyAccount,gmail:emptyAccount});
  const updateAccount = useCallback((provider, change)=>{
    setAccounts(previous=>({...previous,[provider]:{...previous[provider],
      ...(typeof change === 'function' ? change(previous[provider]) : change)}}));
  },[]);
  const en = locale === 'en';
  return <section className="desk-card desk-mailbox min-w-0 max-w-full overflow-hidden">
    <div className="desk-mail-channels" role="group" aria-label={en ? 'Inbox channels' : '收件通道'}>
      {channels.map(([id,zh,label])=><button key={id} type="button" className="desk-button" aria-pressed={channel===id}
        onClick={()=>{
          setChannel(id);
          if (id==='whatsapp') setWhatsAppOpened(true);
        }}>{en ? label : zh}{(id === 'whatsapp' ? waConnected : Boolean(accounts[id]?.token)) && <span className="desk-mail-online"
          role="img" aria-label={en ? 'Connected' : '已连接'}/>}</button>)}
    </div>
    {channels.slice(0,2).map(([provider,zh,label])=><div key={provider} hidden={channel!==provider}>
      <EmailInbox provider={provider} label={en ? label : zh} account={accounts[provider]} updateAccount={updateAccount}
        {...{onChoose,onActionStateChange,draftSource,draft,editingDraft,locale}}/>
    </div>)}
    {whatsAppOpened && <div hidden={channel!=='whatsapp'}>
      <WhatsAppInbox onChoose={onChoose} locale={locale} onConnectedChange={setWaConnected}/>
    </div>}
  </section>;
}

function EmailInbox({provider, label, account, updateAccount, onChoose, onActionStateChange, draftSource, draft, editingDraft, locale}) {
  const {address,code,token,autoConnecting,items,selected,status,canDraft,processed,manualDisconnect} = account;
  const update = useCallback(change=>updateAccount(provider,change),[provider,updateAccount]);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(false);
  const [refresh,setRefresh] = useState(0);
  const [filter,setFilter] = useState('all');
  const running = useRef(false);
  const en = locale === 'en';
  const button = 'desk-button';
  const gmail = provider==='gmail';
  const clearConnection = useCallback(()=>{
    update({token:'',code:'',selected:null,items:[],processed:[],canDraft:false});
    setFilter('all');
    setLoading(false);
  },[update]);
  useEffect(() => {
    const controller = new AbortController();
    if (manualDisconnect) return;
    async function connectConfiguredMailbox() {
      try {
        const result = await request('connect',{auto:true,provider},'',controller.signal);
        if (!controller.signal.aborted && result.configured) {
          update({address:result.address,canDraft:result.canDraft,token:result.token});
        }
      } catch (error) {
        if (!controller.signal.aborted) update({status:error.message});
      } finally {
        if (!controller.signal.aborted) update({autoConnecting:false});
      }
    }
    // Defer the request so a discarded effect can cancel before opening a session.
    const timer = setTimeout(connectConfiguredMailbox, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [provider,update,manualDisconnect]);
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
        if (!controller.signal.aborted) update({items:result.items});
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.message === 'MAIL_SESSION_EXPIRED') clearConnection();
        update({status:error.message});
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
  }, [token, refresh, clearConnection, update]);
  const run = useCallback(async (action, draftUid)=>{
    if (running.current) return;
    running.current = true;
    setBusy(true);
    update({status:''});
    try { await action(); }
    catch (error) {
      if (error.message === 'MAIL_SESSION_EXPIRED') clearConnection();
      const unconfirmed = draftUid && (error.message === 'MAIL_DRAFT_UNCONFIRMED' ||
        error.message === 'MAIL_SERVICE_UNAVAILABLE' || error instanceof TypeError || error instanceof SyntaxError);
      if (unconfirmed) {
        update(previous=>({items:previous.items.map(item=>item.uid===draftUid ? {...item, unconfirmed:true} : item)}));
        setRefresh(previous=>previous+1);
      }
      update({status:unconfirmed ? 'MAIL_DRAFT_UNCONFIRMED' : error.message});
    }
    finally {
      running.current = false;
      setBusy(false);
    }
  },[clearConnection,update]);
  function choose(item) {
    const source = {...item,provider};
    update({selected:source,status:''});
    onChoose(source);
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
      update(previous=>({processed:[...previous.processed,uid],status:en ? 'Draft saved. Check '+label+' Drafts.' : '草稿已写入，请在 '+label+' 草稿箱核对。'}));
    },uid);
  },[canWrite, selected, run, draft, token, en, label, update]);
  const hasSelection = Boolean(token && selected);
  useEffect(()=>{
    if (draftSource?.provider === provider) {
      onActionStateChange?.({visible:hasSelection, canWrite, busy, saved, unconfirmed,
        source:selected, provider, matchesSelection:draftMatchesSelection, writeDraft});
    }
  },[onActionStateChange, draftSource, provider, selected, hasSelection, canWrite, busy, saved, unconfirmed, draftMatchesSelection, writeDraft]);
  const errors = {
    MAIL_SESSION_EXPIRED:en ? 'Mailbox disconnected. Reconnect or paste an inquiry.' : '邮箱连接已断开，可重新连接或手动粘贴询盘。',
    MAIL_SERVICE_UNAVAILABLE:en ? 'Local mailbox service is unavailable.' : '本机邮箱服务没有正常响应。',
    MAIL_AUTH_FAILED:en ? 'Mailbox authentication failed. Check the address, credentials and IMAP settings.' : '邮箱认证失败，请核对地址、邮箱凭证和 IMAP 设置。',
    MAIL_SERVER_UNAVAILABLE:en ? 'The mailbox is unreachable. Retry or paste the inquiry manually.' : '暂时连不上邮箱，可重试或手动粘贴询盘。',
    MAIL_DRAFT_UNCONFIRMED:en ? 'Draft write is unconfirmed. Check your Drafts folder before retrying.' : '草稿写入结果待确认，请先查看邮箱草稿箱。',
    MAIL_OPERATION_FAILED:en ? 'Mailbox operation failed. Try again.' : '邮箱操作失败，请重试。'
  };
  const statusCode = status === 'Failed to fetch' ? 'MAIL_SERVICE_UNAVAILABLE' : status;
  const statusText = errors[statusCode] ?? status;
  return <>
    {autoConnecting ? <p role="status" className="desk-mail-status">{en ? 'Connecting configured mailbox…' : '正在自动连接邮箱…'}</p>
      : !token ? <form className="desk-mail-form" onSubmit={event=>{
      event.preventDefault();
      run(async()=>{
        const result=await request('connect',{address,code,provider});
        update({canDraft:result.canDraft,token:result.token,code:'',status:''});
      });
    }}>
      <label>{en ? 'Email' : '邮箱地址'}<input required type="email" value={address} onChange={event=>update({address:event.target.value})} className="desk-input" /></label>
      <label>{gmail ? (en ? 'Google App password' : 'Google 应用专用密码') : (en ? 'Authorization code' : '授权码')}<input required type="password" autoComplete="off" value={code} onChange={event=>update({code:event.target.value})} className="desk-input" /></label>
      {gmail && <p className="text-xs text-neutral-500">{en
        ? 'Enable Google 2-Step Verification and generate a 16-character App password. This device needs access to imap.gmail.com:993.'
        : '请先开启 Google 两步验证并生成 16 位应用专用密码，确认本机可访问 imap.gmail.com:993。'}</p>}
      <button disabled={busy} className={button}>{en ? 'Connect' : '连接邮箱'}</button>
    </form> : <>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={button} disabled={busy || loading} onClick={()=>{update({status:''});setRefresh(refresh+1);}}>{loading ? (en ? 'Syncing…' : '正在同步…') : (en ? 'Refresh inbox' : '刷新收件箱')}</button>
        <button className={button} disabled={busy} onClick={()=>run(async()=>{await request('disconnect',{},token);clearConnection();update({manualDisconnect:true,status:en ? 'Disconnected.' : '已断开。'});})}>{en ? 'Disconnect' : '断开连接'}</button>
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
        {(saved || unconfirmed) && <a href={draftUrls[provider]} target="_blank" rel="noreferrer" className="text-xs underline">
          {en ? 'Open '+label+' ↗' : '打开 '+label+' ↗'}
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
  </>;
}

function WhatsAppInbox({onChoose, locale, onConnectedChange}) {
  const [inbox,setInbox] = useState(null);
  const [status,setStatus] = useState(false);
  const [busy,setBusy] = useState(false);
  const pending = useRef(null);
  const en = locale === 'en';
  const t = interfaceCopy(locale);
  const bridgeStatus = inbox?.bridgeStatus;
  const waiting = bridgeStatus === 'connecting' || bridgeStatus === 'qr';
  const connected = bridgeStatus === 'connected';
  const account = inbox?.account;
  const interval = waiting ? 2000 : connected ? 4000 : 20000;

  useEffect(()=>{
    onConnectedChange?.(connected);
  },[connected,onConnectedChange]);

  const load = useCallback(async (action)=>{
    if (pending.current) {
      if (action === 'list' || pending.current.action !== 'list') return;
      pending.current.controller.abort();
    }
    const controller = new AbortController();
    pending.current = {controller, action};
    if (action !== 'list') setBusy(true);
    setStatus(false);
    try {
      const result = await request('whatsapp/'+action,{},'',controller.signal);
      if (controller.signal.aborted) return;
      setInbox(result);
      return result;
    } catch {
      if (!controller.signal.aborted) setStatus(true);
    } finally {
      if (pending.current?.controller === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  },[]);

  useEffect(()=>{
    load('list');
    return ()=>{
      pending.current?.controller.abort();
      pending.current = null;
    };
  },[load]);
  useEffect(()=>{
    const timer = setInterval(()=>load('list'),interval);
    return ()=>clearInterval(timer);
  },[load,interval]);

  function choose(item) {
    onChoose({...item,provider:'whatsapp'});
  }

  const bridgeError = inbox?.bridgeError;
  const errorText = bridgeError === 'WA_RECONNECTING' ? t.waReconnecting
    : bridgeError === 'WA_DISCONNECT_UNCONFIRMED' ? t.waDisconnectUnconfirmed : t.waConnectionFailed;
  const tail = account?.phone ? '•••• '+account.phone.slice(-4) : '';
  const label = item=>item.name || item.phone || t.waUnknownSender;

  return <div className="min-w-0 max-w-full overflow-hidden">
    {connected && <div className="mt-2 flex min-w-0 max-w-full items-center justify-end gap-2 overflow-hidden text-xs">
      {account?.name && <span title={account.name} className="truncate text-neutral-600">{account.name}</span>}
      {tail && <span className="shrink-0 text-neutral-600">{tail}</span>}
      <span role="status" className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-emerald-800">• {t.waLinked}</span>
    </div>}
    <div className="mt-2 flex flex-wrap gap-2">
      {!waiting && !connected && <button type="button" className="desk-button desk-primary" disabled={busy}
        onClick={()=>load('qr/start')}>{t.waLink}</button>}
      {connected && <button type="button" className="desk-button" disabled={busy}
        onClick={()=>load('list')}>{t.waRefresh}</button>}
      <button type="button" className="desk-button" disabled={busy} onClick={async ()=>{
        const result = await load('simulate');
        const item = result?.items.find(message=>message.uid===result.simulatedUid);
        if (item) choose(item);
      }}>{t.waSimulate}</button>
      {connected && <button type="button" className="desk-button" disabled={busy}
        onClick={()=>load('qr/disconnect')}>{t.waDisconnect}</button>}
    </div>
    {waiting && <div className="desk-thin-scroll mt-3 grid min-w-0 max-w-full justify-items-center gap-2 overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-center">
      {inbox?.qrDataUrl ? <>
        <img className="h-auto min-w-0 max-w-full rounded-lg bg-white p-2" src={inbox.qrDataUrl} width="184" height="184" alt={t.waQrImage}/>
        <p className="text-xs text-neutral-600">{t.waScan}</p>
      </> : <p role="status" className="text-sm text-neutral-600">{t.waConnecting}</p>}
      <div className="flex min-w-0 max-w-full flex-wrap justify-center gap-2">
        <button type="button" className="desk-button" disabled={busy} onClick={()=>load('qr/start')}>{t.waRefreshQr}</button>
        <button type="button" className="desk-button" disabled={busy} onClick={()=>load('qr/disconnect')}>{t.waCancel}</button>
      </div>
    </div>}
    {(status || bridgeError) && <p role="status" className="desk-mail-status">{status ? t.waLoadFailed : errorText}</p>}
    {inbox?.items.length ? <ul className="desk-thin-scroll mt-3 max-h-[340px] min-w-0 max-w-full overflow-x-hidden overflow-y-auto rounded-xl border border-neutral-200">
      {inbox.items.map(item=><li key={item.uid} className="min-w-0 max-w-full overflow-hidden border-b border-neutral-100 last:border-b-0">
        <button type="button" className="desk-mail-row flex w-full min-w-0 max-w-full items-start gap-2 overflow-hidden px-3 py-2 text-left"
          onClick={()=>choose(item)}>
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-md bg-emerald-50 text-xs font-semibold text-emerald-800">{label(item).slice(0,1).toUpperCase()}</span>
          <span className="min-w-0 max-w-full flex-1 overflow-hidden">
            <span className="flex min-w-0 justify-between gap-2">
              <span className="truncate text-sm font-semibold">{label(item)}</span>
              <time className="shrink-0 text-xs text-neutral-500" dateTime={item.date}>{displayDate(item.date,locale)}</time>
            </span>
            {item.name && item.phone && <span className="block truncate text-xs text-neutral-600">{item.phone}</span>}
            <span className="block truncate text-sm text-neutral-800">{item.body}</span>
          </span>
        </button>
      </li>)}
    </ul> : <p className="mt-3 text-sm text-neutral-500">{!inbox
      ? (en ? 'Loading messages…' : '正在读取消息…')
      : (en ? 'No WhatsApp messages yet.' : '暂无 WhatsApp 消息。')}</p>}
    <details className="desk-webhook">
      <summary>{en ? 'Webhook setup' : 'Webhook 配置'}</summary>
      <p><code>{inbox?.webhookPath ?? '/mail-api/whatsapp/webhook'}</code></p>
      <p>{en ? 'Set these values in the backend .env file.' : '请在后端 .env 中配置以下变量。'}</p>
      <p><code>WHATSAPP_VERIFY_TOKEN</code>{inbox?.verifyConfigured && ' ✓'}</p>
      <p><code>WHATSAPP_APP_SECRET</code>{inbox?.secretConfigured && ' ✓'}</p>
    </details>
  </div>;
}
