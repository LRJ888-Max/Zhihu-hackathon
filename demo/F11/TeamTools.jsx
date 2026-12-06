import {workbenchCopy, marketLabel} from './workbench-copy.js';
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
  return {run,busy,error,clearError:()=>setError('')};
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

function CopyButton({locale,value, label = '复制'}) {
  const t = workbenchCopy(locale);
  const [message,setMessage] = useState('');
  return <span className="wb-flow-row"><button type="button" className="wb-secondary" onClick={async()=>{
    try { await navigator.clipboard.writeText(value); setMessage("已复制"); }
    catch { setMessage("请选中文字后手动复制"); }
  }}>{t(label)}</button>{message && <span className="wb-muted" role="status">{t(message)}</span>}</span>;
}

const newId = prefix=>prefix+crypto.randomUUID();
const emptyPromotion = ()=>({id:newId('POST-'),topic:'',country:'VN',language:'English',channel:'instagram',body:'',tags:''});

function Tracking({locale,draft}) {
  const t = workbenchCopy(locale);
  const {run,busy,error} = useTool('promotion');
  const [links,setLinks] = useState(null);
  const [qr,setQr] = useState('');
  return <Panel title={t("专属链接与来源码")}>
    <form className="wb-tool-stack" onSubmit={event=>{
      event.preventDefault();
      const landing = new FormData(event.currentTarget).get('landing');
      run({action:'tracking',id:draft.id,channel:draft.channel,landing},async result=>{
        const {default:QRCode} = await import('qrcode');
        const image = await QRCode.toDataURL(result.qrUrl,{width:168,margin:2});
        setLinks(result);setQr(image);
      });
    }}>
      <label>{t("买家落地页")}<input name="landing" type="url" maxLength={500} placeholder="https://example.com/products" required onChange={()=>setLinks(null)} /></label>
      <button className="wb-secondary" disabled={busy}>{t("生成专属链接")}</button>
    </form>
    <ToolError>{t(error)}</ToolError>
    {links && <div className="wb-tool-stack">
      <label>{t("带来源的链接")}<input readOnly value={links.url} onFocus={event=>event.target.select()} /></label>
      <CopyButton locale={locale} label={t("复制专属链接")} value={links.url} />
      <p>{t("来源码")} <strong>{links.sourceCode}</strong> {t("· 优惠码")} <strong>{links.coupon}</strong></p>
      <a href={qr} download={`${draft.id}.png`} className="wb-tool-qr"><img src={qr} alt={t("专属链接二维码")} width="168" height="168" />{t("下载二维码")}</a>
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

function DraftImage({locale,file,download = false}) {
  const t = workbenchCopy(locale);
  const [url,setUrl] = useState('');
  useEffect(()=>{
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return ()=>URL.revokeObjectURL(objectUrl);
  },[file]);
  return url && (download ? <a className="wb-link" href={url} download={file.name}>{t("下载")}</a>
    : <img src={url} alt={file.name} />);
}

function ImageAssets({locale,images,onChange,disabled,onUploadState}) {
  const t = workbenchCopy(locale);
  const [problems,setProblems] = useState([]);
  const [dragging,setDragging] = useState(false);
  const uploading = useRef(false);
  async function upload(files,replaceId) {
    if (disabled || uploading.current || !files.length) return;
    uploading.current = true;
    onUploadState(true);
    setProblems([]);
    try {
      const accepted = [];
      const errors = [];
      for (const file of files) {
        const error = await validateImage(file);
        if (error) errors.push({name:file.name,error});
        else accepted.push({id:replaceId ?? newId('IMG-'),file});
      }
      if (accepted.length) onChange(replaceId ? images.map(row=>row.id===replaceId ? accepted[0] : row) : [...images,...accepted]);
      setProblems(errors);
    } catch {
      setProblems([{error:"无法读取所选文件，请重试。"}]);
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
  return <Panel title={t("图片素材")}>
    <p className="wb-muted">{t("支持 JPG、PNG、WebP，单张最大 10 MB。点击「保存草稿」后，图片及排序保存在当前浏览器。")}</p>
    <label className="wb-image-drop" data-dragging={dragging} data-disabled={disabled}
      onDragOver={event=>{event.preventDefault();event.dataTransfer.dropEffect=disabled ? 'none' : 'copy';if (!disabled) setDragging(true);}}
      onDragLeave={event=>{if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);}}
      onDrop={event=>{event.preventDefault();setDragging(false);upload([...event.dataTransfer.files]);}}>
      <input className="wb-file-input" type="file" accept={imageTypes.join(',')} multiple disabled={disabled} onChange={choose} />
      {t("点击选择或拖拽图片到这里")}
    </label>
    {problems.map(({name,error},index)=><ToolError key={index}>{name ? name+': ' : ''}{t(error)}</ToolError>)}
    <ol className="wb-image-assets">{images.map(({id,file},index)=><li key={id} className="wb-image-row">
      <DraftImage locale={locale} key={file.name+file.lastModified+file.size} file={file} />
      <div className="wb-tool-stack"><strong>{file.name}</strong><div className="wb-flow-row">
        <button type="button" className="wb-secondary" disabled={disabled || index===0} onClick={()=>move(index,-1)}>{t("上移")}</button>
        <button type="button" className="wb-secondary" disabled={disabled || index===images.length-1} onClick={()=>move(index,1)}>{t("下移")}</button>
        <label className="wb-secondary wb-image-replace"><input className="wb-file-input" type="file" accept={imageTypes.join(',')}
          disabled={disabled} onChange={event=>choose(event,id)} />{t("替换")}</label>
        <button type="button" className="wb-secondary" disabled={disabled} onClick={()=>{
          if (window.confirm(t("删除「{}」？它会从预览移除，保存后该草稿将移除这张图片。", file.name))) onChange(images.filter(row=>row.id!==id));
        }}>{t("删除")}</button>
        <DraftImage locale={locale} file={file} download />
      </div></div>
    </li>)}</ol>
  </Panel>;
}

function PromotionPreview({locale,draft,channels}) {
  const t = workbenchCopy(locale);
  const [channel,setChannel] = useState(draft.channel);
  const images = draft.images ?? [];
  return <Panel title={t("分渠道图文预览")}>
    <div className="wb-flow-row wb-library-tabs" role="group" aria-label={t("预览渠道")}>
      {Object.entries(channels).map(([key,name])=><button key={key} className="wb-secondary" type="button"
        aria-pressed={channel===key} onClick={()=>setChannel(key)}>{key==='zhihu' ? t("知乎") : t(name)}</button>)}
    </div>
    <p className="wb-muted">{t("仅为排版模拟。公开前请检查文案和图片中的联系方式、客户资料、内部价格等敏感信息。")}</p>
    <article className="wb-channel-preview" data-channel={channel} aria-label={t("{}排版模拟",t(channels[channel]))}>
      {channel!=='copy_only' && images.length>0 && <div className="wb-channel-images">
        {images.map(({id,file})=><DraftImage locale={locale} key={id} file={file} />)}
      </div>}
      <div className="wb-channel-copy">
        {channel==='zhihu' && draft.topic && <h3>{draft.topic}</h3>}
        <p>{draft.body || t("编辑文案后在此预览。")}</p>
        {draft.tags && <small>{draft.tags}</small>}
      </div>
    </article>
  </Panel>;
}

// The existing check endpoint returns Chinese diagnostics with original copy excerpts.
const promotionDiagnostics = [
  [/^「(.+)」不在可引用的资料里，也不在白名单里$/, (text)=>`“${text}” is not in the approved references or allowlist.`],
  [/^「(.+)」出自资料 (.+)，但正文没写来源日期（应注明：(.+)）$/, (text,source,date)=>`“${text}” comes from ${source}. Add the source date: ${date}.`],
  [/^疑似写了(价格|库存数量|保证类说法)：「(.*)」$/, (category,text,t)=>`Possible ${t(category)} claim: “${text}”.`],
  [/^(.+) 正文 (\d+) 字符，超过上限 (\d+)，请删减（不会自动截断）$/, (channel,count,limit,t)=>`${t(channel)} copy has ${count} characters. Shorten it to ${limit}.`],
  [/^(.+) 话题标签 (\d+) 个，超过上限 (\d+)$/, (channel,count,limit,t)=>`${t(channel)} has ${count} hashtags. The limit is ${limit}.`],
  [/^(.+) 建议 (\d+) 字以内，现在 (\d+) 字$/, (channel,limit,count,t)=>`${t(channel)} recommends ${limit} characters or fewer. The copy has ${count}.`],
  [/^引用的资料编号不存在：(.+)$/, (ids)=>`Unknown reference IDs: ${ids}.`],
  [/^这不是 (.+) 的链接$/, (channel,t)=>`This is not a ${t(channel)} link.`],
];

function promotionMessage(message,locale,t) {
  if (locale!=='en') return message;
  for (const [pattern,translate] of promotionDiagnostics) {
    const match = message.match(pattern);
    if (match) return translate(...match.slice(1),t);
  }
  return t(message);
}

export function PromotionPage({locale,record,commit,market}) {
  const t = workbenchCopy(locale);
  const options = useOptions('promotion');
  const {run,busy,error,clearError} = useTool('promotion');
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
  const [undoTranslation,setUndoTranslation] = useState(null);
  const [translateNotice,setTranslateNotice] = useState('');
  const records = record.content ?? [];
  const archived = records.find(row=>row.id===draft.id)?.receipt;
  const disabled = busy || saving || uploading;
  const {id,topic,country,channel,language,body,tags} = draft;
  const toolDraft = {id,topic,country,channel,language,body,tags};
  function edit(next) { setDraft(next);setChecked(null);setBrief(null);setUndoTranslation(null);setTranslateNotice(''); }
  function change(event) { edit({...draft,[event.target.name]:event.target.value}); }
  function translateCopy() {
    if (!draft.body.trim() || disabled || archived) return;
    const before = {body:draft.body,tags:draft.tags};
    setTranslateNotice('');
    run({action:'translate',body:draft.body,tags:draft.tags,language:draft.language,channel:draft.channel},result=>{
      setUndoTranslation(before);
      setDraft(current=>({...current,body:result.body,tags:result.tags ?? current.tags}));
      setChecked(null);
      setTranslateNotice(t("已翻译为 {}，请核对后再发布。",result.language));
    });
  }
  async function save(receipt = null) {
    if (saving || uploading || archived) return;
    setSaving(true);
    try {
      return await commit(previous=>{
        const saved = previous.content ?? [];
        if (saved.find(row=>row.id===draft.id)?.receipt) throw new Error("该稿件已有发布登记，请另起一条。");
        return {...previous,content:[...saved.filter(row=>row.id!==draft.id),{...draft,receipt}]};
      },receipt ? '外部帖子链接已登记。' : '草稿已保存到此浏览器。');
    } finally { setSaving(false); }
  }
  return <>
    <Heading title={t("宣传获客")} description={t("编辑文案、管理图片素材并预览各渠道排版。")}>
      <button className="wb-secondary" disabled={disabled} onClick={()=>{const region=options?.markets.find(item=>item.name===market);
        const next=emptyPromotion();edit(region ? {...next,country:region.id} : next);setUrl('');clearError();}}>{t("新建稿件")}</button>
    </Heading>
    {options===null && <ToolError>{t("无法读取渠道配置，请刷新页面重试。")}</ToolError>}
    {options && !options.markets.some(item=>item.name===market) && <p className="wb-muted">{t("当前市场“{}”未收录在宣传资料中，请在稿件中明确选择适用市场。",marketLabel(market,locale))}</p>}
    {!options ? (options===undefined && <p role="status">{t("正在读取渠道配置…")}</p>) : <div className="wb-columns wb-tool-columns">
      <div className="wb-tool-stack">
        <Panel title={t("文案编辑与核验")}>
          <form className="wb-tool-stack" onSubmit={event=>{
            event.preventDefault();
            const action = event.nativeEvent.submitter?.value ?? 'check';
            run({...toolDraft,action},action==='brief' ? setBrief : setChecked);
          }}>
            <fieldset className="wb-tool-stack" disabled={disabled || Boolean(archived)}>
              <label>{t("内容主题")}<input required name="topic" maxLength={160} value={draft.topic} onChange={change} placeholder={t("例如：给越南采购商介绍便携式工作灯")} /></label>
              <div className="wb-two-fields">
                <label>{t("目的市场")}<select name="country" value={draft.country} onChange={change}>
                  {options.markets.map(row=><option key={row.id} value={row.id}>{marketLabel(row.name,locale)}</option>)}
                </select></label>
                <label>{t("渠道")}<select name="channel" value={draft.channel} onChange={change}>
                  {Object.entries(options.channels).map(([key,value])=><option key={key} value={key}>{t(value)}</option>)}
                </select></label>
              </div>
              <div>
                <label>{t("文案语言")}<select name="language" aria-describedby="wb-copy-language-help" value={draft.language} onChange={change}>
                  {['English','中文','Tiếng Việt','Español','Français','Português'].map(language=><option key={language}>{language}</option>)}
                </select></label>
                <small id="wb-copy-language-help" className="wb-field-help">{t("选择目标发布语言；可点击下方「翻译文案」按所选语言翻译。")}</small>
              </div>
              <label>{t("发布文案")}<textarea name="body" rows={6} maxLength={6000} value={draft.body} onChange={change} placeholder={t("在此编辑或粘贴准备发布的文案。")} /></label>
              <label>{t("话题标签")}<input name="tags" maxLength={400} value={draft.tags} onChange={change} placeholder={t("用空格隔开")} /></label>
              <div className="wb-flow-actions">
                <button className="wb-primary" value="check" disabled={!draft.body.trim()}>{t("核验文案")}</button>
                <button className="wb-secondary" type="button" disabled={!draft.body.trim()} onClick={translateCopy}>{t("翻译文案")}</button>
                {undoTranslation && <button className="wb-secondary" type="button" onClick={()=>{
                  setDraft(current=>({...current,...undoTranslation}));
                  setUndoTranslation(null);setChecked(null);setTranslateNotice('');
                }}>{t("撤销翻译")}</button>}
                <button className="wb-secondary" value="brief">{t("生成写作简报")}</button>
                <button className="wb-secondary" type="button" disabled={!draft.topic.trim()} onClick={()=>save()}>{t("保存草稿")}</button>
              </div>
            </fieldset>
          </form>
          {translateNotice && <p className="wb-feedback" role="status">{translateNotice}</p>}
          <ToolError>{promotionMessage(error,locale,t)}</ToolError>
          {archived && <p role="status">{t(archived.label)} · <a className="wb-link" href={archived.external_url} target="_blank" rel="noreferrer">{t("打开帖子 ↗")}</a></p>}
          {brief && <details open className="wb-tool-text"><summary>{t("写作简报与资料出处")}</summary><pre>{brief.text}</pre><CopyButton locale={locale} label={t("复制写作简报")} value={brief.text} /></details>}
          {checked && <div className="wb-tool-stack">
            <p className={checked.check.ok ? 'wb-feedback' : 'wb-feedback wb-error'} role="status">{checked.check.ok ? t("文案已通过核验。") : t("请先修正以下内容。")}</p>
            {[...checked.check.reasons,...checked.check.warnings].map((reason,index)=><p key={index}>{promotionMessage(reason,locale,t)}</p>)}
            {checked.copy.ok && <>
              <CopyButton locale={locale} label={t("复制核验后文案")} value={checked.copy.text} />
              {draft.channel!=='copy_only' && <form className="wb-tool-stack" onSubmit={event=>{
                event.preventDefault();
                run({...toolDraft,action:'record',url,digest:checked.card.digest},async receipt=>{if (await save(receipt)) setChecked(null);});
              }}>
                <label>{t("人工发布后的帖子链接")}<input type="url" required maxLength={500} value={url} onChange={event=>setUrl(event.target.value)} /></label>
                <button className="wb-secondary" disabled={disabled}>{t("登记帖子链接")}</button>
              </form>}
            </>}
          </div>}
        </Panel>
        <ImageAssets locale={locale} key={draft.id} images={draft.images ?? []} disabled={disabled || Boolean(archived)}
          onChange={images=>setDraft(current=>({...current,images}))} onUploadState={setUploading} />
        <Panel title={t("本浏览器稿件")}>
          {records.length ? <ul className="wb-tool-stack">{[...records].reverse().map(row=><li key={row.id}>
            <button className="wb-link" disabled={disabled} onClick={()=>{edit(row);setUrl('');}}>{row.topic}</button>
            <span className="wb-muted"> · {t(options.channels[row.channel])} · {t(row.receipt ? "有外部链接" : "草稿")}</span>
          </li>)}</ul> : <p className="wb-muted">{t("保存的草稿和人工发布链接将在这里显示。")}</p>}
        </Panel>
      </div>
      <div className="wb-tool-stack">
        <PromotionPreview locale={locale} key={`preview-${draft.id}-${draft.channel}`} draft={draft} channels={options.channels} />
        <Tracking locale={locale} key={`tracking-${draft.id}-${draft.channel}`} draft={draft} />
        <p className="wb-muted">{t("Instagram、TikTok 和知乎采用复制文案、在平台发布并登记链接的流程。")}</p>
      </div>
    </div>}
  </>;
}

function quoteIssue(issue,result,input) {
  switch (issue.code) {
    case 'unknown_item': return `The catalog has no match for “${input.query}”. Check the SKU.`;
    case 'ambiguous_item': return `“${input.query}” matches multiple products. Confirm the SKU with the buyer.`;
    case 'missing_quantity': return 'Ask the buyer for the quantity to determine the price tier.';
    case 'incoterm_unsupported': return 'Demo estimates use FOB. Confirm the details manually for other Incoterms.';
    case 'port_unsupported': return `The demo does not cover ${result.port}. Check the departure port manually.`;
    case 'currency_unsupported': return `The demo does not support ${input.currency}. Confirm pricing manually.`;
    case 'params_out_of_window': return 'The quote date is outside the demo data validity period.';
    case 'fx_unavailable': return `No exchange rate is available for ${input.currency}/CNY.`;
    case 'fx_pair_mismatch': return 'The available exchange rate is for a different currency pair.';
    case 'fx_future_dated': return `The exchange rate date, ${result.fx.as_of}, is after the quote date. Check the source.`;
    case 'fx_stale': return `The rate is ${result.fx.age_days} days old (limit: ${result.fx.max_age_days} days). Refresh the rate or confirm the risk to continue.`;
    case 'tiers_currency_missing': return `No ${input.currency} price tier is available for ${result.sku}. Confirm pricing manually.`;
    case 'below_moq': return `${result.quantity} units is below the minimum of ${result.moq}. Quote a sample order or use the minimum quantity.`;
    default: return issue.msg;
  }
}

function quoteForm(inquiry) {
  const fields = inquiry && !inquiry.sample ? inquiry.messages.at(-1)?.review?.fields : null;
  const knownMarket = inquiry && !inquiry.sample && inquiry.market!=='其他或待确认' ? inquiry.market : '';
  return {query:fields?.品类 ?? '', quantity:fields?.数量 ?? '',
    destination:fields?.目的国 || knownMarket, port:'', incoterm:fields?.贸易术语 ?? 'FOB', currency:'USD'};
}

function QuoteProductPicker({locale,query,items,onChange}) {
  const t = workbenchCopy(locale);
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
    <label>{t("商品款号或名称")}<input ref={input} name="query" required value={query} maxLength={180}
      placeholder={t("搜索 SKU 或商品名称")} onFocus={()=>setExpanded('filtered')}
      onChange={event=>{onChange(event.target.value);setExpanded('filtered');}} /></label>
    <button className="wb-secondary" type="button" aria-expanded={expanded==='all'} onClick={()=>setExpanded(expanded==='all' ? false : 'all')}>
      {expanded==='all' ? t("收起目录") : t("全部商品")}
    </button>
    {expanded && <div className="wb-product-results" aria-label={t("匹配商品")}>
      {matches.length ? matches.map(item=><button key={item.sku} type="button" aria-pressed={exact===item}
        onClick={()=>{onChange(item.sku);input.current.focus();setExpanded(false);}}><strong>{locale==='en' ? item.name_en : item.name}</strong><small>{item.sku}</small></button>)
        : <p className="wb-muted">{t("没有匹配商品，可调整关键词或展开完整目录。")}</p>}
    </div>}
  </div>;
}

function QuoteProductDetails({locale,item,options}) {
  const t = workbenchCopy(locale);
  return <dl className="wb-product-details" aria-label={t("演示商品参数")}>
    <div><dt>{t("规格")}</dt><dd>{t(item.spec)}</dd></div>
    <div><dt>MOQ</dt><dd>{item.moq.toLocaleString()} {t("件")}</dd></div>
    <div><dt>{t("数量阶梯价")}</dt><dd>{item.tiers.length ? item.tiers.map(({quantity,price})=>
      <span key={quantity}>{quantity.toLocaleString()} {t("件起 ·")} {options.tierCurrency} {price}{t("/件")}</span>)
      : t("当前演示汇率下暂无可展示价格")}</dd></div>
    <div><dt>{t("预计交期")}</dt><dd>{options.leadTime.map(([limit,days],index)=><span key={limit ?? 'last'}>
      {limit ? t("≤ {} 件", limit.toLocaleString()) : t("> {} 件", options.leadTime[index-1][0].toLocaleString())} · {days} {t("天")}
    </span>)}</dd></div>
    <div><dt>{t("演示数据日期")}</dt><dd>{options.scenario}</dd></div>
  </dl>;
}

export function QuotePage({locale,record,inquiry,onSelect,commit}) {
  const t = workbenchCopy(locale);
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
  const imported = quoteFields.filter(([,key])=>prefill[key]).map(([label,key])=>t(label)+' '+(key==='destination' ? marketLabel(prefill[key],locale) : prefill[key]));
  const missing = [...quoteFields,['起运港','port']].filter(([,key])=>!String(form[key]).trim()).map(([label])=>t(label));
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
        if (old.some(row=>row.reference.quote_id===result.reference.quote_id)) throw new Error("该报价版本已保存，请重新试算下一版。");
        return {...previous,quotations:[...old,entry]};
      },'演示报价已确认并保存。');
      if (next) setReceipt(entry);
    });
  }
  const result = preview?.result;
  return <>
    <Heading title={t("报价成交")} description={t("用演示商品、数量阶梯、FOB 起运港和带日期的汇率试算报价。")} />
    {caseId && <div className="wb-quote-prefill" role="status">
      <p>{imported.length ? t("已从 {} 带入 {}",caseId,new Intl.ListFormat(locale).format(imported))
        : t("已关联 {}，请补充报价条件。",caseId)}</p>
      {missing.length>0 && <p>{t("待补填：{}",new Intl.ListFormat(locale).format(missing))}{!form.port && t("（起运港留空时使用演示默认港）")}</p>}
    </div>}
    <p className="wb-tool-note">{t("演示目录和参数仅用于试算。报价单带演示标识，请勿作为真实商务报价。")}</p>
    {options===null && <ToolError>{t("无法读取演示商品目录，请刷新页面重试。")}</ToolError>}
    {!options ? (options===undefined && <p role="status">{t("正在读取演示目录…")}</p>) : <div className="wb-columns wb-tool-columns">
      <div className="wb-tool-stack">
        <Panel title={t("FOB 报价试算")}>
          <form className="wb-tool-stack" onSubmit={calculate}>
            <fieldset className="wb-tool-stack" disabled={busy}>
              <label>{t("关联询单")}<select value={caseId ?? ''} onChange={event=>{
                const item = cases.find(row=>row.id===event.target.value);
                setCaseId(item?.id ?? null);
                if (item) onSelect(item.id);
                setStandalone(newId('DEMO-'));edit(quoteForm(item));
              }}>
                <option value="">{t("独立演示报价")}</option>
                {cases.filter(row=>!row.sample).map(row=><option key={row.id} value={row.id}>{row.title} · {row.id}</option>)}
              </select></label>
              <QuoteProductPicker locale={locale} key={id} query={form.query} items={options.items} onChange={query=>edit({...form,query})} />
              {selectedProduct && <QuoteProductDetails locale={locale} item={selectedProduct} options={options} />}
              <div className="wb-two-fields">
                <label>{t("采购数量")}<input name="quantity" inputMode="numeric" type="number" min="1" max="10000000" step="1" value={form.quantity} onChange={change} /></label>
                <label>{t("报价币种")}<select name="currency" value={form.currency} onChange={change}>{options.currencies.map(value=><option key={value}>{value}</option>)}</select></label>
              </div>
              <div className="wb-two-fields">
                <label>{t("贸易术语")}<input required name="incoterm" maxLength={10} value={form.incoterm} onChange={change} /></label>
                <label>{t("起运港")}<select name="port" value={form.port} onChange={change}><option value="">{t("使用默认起运港")}</option>
                  {options.ports.map(value=><option key={value}>{value}</option>)}</select></label>
              </div>
              <label>{t("目的市场")}<input name="destination" maxLength={80} value={form.destination} onChange={change} /></label>
              <button className="wb-primary" disabled={busy}>{busy ? t("正在处理…") : t("试算演示报价")}</button>
            </fieldset>
          </form>
          <p className="wb-muted">{t("演示资料日期")} {options.scenario}</p>
          <ToolError>{t(error)}</ToolError>
        </Panel>
        <Panel title={t("已确认的演示报价")}>
          {saved.length ? <ul className="wb-tool-stack">{[...saved].reverse().map(row=><li key={row.reference.quote_id}>
            <button className="wb-link" disabled={busy} onClick={()=>{setPreview(null);setReceipt(row);}}>{row.reference.sku} · {row.reference.quote_id}</button>
            <span className="wb-muted"> · {formatTime(row.at,locale)}</span>
          </li>)}</ul> : <p className="wb-muted">{t("确认后会保存到当前浏览器。")}</p>}
        </Panel>
      </div>
      <Panel title={receipt ? t("演示报价单预览") : t("试算结果")}>
        {receipt ? <>
          <pre className="wb-tool-pre">{receipt.sheet}</pre><CopyButton locale={locale} label={t("复制演示报价单")} value={receipt.sheet} />
        </> : result ? <>
          {result.sku && <p><strong>{locale==='en' ? options.items.find(item=>item.sku===result.sku)?.name_en ?? result.name : result.name}</strong> · {result.sku}</p>}
          {result.unit_price!==null && <div className="wb-two-fields wb-quote-totals">
            <p>{t("单价")} <strong>{result.currency} {result.unit_price}</strong></p><p>{t("合计")} <strong>{result.currency} {result.total}</strong></p>
          </div>}
          {result.port && <p>{result.incoterm} {result.port}{result.port_defaulted && ' · 默认起运港'}</p>}
          {result.moq!==null && <p>{t("起订量")} {result.moq} {t("件")}{result.lead_time_days && t(" · 约 {} 天交期", result.lead_time_days)}</p>}
          {result.fx && <p className="wb-muted">{t("汇率")} {result.fx.display} · {result.fx.as_of} · {result.fx.source.name}</p>}
          {result.issues.map(issue=><p className="wb-tool-note" key={issue.code}>{locale==='en' ? quoteIssue(issue,result,preview.input) : issue.msg}</p>)}
          {result.moq_option && <button className="wb-secondary" onClick={()=>edit({...form,quantity:String(result.moq)})}>{t("按起订量填写")}</button>}
          {['draft','fx_stale'].includes(result.status) && <form className="wb-tool-stack" onSubmit={confirm}>
            {result.status==='fx_stale' && <label className="wb-tool-checkbox"><input type="checkbox" checked={acceptFx} onChange={event=>setAcceptFx(event.target.checked)} /> {t("我接受演示汇率已过时")}</label>}
            <label>{t("确认人")}<input required value={actor} maxLength={60} onChange={event=>setActor(event.target.value)} /></label>
            <button className="wb-primary" disabled={busy || (result.status==='fx_stale' && !acceptFx)}>{t("确认并生成演示报价单")}</button>
          </form>}
        </> : <p className="wb-muted">{t("选款并试算后查看单价、起订量和交期。")}</p>}
      </Panel>
    </div>}
  </>;
}
