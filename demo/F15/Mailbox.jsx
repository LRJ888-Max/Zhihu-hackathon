import {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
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


const mailStorageKey = 'kanshan.mail.sessions.v1';
const waStorageKey = 'kanshan.wa.token.v1';
const gmailSession = 'gmail-oauth';
export const GmailOAuthContext = createContext(null);

function rememberWhatsAppToken(token) {
  try {
    if (token) localStorage.setItem(waStorageKey,token);
    else localStorage.removeItem(waStorageKey);
  } catch { /* The current tab can still use the session. */ }
}

function rememberedMail() {
  try { return JSON.parse(localStorage.getItem(mailStorageKey)) ?? {}; }
  catch { return {}; }
}

function rememberMail(provider, session, previousToken) {
  try {
    const records = rememberedMail();
    if (session) records[provider] = session;
    else if (records[provider]?.token === previousToken) delete records[provider];
    localStorage.setItem(mailStorageKey,JSON.stringify(records));
  } catch { /* The current tab can still use the session. */ }
}

function skipAutoMail(provider, signOut=false) {
  try {
    const cookie = 'kanshan_mail_signed_out_'+provider+'=1';
    if (signOut) {
      document.cookie = cookie+'; Path=/; Max-Age=31536000; SameSite=Strict'+
        (location.protocol === 'https:' ? '; Secure' : '');
    }
    return document.cookie.split('; ').includes(cookie);
  } catch { return false; }
}

async function request(path, data, key='', signal, waToken='') {
  const mailHeader = key===gmailSession ? {'X-Gmail-OAuth':'1'} : key ? {'X-Session':key} : {};
  const response = await fetch('/mail-api/'+path, {
    method:'POST', headers:{'Content-Type':'application/json', ...mailHeader,
      ...(waToken ? {'X-WA-Session':waToken} : {})},
    body:JSON.stringify(data), signal
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('MAIL_SERVICE_UNAVAILABLE');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export const mailChannels = [['qq','QQ 邮箱','QQ Mail'], ['gmail','Gmail','Gmail'], ['custom','其他 / 企业邮箱','Other / IMAP'], ['whatsapp','WhatsApp','WhatsApp']];
export function sameInboxMessage(left, right) {
  return Boolean(left?.uid && left.uid===right?.uid && left.provider===right.provider &&
    left.mailbox?.toLowerCase()===right.mailbox?.toLowerCase() && left.date===right.date &&
    left.from===right.from && left.body===right.body);
}
const customImap = new Map([
  ['163.com','imap.163.com'], ['126.com','imap.126.com'], ['yeah.net','imap.yeah.net'],
  ['foxmail.com','imap.qq.com'], ['sina.com','imap.sina.com'], ['sina.cn','imap.sina.com'],
  ['sohu.com','imap.sohu.com'], ['aliyun.com','imap.aliyun.com'], ['yahoo.com','imap.mail.yahoo.com'],
  ['icloud.com','imap.mail.me.com'], ['me.com','imap.mail.me.com'],
  ['zoho.com','imap.zoho.com'], ['zohomail.com','imap.zoho.com']
]);
const customWebmail = new Map([
  ['163.com','https://mail.163.com/'], ['126.com','https://mail.126.com/'],
  ['yeah.net','https://www.yeah.net/'], ['aliyun.com','https://mail.aliyun.com/'],
  ['exmail.qq.com','https://exmail.qq.com/'], ['qiye.aliyun.com','https://qiye.aliyun.com/'],
  ['zoho.com','https://mail.zoho.com/'], ['zohomail.com','https://mail.zoho.com/']
]);
const emptyAccount = {address:'', code:'', imapHost:'', resolvedHost:'', token:'', items:[], canDraft:false,
  processed:[], sent:[], pendingSends:[], status:'', autoConnecting:true};
const draftUrls = {qq:'https://mail.qq.com/', gmail:'https://mail.google.com/mail/#drafts'};

export default function Mailbox({onChoose, onSignOut, onActionStateChange, channel, onChannelChange, draftSource, selection, draft, editingDraft, locale, separate = false}) {
  const [whatsAppOpened,setWhatsAppOpened] = useState(channel==='whatsapp');
  const [waConnected,setWaConnected] = useState(false);
  const [accounts,setAccounts] = useState({qq:emptyAccount,gmail:emptyAccount,custom:emptyAccount});
  const updateAccount = useCallback((provider, change)=>{
    setAccounts(previous=>({...previous,[provider]:{...previous[provider],
      ...(typeof change === 'function' ? change(previous[provider]) : change)}}));
  },[]);
  const en = locale === 'en';
  const [countTarget,setCountTarget] = useState(null);
  const isConnected = id=>id === 'whatsapp' ? waConnected : Boolean(accounts[id].token);

  function selectChannel(id) {
    onChannelChange(id);
    if (id==='whatsapp') setWhatsAppOpened(true);
  }

  return <section className="desk-mailbox">
    <div className="desk-inbox-heading">
      <h2>{en ? 'Inbox' : '收件箱'}</h2>
      <span ref={setCountTarget} />
    </div>
    <label className="desk-channel-select">
      <span className="desk-mail-online" data-online={isConnected(channel)} aria-hidden="true" />
      <select aria-label={en ? 'Inbox channel' : '收件通道'} value={channel}
        onChange={event=>selectChannel(event.target.value)}>
        {mailChannels.map(([id,zh,label])=><option key={id} value={id}>
          {en ? label : zh}{id !== channel && isConnected(id) && (en ? ' · Connected' : ' · 已连接')}
        </option>)}
      </select>
    </label>
    {mailChannels.filter(([id])=>id!=='whatsapp').map(([provider,zh,label])=><div key={provider} hidden={channel!==provider} className="desk-inbox-channel">
      <EmailInbox provider={provider} label={en ? label : zh} account={accounts[provider]} updateAccount={updateAccount}
        countTarget={channel===provider ? countTarget : null}
        {...{onChoose,onSignOut,onActionStateChange,draftSource,selection,draft,editingDraft,locale,separate}}/>
    </div>)}
    {whatsAppOpened && <div hidden={channel!=='whatsapp'} className="desk-inbox-channel">
      <WhatsAppInbox {...{onChoose,onSignOut,selection,locale}} onConnectedChange={setWaConnected}
        countTarget={channel==='whatsapp' ? countTarget : null}/>
    </div>}
  </section>;
}

function InboxFilters({filter, setFilter, en}) {
  return <div className="desk-inbox-filters" role="group" aria-label={en ? 'Inbox filter' : '收件箱筛选'}>
    {inboxFilters.map(([id,zh,label])=><button type="button" key={id} aria-pressed={id===filter}
      onClick={()=>setFilter(id)}>{en ? label : zh}</button>)}
  </div>;
}

function InboxRow({item, sender, contact, subject, status, active, busy, onChoose, locale}) {
  const date = new Date(item.date);
  return <li>
    <button type="button" aria-pressed={active} onClick={onChoose} disabled={busy} className="desk-mail-row">
      <span className="desk-mail-row-heading">
        <strong className="truncate" title={contact}>{sender}</strong>
        <time dateTime={Number.isNaN(date.getTime()) ? undefined : date.toISOString()}>{displayDate(item.date,locale)}</time>
      </span>
      <span className="desk-mail-subject truncate">{subject}</span>
      <span className="desk-mail-row-status truncate" title={status}>{status}</span>
    </button>
  </li>;
}

function EmailInbox({provider, label, account, updateAccount, onChoose, onSignOut, onActionStateChange, draftSource, selection, draft, editingDraft, locale, countTarget, separate}) {
  const {address,code,imapHost,resolvedHost,token,autoConnecting,items,status,canDraft,processed,sent:sentIds,pendingSends} = account;
  const selected = selection?.provider===provider ? selection : null;
  const update = useCallback(change=>updateAccount(provider,change),[provider,updateAccount]);
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(false);
  const [refresh,setRefresh] = useState(0);
  const [filter,setFilter] = useState('all');
  const [gmailConfigured,setGmailConfigured] = useState(false);
  const [useAppPassword,setUseAppPassword] = useState(false);
  const [gmailNotice] = useState(()=>provider==='gmail' ? new URLSearchParams(window.location.search).get('gmail') : null);
  const running = useRef(false);
  const en = locale === 'en';
  const t = interfaceCopy(locale);
  const button = 'desk-button';
  const gmail = provider==='gmail';
  const oauthContext = useContext(GmailOAuthContext);
  const sharedGmail = gmail && oauthContext!==null;
  const gmailOAuth = sharedGmail ? oauthContext.status : null;
  const forgetGmailOAuth = sharedGmail ? oauthContext.clear : null;
  const custom = provider==='custom';
  const mailDomain = address.trim().toLowerCase().split('@')[1];
  const detectedHost = customImap.get(mailDomain);
  const draftUrl = custom ? customWebmail.get(resolvedHost?.replace(/^imap\./,'')) ?? customWebmail.get(mailDomain)
    : draftUrls[provider];
  const savedStatus = custom ? (draftUrl ? t.mailDraftSaved : t.customDraftSavedInClient)
    : (en ? 'Draft saved. Check '+label+' Drafts.' : '草稿已写入，请在 '+label+' 草稿箱核对。');
  const clearConnection = useCallback((oldToken)=>{
    rememberMail(provider,null,oldToken);
    if (oldToken===gmailSession) forgetGmailOAuth?.();
    update(previous=>previous.token===oldToken ? {...emptyAccount,autoConnecting:false} : {});
    setFilter('all');
    setLoading(false);
    onSignOut?.(provider);
  },[provider,update,onSignOut,forgetGmailOAuth]);
  const rememberConnection = useCallback((result,token)=>{
    const session = {token,address:result.address,imapHost:result.imapHost ?? '',canDraft:result.canDraft};
    if (token===gmailSession) rememberMail(provider,null,rememberedMail()[provider]?.token);
    else rememberMail(provider,session);
    update({...session,code:'',status:'',resolvedHost:session.imapHost});
  },[provider,update]);
  useEffect(()=>{
    if (!gmailNotice) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('gmail');
    window.history.replaceState(window.history.state, '', url);
  },[gmailNotice]);
  useEffect(() => {
    if (sharedGmail && gmailOAuth===undefined) return;
    const controller = new AbortController();
    async function connectConfiguredMailbox() {
      const savedToken = rememberedMail()[provider]?.token;
      try {
        if (gmail) {
          let oauth = gmailOAuth;
          if (!sharedGmail) {
            const response = await fetch('/mail-api/gmail/oauth/status',{signal:controller.signal});
            oauth = response.ok ? await response.json() : null;
          }
          if (controller.signal.aborted) return;
          setGmailConfigured(oauth?.configured===true);
          if (oauth?.account) {
            rememberConnection(oauth.account,gmailSession);
            return;
          }
          if (oauth?.configured && !savedToken) return;
        }
        if (savedToken) {
          const result = await request('session',{},savedToken,controller.signal);
          if (!controller.signal.aborted) rememberConnection(result,savedToken);
        } else if (!skipAutoMail(provider)) {
          const result = await request('connect',{auto:true,provider},'',controller.signal);
          if (!controller.signal.aborted && result.configured) rememberConnection(result,result.token);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          if (savedToken && error.message === 'MAIL_SESSION_EXPIRED') clearConnection(savedToken);
          else update({status:error.message});
        }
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
  }, [provider,gmail,sharedGmail,gmailOAuth,rememberConnection,update,clearConnection]);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let syncing = false;
    async function sync() {
      if (syncing) return;
      syncing = true;
      setLoading(true);
      try {
        const result = await request('list',{separate},token,controller.signal);
        if (!controller.signal.aborted) update(previous=>previous.token===token ? {items:result.items} : {});
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.message === 'MAIL_SESSION_EXPIRED') clearConnection(token);
        else update(previous=>previous.token===token ? {status:error.message} : {});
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
  }, [token, refresh, clearConnection, update, separate]);
  const run = useCallback(async (action, uid, uncertainCode='MAIL_DRAFT_UNCONFIRMED')=>{
    if (running.current) return;
    running.current = true;
    setBusy(true);
    update({status:''});
    try { await action(); }
    catch (error) {
      if (error.message === 'MAIL_SESSION_EXPIRED') {
        clearConnection(token);
        return;
      }
      const unconfirmed = uid && (error.message === uncertainCode ||
        error.message === 'MAIL_SERVICE_UNAVAILABLE' || error instanceof TypeError || error instanceof SyntaxError);
      if (unconfirmed) {
        update(previous=>uncertainCode==='MAIL_SEND_UNCONFIRMED' ? {pendingSends:[...previous.pendingSends,uid]}
          : {items:previous.items.map(item=>item.uid===uid ? {...item, unconfirmed:true} : item)});
        setRefresh(previous=>previous+1);
      }
      update({status:unconfirmed ? uncertainCode : error.message});
    }
    finally {
      running.current = false;
      setBusy(false);
    }
  },[clearConnection,token,update]);
  function choose(item) {
    const source = {...item,provider,mailbox:address};
    update({status:''});
    onChoose(source);
  }
  const isSent = item=>item.sent===true || sentIds.includes(item.uid);
  const isSendUnconfirmed = item=>!isSent(item) && (item.sendUnconfirmed===true || pendingSends.includes(item.uid));
  const isProcessed = item=>item.processed===true || processed.includes(item.uid) || isSent(item);
  const visible = filter==='all' ? items : items.filter(item=>isProcessed(item)===(filter==='processed'));
  const liveSelection = selected?.mailbox?.toLowerCase()===address.toLowerCase() && items.find(item=>item.uid===selected.uid && item.date===selected.date
    && item.from===selected.from && item.body===selected.body);
  const sent = Boolean(liveSelection && isSent(liveSelection));
  const sendUnconfirmed = Boolean(liveSelection && isSendUnconfirmed(liveSelection));
  const saved = Boolean(liveSelection && !sent && isProcessed(liveSelection));
  const unconfirmed = Boolean(liveSelection?.unconfirmed);
  const draftMatchesSelection = sameInboxMessage(draftSource,selected);
  const canWrite = Boolean(token && !busy && canDraft && liveSelection && draft && !saved && !unconfirmed && !sent && !sendUnconfirmed && draftMatchesSelection);
  const recipient = liveSelection?.replyAddress;
  const canSend = canWrite && token===gmailSession && Boolean(recipient);
  const writeDraft = useCallback(()=>{
    if (!canWrite) return;
    const {uid} = selected;
    run(async()=>{
      const receipt = await request('draft',{uid,body:draft},token);
      if (receipt?.ok !== true) throw new Error('MAIL_DRAFT_UNCONFIRMED');
      update(previous=>({processed:[...previous.processed,uid],status:savedStatus}));
    },uid);
  },[canWrite, selected, run, draft, token, savedStatus, update]);
  const sendReply = useCallback(()=>{
    if (!canSend) return;
    const {uid} = selected;
    run(async()=>{
      const receipt = await request('send',{uid,body:draft,address,recipient,confirmed:true},token);
      if (receipt?.ok !== true) throw new Error('MAIL_SEND_UNCONFIRMED');
      update(previous=>({sent:[...previous.sent,uid]}));
    },uid,'MAIL_SEND_UNCONFIRMED');
  },[canSend,selected,run,draft,address,recipient,token,update]);
  const hasSelection = Boolean(token && liveSelection);
  const errors = {
    MAIL_SESSION_EXPIRED:en ? 'Mailbox disconnected. Reconnect or paste an inquiry.' : '邮箱连接已断开，可重新连接或手动粘贴询盘。',
    MAIL_SERVICE_UNAVAILABLE:en ? 'Local mailbox service is unavailable.' : '本机邮箱服务没有正常响应。',
    MAIL_AUTH_FAILED:en ? 'Mailbox authentication failed. Check the address, credentials and IMAP settings.' : '邮箱认证失败，请核对地址、邮箱凭证和 IMAP 设置。',
    MAIL_SERVER_UNAVAILABLE:en ? 'The mailbox is unreachable. Retry or paste the inquiry manually.' : '暂时连不上邮箱，可重试或手动粘贴询盘。',
    MAIL_DRAFT_UNCONFIRMED:en ? 'Draft write is unconfirmed. Check your Drafts folder before retrying.' : '草稿写入结果待确认，请先查看邮箱草稿箱。',
    MAIL_SEND_UNCONFIRMED:en ? 'Send result is unknown. Check Gmail Sent first.' : '发送结果待确认，请先查看 Gmail 已发送。',
    MAIL_SEND_FAILED:en ? 'Gmail did not accept the message.' : 'Gmail 拒绝了本次发送。',
    MAIL_SEND_RECIPIENT_CHANGED:en ? 'The mailbox or recipient changed. Select the message again.' : '邮箱或收件人已变化，请重新选中来信。',
    MAIL_SEND_CHECK_DRAFT:en ? 'Check the existing Gmail draft.' : '此来信已有草稿，请到 Gmail 草稿箱核对。',
    MAIL_SEND_CHECK_SENT:en ? 'Check your Gmail Sent folder.' : '请先在 Gmail 已发送中核对。',
    MAIL_ALREADY_SENT:en ? 'This reply was already sent.' : '这条回复已发送。',
    MAIL_OPERATION_FAILED:en ? 'Mailbox operation failed. Try again.' : '邮箱操作失败，请重试。'
  };
  const statusCode = status === 'Failed to fetch' ? 'MAIL_SERVICE_UNAVAILABLE' : status;
  const statusText = errors[statusCode] ?? status;
  const sendError = (statusCode.startsWith('MAIL_SEND_') && !sendUnconfirmed) || statusCode==='MAIL_ALREADY_SENT' ? statusText : null;
  useEffect(()=>{
    if (draftSource?.provider === provider) {
      onActionStateChange?.({visible:hasSelection, canWrite, busy, saved, unconfirmed, sent, sendUnconfirmed,
        source:selected, provider, draftUrl, matchesSelection:draftMatchesSelection, writeDraft, canSend, sendReply, address, recipient, sendError});
    }
  },[onActionStateChange, draftSource, provider, selected, hasSelection, canWrite, busy, saved, unconfirmed, sent, sendUnconfirmed,
    draftUrl, draftMatchesSelection, writeDraft, canSend, sendReply, address, recipient, sendError]);
  return <>
    {countTarget && createPortal(visible.length+' '+(en ? (visible.length===1 ? 'message' : 'messages') : '封'),countTarget)}
    {autoConnecting ? <p role="status" className="desk-mail-status">{en ? 'Connecting configured mailbox…' : '正在自动连接邮箱…'}</p>
      : !token ? gmail && !useAppPassword ? <div className="desk-mail-form">
        <form action="/mail-api/gmail/oauth/login" method="post">
          <button className={button+' desk-primary'} disabled={!gmailConfigured}>{t.gmailOAuthConnect}</button>
        </form>
        {!gmailConfigured && <p role="status" className="text-xs text-neutral-600">{t.gmailOAuthSetup}</p>}
        {gmailNotice && gmailNotice!=='connected' && <p role="status" className="text-xs text-amber-800">
          {({cancelled:t.gmailOAuthCancelled,scope:t.gmailOAuthScope,state:t.gmailOAuthState})[gmailNotice] ?? t.gmailOAuthFailed}
        </p>}
        <button type="button" className="desk-text-button self-start" onClick={()=>setUseAppPassword(true)}>{t.gmailUseAppPassword}</button>
      </div> : <form className="desk-mail-form" onSubmit={event=>{
      event.preventDefault();
      run(async()=>{
        const result=await request('connect',{address,code,provider,...(custom && {imapHost})});
        rememberConnection(result,result.token);
      });
    }}>
      <label>{en ? 'Email' : '邮箱地址'}<input required type="email" value={address} placeholder={custom ? 'sales@163.com / export@company.com' : undefined} onChange={event=>update({address:event.target.value})} className="desk-input" /></label>
      {custom && <label>{t.customImapLabel}<input type="text" value={imapHost} autoCapitalize="none" spellCheck={false}
        placeholder={detectedHost ? t.customImapDetected.replace('{host}',detectedHost) : t.customImapExample}
        onChange={event=>update({imapHost:event.target.value})} className="desk-input" /></label>}
      <label>{custom ? t.customMailCredential : gmail ? (en ? 'Google App password' : 'Google 应用专用密码') : (en ? 'Authorization code' : '授权码')}<input required type="password" autoComplete="off" value={code} onChange={event=>update({code:event.target.value})} className="desk-input" /></label>
      {custom && <p className="text-xs text-neutral-500">{t.customImapHelp}</p>}
      {gmail && <p className="text-xs text-neutral-500">{en
        ? 'Enable Google 2-Step Verification and generate a 16-character App password. This device needs access to imap.gmail.com:993.'
        : '请先开启 Google 两步验证并生成 16 位应用专用密码，确认本机可访问 imap.gmail.com:993。'}</p>}
      <button disabled={busy} className={button}>{en ? 'Connect' : '连接邮箱'}</button>
      {gmail && <button type="button" className="desk-text-button self-start" onClick={()=>setUseAppPassword(false)}>{t.gmailOAuthConnect}</button>}
      <p className="text-xs text-neutral-500">{t.mailRememberHint}</p>
    </form> : <>
      <div className="desk-inbox-status">
        <span className="desk-mail-address truncate" title={address}>{t.waLinked} · {address}</span>
        <button className="desk-text-button" disabled={busy} onClick={()=>run(async()=>{
          try { await request('disconnect',{},token); }
          catch (error) {
            if (error.message !== 'MAIL_SESSION_EXPIRED') throw error;
          }
          skipAutoMail(provider,true);
          clearConnection(token);
        })}>{t.mailSignOut}</button>
        <button className="desk-text-button desk-inbox-refresh" disabled={busy || loading} onClick={()=>{update({status:''});setRefresh(refresh+1);}}>
          {loading ? (en ? 'Syncing…' : '正在同步…') : (en ? '↻ Refresh inbox' : '↻ 刷新收件箱')}
        </button>
      </div>
      {items.length > 0 && <InboxFilters {...{filter,setFilter,en}} />}
      {visible.length ? <ul className="desk-inbox-list desk-thin-scroll">
        {visible.map(item => {
          const sender = displaySender(item.from);
          const rowStatus = isSent(item) ? (en ? 'Sent' : '已发送')
            : isSendUnconfirmed(item) ? (en ? 'Check Sent' : '发送待核对')
            : item.unconfirmed ? (en ? 'Check Drafts' : '草稿待核对')
            : isProcessed(item) ? (en ? 'Processed' : '已处理') : (en ? 'Pending' : '待处理');
          const thread = item.threadSize > 1 ? ' · '+item.threadSize+(en ? ' messages in thread' : ' 封会话邮件') : '';
          return <InboxRow key={item.uid} item={item} sender={sender.name} contact={sender.address}
            subject={item.subject || (en ? '(No subject)' : '（无主题）')} status={rowStatus+thread}
            active={selected?.uid===item.uid} busy={busy} onChoose={()=>choose(item)} locale={locale} />;
        })}
      </ul> : <p className="desk-inbox-empty">
        {items.length ? (en ? 'No messages match this filter.' : '没有符合筛选条件的邮件。') : (en ? 'Recent messages will appear here.' : '最近邮件将显示在这里。')}
      </p>}
      {selected && <div className="desk-mail-selection">
        <p className="min-w-0 flex-1 truncate text-xs text-neutral-700" title={selected.subject}><span className="text-neutral-500">{en ? 'Selected' : '已选择'} · </span><span className="font-medium">{selected.subject || (en ? '(No subject)' : '（无主题）')}</span></p>
        <button className={button+' text-xs'} disabled={!canWrite} onClick={writeDraft}>{en ? 'Save reply to Drafts' : '写入邮箱草稿箱'}</button>
        {(saved || unconfirmed) && draftUrl && <a href={draftUrl} target="_blank" rel="noreferrer" className="text-xs underline">
          {custom ? (saved ? t.openCustomMailToSend : t.openCustomMailToCheck) : (en ? 'Open '+label+' ↗' : '打开 '+label+' ↗')}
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

function WhatsAppInbox({onChoose, onSignOut, selection, locale, onConnectedChange, countTarget}) {
  const [inbox,setInbox] = useState(null);
  const [status,setStatus] = useState(false);
  const [busy,setBusy] = useState(false);
  const [filter,setFilter] = useState('all');
  const pending = useRef(null);
  const sessionToken = useRef(null);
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
      if (sessionToken.current === null || action === 'qr/start') {
        try { sessionToken.current = localStorage.getItem(waStorageKey) ?? sessionToken.current ?? ''; }
        catch { /* Keep the token already held by this tab. */ }
      }
      if (action === 'qr/start' && !sessionToken.current) {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        sessionToken.current = btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
        rememberWhatsAppToken(sessionToken.current);
      }
      const result = await request('whatsapp/'+action,{},'',controller.signal,sessionToken.current);
      if (controller.signal.aborted) return;
      if (result.waSessionToken) {
        sessionToken.current = result.waSessionToken;
        rememberWhatsAppToken(sessionToken.current);
      }
      if (action === 'qr/disconnect') {
        sessionToken.current = '';
        rememberWhatsAppToken('');
        setFilter('all');
        onSignOut?.('whatsapp','qr');
      }
      setInbox(result);
      return result;
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.message === 'WA_OCCUPIED') {
          setInbox(previous=>({...previous,bridgeStatus:'occupied',qrDataUrl:null,account:null,bridgeError:null,
            items:previous?.items.filter(item=>item.source!=='qr') ?? []}));
        } else setStatus(error.message);
      }
    } finally {
      if (pending.current?.controller === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  },[onSignOut]);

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
    onChoose({...item,provider:'whatsapp',mailbox:account?.phone});
  }

  const bridgeError = status || inbox?.bridgeError;
  const errorText = bridgeError === 'WA_RECONNECTING' ? t.waReconnecting
    : bridgeError === 'WA_DISCONNECT_UNCONFIRMED' ? t.waDisconnectUnconfirmed
    : bridgeError === 'WA_NOT_OWNER' ? t.waOccupied : status ? t.waLoadFailed : t.waConnectionFailed;
  const tail = account?.phone ? '•••• '+account.phone.slice(-4) : '';
  const label = item=>item.name || item.phone || t.waUnknownSender;

  const items = inbox?.items ?? [];
  const visible = filter==='all' ? items : items.filter(item=>(item.processed===true)===(filter==='processed'));

  return <>
    {countTarget && createPortal(visible.length+' '+(en ? (visible.length===1 ? 'message' : 'messages') : '条'),countTarget)}
    {connected && <div className="desk-inbox-status">
      <span>{t.waLinked}</span>
      <button type="button" className="desk-text-button" disabled={busy} onClick={()=>load('qr/disconnect')}>{t.waDisconnect}</button>
      <button type="button" className="desk-text-button desk-inbox-refresh" disabled={busy} onClick={()=>load('list')}>↻ {t.waRefresh}</button>
    </div>}
    {connected && (account?.name || tail) && <p className="desk-mail-status">{[account?.name,tail].filter(Boolean).join(' · ')}</p>}
    <div className="desk-wa-actions">
      {!waiting && !connected && <button type="button" className="desk-button desk-primary" disabled={busy}
        onClick={()=>load('qr/start')}>{t.waLink}</button>}
      <button type="button" className={connected ? 'desk-text-button' : 'desk-button'} disabled={busy} onClick={async ()=>{
        const result = await load('simulate');
        const item = result?.items.find(message=>message.uid===result.simulatedUid);
        if (item) choose(item);
      }}>{t.waSimulate}</button>
    </div>
    {waiting && <div className="desk-wa-qr">
      {inbox?.qrDataUrl ? <>
        <img className="h-auto min-w-0 max-w-full rounded-lg bg-white p-2" src={inbox.qrDataUrl} width="184" height="184" alt={t.waQrImage}/>
        <p className="text-xs text-neutral-600">{t.waScan}</p>
      </> : <p role="status" className="text-sm text-neutral-600">{t.waConnecting}</p>}
      <div className="flex min-w-0 max-w-full flex-wrap justify-center gap-2">
        <button type="button" className="desk-button" disabled={busy} onClick={()=>load('qr/start')}>{t.waRefreshQr}</button>
        <button type="button" className="desk-button" disabled={busy} onClick={()=>load('qr/disconnect')}>{t.waCancel}</button>
      </div>
    </div>}
    {bridgeStatus === 'occupied' && <p role="status" className="desk-mail-status">{t.waOccupied}</p>}
    {bridgeError && <p role="status" className="desk-mail-status">{errorText}</p>}
    {items.length > 0 && <InboxFilters {...{filter,setFilter,en}} />}
    {visible.length ? <ul className="desk-inbox-list desk-thin-scroll">
      {visible.map(item=><InboxRow key={item.uid} item={item} sender={label(item)} contact={item.phone}
        subject={item.body} status={item.processed ? (en ? 'Processed' : '已处理') : (en ? 'Pending' : '待处理')}
        active={selection?.provider==='whatsapp' && selection.uid===item.uid} onChoose={()=>choose(item)} locale={locale} />)}
    </ul> : <p className="desk-inbox-empty">{!inbox
      ? (en ? 'Loading messages…' : '正在读取消息…')
      : items.length ? (en ? 'No messages match this filter.' : '没有符合筛选条件的消息。')
      : (en ? 'No WhatsApp messages yet.' : '暂无 WhatsApp 消息。')}</p>}
    <details className="desk-webhook">
      <summary>{en ? 'Webhook setup' : 'Webhook 配置'}</summary>
      <p><code>{inbox?.webhookPath ?? '/mail-api/whatsapp/webhook'}</code></p>
      <p>{en ? 'Set these values in the backend .env file.' : '请在后端 .env 中配置以下变量。'}</p>
      <p><code>WHATSAPP_VERIFY_TOKEN</code>{inbox?.verifyConfigured && ' ✓'}</p>
      <p><code>WHATSAPP_APP_SECRET</code>{inbox?.secretConfigured && ' ✓'}</p>
    </details>
  </>;
}
