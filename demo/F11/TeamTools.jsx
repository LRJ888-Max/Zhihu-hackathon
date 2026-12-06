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

const imageTypes = ['image/jpeg','image/png','image/webp'];
const imageLimit = 10 * 1024 * 1024;

async function validateImage(file) {
  if (!imageTypes.includes(file.type)) return '请选择 JPG、PNG 或 WebP 图片。';
  if (file.size>imageLimit) return '文件超过单张 10 MB 上限。';
  const bytes = new Uint8Array(await file.slice(0,12).arrayBuffer());
  const marker = String.fromCharCode(...bytes);
  const valid = file.type==='image/jpeg' ? marker.startsWith('\xff\xd8\xff')
    : file.type==='image/png' ? marker.startsWith('\x89PNG\r\n\x1a\n')
    : marker.startsWith('RIFF') && marker.slice(8)==='WEBP';
  if (!valid) return '文件内容与图片格式不符。';
  try {
    const image = await createImageBitmap(file);
    image.close();
  } catch {
    return '图片无法读取，请重新导出后上传。';
  }
}

function DraftImage({file,download = false}) {
  const [url,setUrl] = useState('');
  useEffect(()=>{
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return ()=>URL.revokeObjectURL(objectUrl);
  },[file]);
  return url && (download ? <a className="wb-link" href={url} download={file.name}>下载</a>
    : <img src={url} alt={file.name} />);
}

function ImageAssets({images,onChange,disabled,onUploadState}) {
  const [problem,setProblem] = useState('');
  const [dragging,setDragging] = useState(false);
  const uploading = useRef(false);
  async function upload(files,replaceId) {
    if (disabled || uploading.current || !files.length) return;
    uploading.current = true;
    onUploadState(true);
    setProblem('');
    try {
      const accepted = [];
      const errors = [];
      for (const file of files) {
        const error = await validateImage(file);
        if (error) errors.push(file.name+'：'+error);
        else accepted.push({id:replaceId ?? newId('IMG-'),file});
      }
      if (accepted.length) onChange(replaceId ? images.map(row=>row.id===replaceId ? accepted[0] : row) : [...images,...accepted]);
      setProblem(errors.join('\n'));
    } catch {
      setProblem('无法读取所选文件，请重试。');
    } finally {
      uploading.current = false;
      onUploadState(false);
    }
  }
  function choose(event,replaceId) {
    const files = [...event.target.files];
    event.target.value = '';
    upload(files,replaceId);
  }
  function move(index,offset) {
    const next = [...images];
    [next[index],next[index+offset]] = [next[index+offset],next[index]];
    onChange(next);
  }
  return <Panel title="图片素材">
    <p className="wb-muted">支持 JPG、PNG、WebP，单张最大 10 MB。点击「保存草稿」后，图片及排序保存在当前浏览器。</p>
    <label className="wb-image-drop" data-dragging={dragging} data-disabled={disabled}
      onDragOver={event=>{event.preventDefault();event.dataTransfer.dropEffect=disabled ? 'none' : 'copy';if (!disabled) setDragging(true);}}
      onDragLeave={event=>{if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);}}
      onDrop={event=>{event.preventDefault();setDragging(false);upload([...event.dataTransfer.files]);}}>
      <input className="wb-file-input" type="file" accept={imageTypes.join(',')} multiple disabled={disabled} onChange={choose} />
      点击选择或拖拽图片到这里
    </label>
    <ToolError>{problem}</ToolError>
    <ol className="wb-image-assets">{images.map(({id,file},index)=><li key={id} className="wb-image-row">
      <DraftImage key={file.name+file.lastModified+file.size} file={file} />
      <div className="wb-tool-stack"><strong>{file.name}</strong><div className="wb-flow-row">
        <button type="button" className="wb-secondary" disabled={disabled || index===0} onClick={()=>move(index,-1)}>上移</button>
        <button type="button" className="wb-secondary" disabled={disabled || index===images.length-1} onClick={()=>move(index,1)}>下移</button>
        <label className="wb-secondary wb-image-replace"><input className="wb-file-input" type="file" accept={imageTypes.join(',')}
          disabled={disabled} onChange={event=>choose(event,id)} />替换</label>
        <button type="button" className="wb-secondary" disabled={disabled} onClick={()=>{
          if (window.confirm(`删除「${file.name}」？它会从预览移除，保存后该草稿将移除这张图片。`)) onChange(images.filter(row=>row.id!==id));
        }}>删除</button>
        <DraftImage file={file} download />
      </div></div>
    </li>)}</ol>
  </Panel>;
}

function PromotionPreview({draft,channels}) {
  const [channel,setChannel] = useState(draft.channel);
  const images = draft.images ?? [];
  return <Panel title="分渠道图文预览">
    <div className="wb-flow-row wb-library-tabs" role="group" aria-label="预览渠道">
      {Object.entries(channels).map(([key,name])=><button key={key} className="wb-secondary" type="button"
        aria-pressed={channel===key} onClick={()=>setChannel(key)}>{key==='zhihu' ? '知乎' : name}</button>)}
    </div>
    <p className="wb-muted">仅为排版模拟。公开前请检查文案和图片中的联系方式、客户资料、内部价格等敏感信息。</p>
    <article className="wb-channel-preview" data-channel={channel} aria-label={channels[channel]+'排版模拟'}>
      {channel!=='copy_only' && images.length>0 && <div className="wb-channel-images">
        {images.map(({id,file})=><DraftImage key={id} file={file} />)}
      </div>}
      <div className="wb-channel-copy">
        {channel==='zhihu' && draft.topic && <h3>{draft.topic}</h3>}
        <p>{draft.body || '编辑文案后在此预览。'}</p>
        {draft.tags && <small>{draft.tags}</small>}
      </div>
    </article>
  </Panel>;
}

export function PromotionPage({record,commit,market}) {
  const options = useOptions('promotion');
  const {run,busy,error} = useTool('promotion');
  const [draft,setDraft] = useState(()=>record.content?.findLast(row=>!row.receipt) ?? emptyPromotion());
  useEffect(()=>{
    const region = options?.markets.find(item=>item.name===market);
    if (region && !record.content?.some(row=>row.id===draft.id)) {setDraft(current=>({...current,country:region.id}));setChecked(null);setBrief(null);}
  },[market,options]);
  const [brief,setBrief] = useState(null);
  const [checked,setChecked] = useState(null);
  const [url,setUrl] = useState('');
  const [saving,setSaving] = useState(false);
  const [uploading,setUploading] = useState(false);
  const records = record.content ?? [];
  const archived = records.find(row=>row.id===draft.id)?.receipt;
  const disabled = busy || saving || uploading;
  const {id,topic,country,channel,language,body,tags} = draft;
  const toolDraft = {id,topic,country,channel,language,body,tags};
  function edit(next) { setDraft(next);setChecked(null);setBrief(null); }
  function change(event) { edit({...draft,[event.target.name]:event.target.value}); }
  async function save(receipt = null) {
    if (saving || uploading || archived) return;
    setSaving(true);
    try {
      return await commit(previous=>{
        const saved = previous.content ?? [];
        if (saved.find(row=>row.id===draft.id)?.receipt) throw new Error('该稿件已有发布登记，请另起一条。');
        return {...previous,content:[...saved.filter(row=>row.id!==draft.id),{...draft,receipt}]};
      },receipt ? '外部帖子链接已登记。' : '草稿已保存到此浏览器。');
    } finally { setSaving(false); }
  }
  return <>
    <Heading title="宣传获客" description="编辑文案、管理图片素材并预览各渠道排版。">
      <button className="wb-secondary" disabled={disabled} onClick={()=>{const region=options?.markets.find(item=>item.name===market);
        const next=emptyPromotion();edit(region ? {...next,country:region.id} : next);setUrl('');}}>新建稿件</button>
    </Heading>
    {options===null && <ToolError>无法读取渠道配置，请刷新页面重试。</ToolError>}
    {options && !options.markets.some(item=>item.name===market) && <p className="wb-muted">当前市场“{market}”未收录在宣传资料中，请在稿件中明确选择适用市场。</p>}
    {!options ? (options===undefined && <p role="status">正在读取渠道配置…</p>) : <div className="wb-columns wb-tool-columns">
      <div className="wb-tool-stack">
        <Panel title="文案编辑与核验">
          <form className="wb-tool-stack" onSubmit={event=>{
            event.preventDefault();
            const action = event.nativeEvent.submitter?.value ?? 'check';
            run({...toolDraft,action},action==='brief' ? setBrief : setChecked);
          }}>
            <fieldset className="wb-tool-stack" disabled={disabled || Boolean(archived)}>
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
                run({...toolDraft,action:'record',url,digest:checked.card.digest},async receipt=>{if (await save(receipt)) setChecked(null);});
              }}>
                <label>人工发布后的帖子链接<input type="url" required maxLength={500} value={url} onChange={event=>setUrl(event.target.value)} /></label>
                <button className="wb-secondary" disabled={disabled}>登记帖子链接</button>
              </form>}
            </>}
          </div>}
        </Panel>
        <ImageAssets key={draft.id} images={draft.images ?? []} disabled={disabled || Boolean(archived)}
          onChange={images=>setDraft(current=>({...current,images}))} onUploadState={setUploading} />
        <Panel title="本浏览器稿件">
          {records.length ? <ul className="wb-tool-stack">{[...records].reverse().map(row=><li key={row.id}>
            <button className="wb-link" disabled={disabled} onClick={()=>{edit(row);setUrl('');}}>{row.topic}</button>
            <span className="wb-muted"> · {options.channels[row.channel]} · {row.receipt ? '有外部链接' : '草稿'}</span>
          </li>)}</ul> : <p className="wb-muted">保存的草稿和人工发布链接将在这里显示。</p>}
        </Panel>
      </div>
      <div className="wb-tool-stack">
        <PromotionPreview key={draft.id+draft.channel} draft={draft} channels={options.channels} />
        <Tracking key={draft.id+draft.channel} draft={draft} />
        <p className="wb-muted">Instagram、TikTok 和知乎采用复制文案、在平台发布并登记链接的流程。</p>
      </div>
    </div>}
  </>;
}

function quoteForm(inquiry) {
  const fields = inquiry && !inquiry.sample ? inquiry.messages.at(-1)?.review?.fields : null;
  const knownMarket = inquiry && !inquiry.sample && inquiry.market!=='其他或待确认' ? inquiry.market : '';
  return {query:fields?.品类 ?? '', quantity:fields?.数量 ?? '',
    destination:fields?.目的国 || knownMarket, port:'', incoterm:fields?.贸易术语 ?? 'FOB', currency:'USD'};
}

function QuoteProductPicker({query,items,onChange}) {
  const [expanded,setExpanded] = useState(false);
  const input = useRef(null);
  const term = query.trim().toLowerCase();
  const exact = items.find(item=>[item.sku,item.name,item.name_en].some(value=>value.toLowerCase()===term));
  const matches = expanded==='all' ? items : items.filter(item=>
    [item.sku,item.name,item.name_en].some(value=>value.toLowerCase().includes(term)));
  return <div className="wb-product-picker" onBlur={event=>{
    if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
  }} onKeyDown={event=>{
    if (event.key==='Escape' && expanded) {event.preventDefault();input.current.focus();setExpanded(false);}
  }}>
    <label>商品款号或名称<input ref={input} name="query" required value={query} maxLength={180}
      placeholder="搜索 SKU 或商品名称" onFocus={()=>setExpanded('filtered')}
      onChange={event=>{onChange(event.target.value);setExpanded('filtered');}} /></label>
    <button className="wb-secondary" type="button" aria-expanded={expanded==='all'} onClick={()=>setExpanded(expanded==='all' ? false : 'all')}>
      {expanded==='all' ? '收起目录' : '全部商品'}
    </button>
    {expanded && <div className="wb-product-results" aria-label="匹配商品">
      {matches.length ? matches.map(item=><button key={item.sku} type="button" aria-pressed={exact===item}
        onClick={()=>{onChange(item.sku);input.current.focus();setExpanded(false);}}><strong>{item.name}</strong><small>{item.sku}</small></button>)
        : <p className="wb-muted">没有匹配商品，可调整关键词或展开完整目录。</p>}
    </div>}
  </div>;
}

function QuoteProductDetails({item,options}) {
  return <dl className="wb-product-details" aria-label="演示商品参数">
    <div><dt>规格</dt><dd>{item.spec}</dd></div>
    <div><dt>MOQ</dt><dd>{item.moq.toLocaleString()} 件</dd></div>
    <div><dt>数量阶梯价</dt><dd>{item.tiers.length ? item.tiers.map(({quantity,price})=>
      <span key={quantity}>{quantity.toLocaleString()} 件起 · {options.tierCurrency} {price}/件</span>)
      : '当前演示汇率下暂无可展示价格'}</dd></div>
    <div><dt>预计交期</dt><dd>{options.leadTime.map(([limit,days],index)=><span key={limit ?? 'last'}>
      {limit ? `≤ ${limit.toLocaleString()} 件` : `> ${options.leadTime[index-1][0].toLocaleString()} 件`} · {days} 天
    </span>)}</dd></div>
    <div><dt>演示数据日期</dt><dd>{options.scenario}</dd></div>
  </dl>;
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
  const prefill = quoteForm(cases.find(row=>row.id===caseId));
  const quoteFields = [['品类','query'],['数量','quantity'],['目的国','destination']];
  const imported = quoteFields.filter(([,key])=>prefill[key]).map(([label,key])=>label+' '+prefill[key]);
  const missing = [...quoteFields,['起运港','port']].filter(([,key])=>!String(form[key]).trim()).map(([label])=>label);
  const selectedProduct = options?.items.find(item=>[item.sku,item.name,item.name_en].some(value=>
    value.toLowerCase()===form.query.trim().toLowerCase()));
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
    {caseId && <div className="wb-quote-prefill" role="status">
      <p>{imported.length ? <>已从 <strong>{caseId}</strong> 带入 {imported.join('、')}</> : <>已关联 <strong>{caseId}</strong>，请补充报价条件。</>}</p>
      {missing.length>0 && <p>待补填：{missing.join('、')}{!form.port && '（起运港留空时使用演示默认港）'}</p>}
    </div>}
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
              <QuoteProductPicker key={id} query={form.query} items={options.items} onChange={query=>edit({...form,query})} />
              {selectedProduct && <QuoteProductDetails item={selectedProduct} options={options} />}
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
