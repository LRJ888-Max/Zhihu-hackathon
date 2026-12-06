import {useRef, useState} from 'react';
import {rules} from '../F3/rules.js';

const draftKey = 'inquiry-desk.community-question';
function readDraft() {
  try {
    const value = JSON.parse(localStorage.getItem(draftKey));
    return typeof value?.title==='string' && typeof value?.body==='string' ? value : null;
  } catch { return null; }
}

export default function AskCommunity({analysis,locale}) {
  const [saved,setSaved] = useState(readDraft);
  const [title,setTitle] = useState('');
  const [body,setBody] = useState('');
  const [editing,setEditing] = useState(false);
  const [notice,setNotice] = useState('');
  const titleInput = useRef(null);
  const en = locale==='en';
  function generate() {
    if (editing && (title || body) && !window.confirm(en ? 'Replace the current draft?' : '生成新草稿会替换当前编辑内容，继续吗？')) return;
    const rule = rules.find(item=>item.id===analysis.hits[0]?.id);
    setTitle(en ? 'How should I verify the terms of a trade inquiry?' : '外贸询盘中的交易条件，应该怎样核实？');
    setBody(rule ? (en
      ? `I would appreciate practical advice on this issue: ${rule.reasonEn}\n\nWhat should a seller verify, and what documents or steps are useful?`
      : `想请教有经验的知友：遇到以下情况时，卖方应该怎样核实？\n\n${rule.signalDescription}\n\n有哪些核查步骤或资料值得优先准备？`)
      : (en ? 'What should a seller verify before agreeing to the payment and delivery terms in a new trade inquiry?'
        : '收到新的外贸询盘后，在确认付款和交付条件前，卖方应该优先核实哪些信息？'));
    setNotice('');
    setEditing(true);
  }
  function openSaved() {
    const stored = readDraft();
    if (!stored) {
      setSaved(null);
      setNotice(en ? 'No saved draft was found in this browser.' : '本浏览器没有找到已保存的草稿。');
      return;
    }
    if (editing && (title || body) && (title!==stored.title || body!==stored.body) &&
        !window.confirm(en ? 'Replace the current draft with the saved draft?' : '打开已保存草稿会替换当前编辑内容，继续吗？')) return;
    setSaved(stored); setTitle(stored.title); setBody(stored.body); setEditing(true);
    setNotice(en ? 'Saved draft opened below.' : '已打开保存的草稿，请查看下方编辑框。');
    requestAnimationFrame(()=>titleInput.current?.focus({preventScroll:true}));
  }
  function save() {
    try {
      localStorage.setItem(draftKey, JSON.stringify({title:title.trim(),body:body.trim()}));
      setSaved({title:title.trim(),body:body.trim()});
      setNotice(en ? 'Saved in this browser.' : '已保存到本浏览器草稿箱。');
    } catch { setNotice(en ? 'Could not save the draft.' : '保存失败，请检查浏览器存储后重试。'); }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${title.trim()}\n\n${body.trim()}`);
      setNotice(en ? 'Copied. Paste it into Zhihu’s question editor.' : '已复制，请粘贴到知乎提问编辑框。');
    } catch {
      setNotice(en ? 'Copy failed. Select and copy the text manually.' : '复制失败，请选中文字手动复制。');
    }
  }
  return <details className="desk-ask-community">
    <summary>{en ? 'Ask the community' : '问问知友们'}</summary>
    <p>{en ? 'The generated draft uses general rule descriptions and omits the buyer’s message.' : '根据风险规则生成通用提问，不包含买家原文。'}</p>
    <button type="button" className="desk-button" onClick={generate}>{en ? 'Generate anonymized question' : '生成脱敏提问'}</button>
    {saved && <button type="button" className="desk-button ml-2" onClick={openSaved}>{en ? 'View saved draft' : '查看已保存草稿'}</button>}
    {notice && <p role="status">{notice}</p>}
    {editing && <div className="desk-community-form">
      <label>{en ? 'Question title' : '问题标题'}<input ref={titleInput} value={title} maxLength={200} onChange={event=>setTitle(event.target.value)} /></label>
      <label>{en ? 'Question details' : '问题补充说明'}<textarea value={body} rows={5} maxLength={5000} onChange={event=>setBody(event.target.value)} /></label>
      <p>{en ? 'Check edits for names, contacts, prices and confidential details. This draft is saved only in this browser.' : '编辑内容请自行检查姓名、联系方式、价格等敏感信息。草稿保存在本浏览器。'}</p>
      <div className="desk-community-actions"><button type="button" className="desk-button" disabled={!title.trim() || !body.trim()} onClick={copy}>{en ? 'Copy question' : '复制提问'}</button>
        <button type="button" className="desk-button" disabled={!title.trim() || !body.trim()} onClick={save}>{en ? 'Save draft' : '保存草稿'}</button></div>
    </div>}
  </details>;
}
