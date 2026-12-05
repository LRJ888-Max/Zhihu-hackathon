import {useEffect, useRef, useState} from 'react';
import {Heading, formatTime} from './WorkbenchPages.jsx';

async function requestTool(tool, data, signal) {
  const response = await fetch(`/mail-api/tools/${tool}`,{
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), signal,
  });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('业务模块暂时不可用。');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

const optionCache = new Map();

export function preloadTeamOptions() {
  for (const tool of ['promotion','quote']) {
    if (!optionCache.has(tool) || Date.now()-optionCache.get(tool).started > 60000) {
      const pending = requestTool(tool,{action:'options'},AbortSignal.timeout(12000));
      const entry = {pending,started:Date.now()};
      optionCache.set(tool,entry);
      pending.catch(()=>{if (optionCache.get(tool)===entry) optionCache.delete(tool);});
    }
  }
}

function useTool(tool) {
  const active = useRef(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useEffect(()=>()=>active.current?.abort(),[]);
  async function run(data, done) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await requestTool(tool,data,AbortSignal.any([controller.signal,AbortSignal.timeout(25000)]));
      if (!controller.signal.aborted) await done(result);
    } catch (error) {
      if (!controller.signal.aborted) setError(error.name==='TimeoutError' ? '请求超时，请重试。' : error.message);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return {run,busy,error};
}

function useOptions(tool) {
  const [options,setOptions] = useState(undefined);
  useEffect(()=>{
    let active = true;
    preloadTeamOptions();
    optionCache.get(tool).pending.then(result=>{if (active) setOptions(result);})
      .catch(()=>{if (active) setOptions(null);});
    return ()=>{active = false;};
  },[tool]);
  return options;
}

function Panel({title,children}) {
  return <section className="wb-panel wb-form">
    <div className="wb-panel-head"><h2>{title}</h2></div>
    <div className="wb-form-body">{children}</div>
  </section>;
}

function ToolError({children}) {
  return children && <p className="wb-feedback wb-error" role="alert">{children}</p>;
}

function CopyButton({value, label = '复制'}) {
  const [message,setMessage] = useState('');
  return <span className="wb-flow-row"><button type="button" className="wb-secondary" onClick={async()=>{
    try { await navigator.clipboard.writeText(value); setMessage('已复制'); }
    catch { setMessage('请选中文字后手动复制'); }
  }}>{label}</button>{message && <span className="wb-muted" role="status">{message}</span>}</span>;
}

const newId = prefix=>prefix+crypto.randomUUID();
const emptyPromotion = ()=>({id:newId('POST-'),topic:'',country:'VN',language:'English',channel:'instagram',body:'',tags:''});

function Tracking({draft}) {
  const {run,busy,error} = useTool('promotion');
  const [links,setLinks] = useState(null);
  const [qr,setQr] = useState('');
  return <Panel title="专属链接与来源码">
    <form className="wb-tool-stack" onSubmit={event=>{
      event.preventDefault();
      const landing = new FormData(event.currentTarget).get('landing');
      run({action:'tracking',id:draft.id,channel:draft.channel,landing},async result=>{
        const {default:QRCode} = await import('qrcode');
        const image = await QRCode.toDataURL(result.qrUrl,{width:168,margin:2});
        setLinks(result);setQr(image);
      });
    }}>
      <label>买家落地页<input name="landing" type="url" maxLength={500} placeholder="https://example.com/products" required onChange={()=>setLinks(null)} /></label>
      <button className="wb-secondary" disabled={busy}>生成专属链接</button>
    </form>
    <ToolError>{error}</ToolError>
    {links && <div className="wb-tool-stack">
      <label>带来源的链接<input readOnly value={links.url} onFocus={event=>event.target.select()} /></label>
      <CopyButton label="复制专属链接" value={links.url} />
      <p>来源码 <strong>{links.sourceCode}</strong> · 优惠码 <strong>{links.coupon}</strong></p>
      <a href={qr} download={`${draft.id}.png`} className="wb-tool-qr"><img src={qr} alt="专属链接二维码" width="168" height="168" />下载二维码</a>
    </div>}
  </Panel>;
}

function Attribution({records,commit}) {
  const {run,busy,error} = useTool('promotion');
  const [result,setResult] = useState(null);
  const [saved,setSaved] = useState(false);
  const [entries,setEntries] = useState([]);
  return <Panel title="线索来源核对">
    <p className="wb-muted">使用已登记稿件核对专属链接、二维码来源码或优惠码。</p>
    <form className="wb-tool-stack" onSubmit={event=>{
      event.preventDefault();
      const values = Object.fromEntries(new FormData(event.currentTarget));
      const entries = records.slice(-100).map(({id,channel})=>({id,channel}));
      const data = values.id ? {action:'manual',id:values.id,entries} : {action:'attribute',message:values.message,landing:values.landing,entries};
      setResult(null);setSaved(false);
      run(data,response=>{setResult(response);setEntries(records);});
    }}>
      <label>买家消息或来源码<textarea name="message" rows={2} maxLength={5000} /></label>
      <label>实际落地页链接<input name="landing" type="url" maxLength={2000} /></label>
      <label>人工归因<select name="id" defaultValue=""><option value="">按来源码核对</option>
        {records.map(row=><option key={row.id} value={row.id}>{row.topic}</option>)}</select></label>
      <button className="wb-secondary" disabled={busy}>核对来源</button>
    </form>
    <ToolError>{error}</ToolError>
    {result && <div className="wb-tool-stack">
      <p role="status"><strong>{entries.find(row=>row.id===result.source)?.topic ?? '未归因'}</strong> · {result.reason}</p>
      <button className="wb-secondary" disabled={saved || busy} onClick={async()=>{
        setSaved(true);
        const lead = {id:newId('LEAD-'),source:result.source,method:result.method,at:new Date().toISOString()};
        if (!await commit(record=>({...record,leads:[...(record.leads ?? []),lead]}),'线索来源已保存。')) setSaved(false);
      }}>{saved ? '已保存线索' : '保存线索'}</button>
    </div>}
  </Panel>;
}

export function PromotionPage({record,commit}) {
  const options = useOptions('promotion');
  const {run,busy,error} = useTool('promotion');
  const [draft,setDraft] = useState(emptyPromotion);
  const [brief,setBrief] = useState(null);
  const [checked,setChecked] = useState(null);
  const [url,setUrl] = useState('');
  const [saving,setSaving] = useState(false);
  const records = record.content ?? [];
  const posts = records.filter(row=>row.receipt);
  const archived = records.find(row=>row.id===draft.id)?.receipt;
  function edit(next) { setDraft(next);setChecked(null);setBrief(null); }
  function change(event) { edit({...draft,[event.target.name]:event.target.value}); }
  async function save(receipt = null) {
    if (saving || archived) return;
    setSaving(true);
    try {
      await commit(previous=>{
        const saved = previous.content ?? [];
        if (saved.find(row=>row.id===draft.id)?.receipt) throw new Error('该稿件已有发布登记，请另起一条。');
        return {...previous,content:[...saved.filter(row=>row.id!==draft.id),{...draft,receipt}]};
      },receipt ? '外部帖子链接已登记。' : '草稿已保存到此浏览器。');
    } finally { setSaving(false); }
  }
  return <>
    <Heading title="宣传获客" description="起草渠道内容、核对数字与出处，并用专属来源码跟踪询盘。">
      <button className="wb-secondary" disabled={busy || saving} onClick={()=>{edit(emptyPromotion());setUrl('');}}>新建稿件</button>
    </Heading>
    {options===null && <ToolError>无法读取渠道配置，请刷新页面重试。</ToolError>}
    {!options ? (options===undefined && <p role="status">正在读取渠道配置…</p>) : <div className="wb-columns wb-tool-columns">
      <div className="wb-tool-stack">
        <Panel title="文案工作台">
          <form className="wb-tool-stack" onSubmit={event=>{
            event.preventDefault();
            const action = event.nativeEvent.submitter?.value ?? 'check';
            run({...draft,action},action==='brief' ? setBrief : setChecked);
          }}>
            <fieldset className="wb-tool-stack" disabled={busy || saving || Boolean(archived)}>
              <label>内容主题<input required name="topic" maxLength={160} value={draft.topic} onChange={change} placeholder="例如：给越南采购商介绍便携式工作灯" /></label>
              <div className="wb-two-fields">
                <label>目的市场<select name="country" value={draft.country} onChange={change}>
                  {options.markets.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
                </select></label>
                <label>渠道<select name="channel" value={draft.channel} onChange={change}>
                  {Object.entries(options.channels).map(([key,value])=><option key={key} value={key}>{value}</option>)}
                </select></label>
              </div>
              <label>文案语言<select name="language" value={draft.language} onChange={change}>
                {['English','中文','Tiếng Việt','Español','Français','Português'].map(language=><option key={language}>{language}</option>)}
              </select></label>
              <label>发布文案<textarea name="body" rows={6} maxLength={6000} value={draft.body} onChange={change} placeholder="在此编辑或粘贴准备发布的文案。" /></label>
              <label>话题标签<input name="tags" maxLength={400} value={draft.tags} onChange={change} placeholder="用空格隔开" /></label>
              <div className="wb-flow-actions">
                <button className="wb-primary" value="check" disabled={!draft.body.trim()}>核验文案</button>
                <button className="wb-secondary" value="brief">生成写作简报</button>
                <button className="wb-secondary" type="button" disabled={!draft.topic.trim()} onClick={()=>save()}>保存草稿</button>
              </div>
            </fieldset>
          </form>
          <ToolError>{error}</ToolError>
          {archived && <p role="status">{archived.label} · <a className="wb-link" href={archived.external_url} target="_blank" rel="noreferrer">打开帖子 ↗</a></p>}
          {brief && <details open className="wb-tool-text"><summary>写作简报与资料出处</summary><pre>{brief.text}</pre><CopyButton label="复制写作简报" value={brief.text} /></details>}
          {checked && <div className="wb-tool-stack">
            <p className={checked.check.ok ? 'wb-feedback' : 'wb-feedback wb-error'} role="status">{checked.check.ok ? '文案已通过核验。' : '请先修正以下内容。'}</p>
            {[...checked.check.reasons,...checked.check.warnings].map((reason,index)=><p key={index}>{reason}</p>)}
            {checked.copy.ok && <>
              <CopyButton label="复制核验后文案" value={checked.copy.text} />
              {draft.channel!=='copy_only' && <form className="wb-tool-stack" onSubmit={event=>{
                event.preventDefault();
                run({...draft,action:'record',url,digest:checked.card.digest},async receipt=>{await save(receipt);setChecked(null);});
              }}>
                <label>人工发布后的帖子链接<input type="url" required maxLength={500} value={url} onChange={event=>setUrl(event.target.value)} /></label>
                <button className="wb-secondary" disabled={busy || saving}>登记帖子链接</button>
              </form>}
            </>}
          </div>}
        </Panel>
        <Panel title="本浏览器稿件">
          {records.length ? <ul className="wb-tool-stack">{[...records].reverse().map(row=><li key={row.id}>
            <button className="wb-link" disabled={busy || saving} onClick={()=>{edit(row);setUrl('');}}>{row.topic}</button>
            <span className="wb-muted"> · {options.channels[row.channel]} · {row.receipt ? '有外部链接' : '草稿'}
              {row.receipt && ` · ${(record.leads ?? []).filter(lead=>lead.source===row.id).length} 条登记线索`}</span>
          </li>)}</ul> : <p className="wb-muted">保存的草稿和人工发布链接将在这里显示。</p>}
        </Panel>
      </div>
      <div className="wb-tool-stack">
        <Tracking key={draft.id+draft.channel} draft={draft} />
        <Attribution records={posts} commit={commit} />
        <p className="wb-muted">Instagram、TikTok 和知乎采用复制文案、在平台发布并登记链接的流程。</p>
      </div>
    </div>}
  </>;
}

function quoteForm(inquiry) {
  const fields = inquiry && !inquiry.sample ? inquiry.messages.at(-1)?.review?.fields : null;
  return {query:fields?.品类 ?? '', quantity:fields?.数量 ?? '',
    destination:fields?.目的国 ?? '', port:'', incoterm:fields?.贸易术语 ?? 'FOB', currency:'USD'};
}

export function QuotePage({record,inquiry,onSelect,commit}) {
  const options = useOptions('quote');
  const {run,busy,error} = useTool('quote');
  const [standalone,setStandalone] = useState(()=>newId('DEMO-'));
  const [form,setForm] = useState(()=>quoteForm(inquiry));
  const [caseId,setCaseId] = useState(()=>inquiry?.sample ? null : inquiry?.id);
  const [preview,setPreview] = useState(null);
  const [receipt,setReceipt] = useState(null);
  const [actor,setActor] = useState('');
  const [acceptFx,setAcceptFx] = useState(false);
  const cases = record.cases;
  const quotes = record.quotations ?? [];
  const id = caseId ?? standalone;
  const saved = quotes.filter(row=>row.caseId===caseId);
  function edit(next) { setForm(next);setPreview(null);setReceipt(null);setAcceptFx(false); }
  function change(event) { edit({...form,[event.target.name]:event.target.value}); }
  function calculate(event) {
    event.preventDefault();
    const version = saved.filter(row=>row.reference.inquiry_id===id).length+1;
    const input = {...form,id,version,quantity:form.quantity==='' ? null : Number(form.quantity)};
    setReceipt(null);
    run({...input,action:'preview'},result=>setPreview({input,result}));
  }
  function confirm(event) {
    event.preventDefault();
    run({...preview.input,action:'confirm',actor,acceptStaleFx:acceptFx,snapshotHash:preview.result.snapshot_hash},async result=>{
      const entry = {...result,caseId,at:new Date().toISOString()};
      const next = await commit(previous=>{
        const old = previous.quotations ?? [];
        if (old.some(row=>row.reference.quote_id===result.reference.quote_id)) throw new Error('该报价版本已保存，请重新试算下一版。');
        return {...previous,quotations:[...old,entry]};
      },'演示报价已确认并保存。');
      if (next) setReceipt(entry);
    });
  }
  const result = preview?.result;
  return <>
    <Heading title="报价成交" description="用演示商品、数量阶梯、FOB 起运港和带日期的汇率试算报价。" />
    <p className="wb-tool-note">演示目录和参数仅用于试算。报价单带演示标识，请勿作为真实商务报价。</p>
    {options===null && <ToolError>无法读取演示商品目录，请刷新页面重试。</ToolError>}
    {!options ? (options===undefined && <p role="status">正在读取演示目录…</p>) : <div className="wb-columns wb-tool-columns">
      <div className="wb-tool-stack">
        <Panel title="FOB 报价试算">
          <form className="wb-tool-stack" onSubmit={calculate}>
            <fieldset className="wb-tool-stack" disabled={busy}>
              <label>关联询单<select value={caseId ?? ''} onChange={event=>{
                const item = cases.find(row=>row.id===event.target.value);
                setCaseId(item?.id ?? null);
                if (item) onSelect(item.id);
                setStandalone(newId('DEMO-'));edit(quoteForm(item));
              }}>
                <option value="">独立演示报价</option>
                {cases.filter(row=>!row.sample).map(row=><option key={row.id} value={row.id}>{row.title} · {row.id}</option>)}
              </select></label>
              <label>商品款号或名称<input required name="query" list="wb-quote-products" value={form.query} maxLength={180} onChange={change} />
                <datalist id="wb-quote-products">{options.items.map(item=><option key={item.sku} value={item.sku}>{item.name}</option>)}</datalist>
              </label>
              <div className="wb-two-fields">
                <label>采购数量<input name="quantity" inputMode="numeric" type="number" min="1" max="10000000" step="1" value={form.quantity} onChange={change} /></label>
                <label>报价币种<select name="currency" value={form.currency} onChange={change}>{options.currencies.map(value=><option key={value}>{value}</option>)}</select></label>
              </div>
              <div className="wb-two-fields">
                <label>贸易术语<input required name="incoterm" maxLength={10} value={form.incoterm} onChange={change} /></label>
                <label>起运港<select name="port" value={form.port} onChange={change}><option value="">使用默认起运港</option>
                  {options.ports.map(value=><option key={value}>{value}</option>)}</select></label>
              </div>
              <label>目的市场<input name="destination" maxLength={80} value={form.destination} onChange={change} /></label>
              <button className="wb-primary" disabled={busy}>{busy ? '正在处理…' : '试算演示报价'}</button>
            </fieldset>
          </form>
          <p className="wb-muted">演示资料日期 {options.scenario}</p>
          <ToolError>{error}</ToolError>
        </Panel>
        <Panel title="已确认的演示报价">
          {saved.length ? <ul className="wb-tool-stack">{[...saved].reverse().map(row=><li key={row.reference.quote_id}>
            <button className="wb-link" disabled={busy} onClick={()=>{setPreview(null);setReceipt(row);}}>{row.reference.sku} · {row.reference.quote_id}</button>
            <span className="wb-muted"> · {formatTime(row.at)}</span>
          </li>)}</ul> : <p className="wb-muted">确认后会保存到当前浏览器。</p>}
        </Panel>
      </div>
      <Panel title={receipt ? '演示报价单预览' : '试算结果'}>
        {receipt ? <>
          <pre className="wb-tool-pre">{receipt.sheet}</pre><CopyButton label="复制演示报价单" value={receipt.sheet} />
        </> : result ? <>
          {result.sku && <p><strong>{result.name}</strong> · {result.sku}</p>}
          {result.unit_price!==null && <div className="wb-two-fields wb-quote-totals">
            <p>单价 <strong>{result.currency} {result.unit_price}</strong></p><p>合计 <strong>{result.currency} {result.total}</strong></p>
          </div>}
          {result.port && <p>{result.incoterm} {result.port}{result.port_defaulted && ' · 默认起运港'}</p>}
          {result.moq!==null && <p>起订量 {result.moq} 件{result.lead_time_days && ` · 约 ${result.lead_time_days} 天交期`}</p>}
          {result.fx && <p className="wb-muted">汇率 {result.fx.display} · {result.fx.as_of} · {result.fx.source.name}</p>}
          {result.issues.map(issue=><p className="wb-tool-note" key={issue.code}>{issue.msg}</p>)}
          {result.moq_option && <button className="wb-secondary" onClick={()=>edit({...form,quantity:String(result.moq)})}>按起订量填写</button>}
          {['draft','fx_stale'].includes(result.status) && <form className="wb-tool-stack" onSubmit={confirm}>
            {result.status==='fx_stale' && <label className="wb-tool-checkbox"><input type="checkbox" checked={acceptFx} onChange={event=>setAcceptFx(event.target.checked)} /> 我接受演示汇率已过时</label>}
            <label>确认人<input required value={actor} maxLength={60} onChange={event=>setActor(event.target.value)} /></label>
            <button className="wb-primary" disabled={busy || (result.status==='fx_stale' && !acceptFx)}>确认并生成演示报价单</button>
          </form>}
        </> : <p className="wb-muted">选款并试算后查看单价、起订量和交期。</p>}
      </Panel>
    </div>}
  </>;
}
