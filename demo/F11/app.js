import {prepareInquiry} from '../F1/clean.js';
import {fieldValues} from '../F2/extract.js';
import {extractModelDetails, modelRequest} from '../F2/model-client.js';
import {grade} from '../F5/grade.js';
import {draft} from '../F6/draft.js';
import {allowed} from '../F7/guard.js';
import {inquiryLanguage} from '../F6/language.js';
import {recommend} from '../F8/experts.js';
import {domainSignal} from '../F13/domain.js';
import {recordFeedback, readFeedback, undoFeedback} from '../F14/feedback.js';
import {describeField, interfaceCopy} from './locale.js';
const get = id => document.getElementById(id);
const normal = 'This is our first order with you. We need 5,000 pcs, FOB Ningbo. Payment before shipment.';
const extended = 'This is our first order with you. We need 5,000 pcs, FOB Ningbo. We request 60-day payment terms after delivery.';
const t = interfaceCopy('zh');
const input = get('inquiry');
const announce = message => {get('status').textContent = message;};
let details, fields, result, version, review;
function reset() {
  review?.abort();
  get('results').hidden = true;
  get('status').textContent = '';
}
function fill(text) {
  input.value = text;
  reset();
  input.focus();
}
function add(parent, tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  parent.append(element);
  return element;
}
function showDraft() {
  const lang = get('lang').value;
  const text = draft(fields, result.hits, lang, version);
  get('draft').textContent = allowed(text, lang) ? text : '';
  get('retry').disabled = version >= 3;
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    get('status').textContent = '已复制';
  } catch {
    get('status').textContent = '无法访问剪贴板，请手动复制。';
  }
}
const cases = {sample:normal, change:extended, missing:'We need 800 pieces. Please send your FOB quotation.'};
function updateSelection(selected) {
  for (const id of Object.keys(cases)) get(id).setAttribute('aria-pressed', String(id === selected));
}
for (const [id, text] of Object.entries(cases)) {
  get(id).onclick = () => {
    fill(text);
    updateSelection(id);
    input.scrollIntoView({block:'nearest'});
  };
}
updateSelection();
input.oninput = () => {reset(); updateSelection();};
document.querySelector('form').onsubmit = async event => {
  event.preventDefault();
  reset();
  const {text:cleaned, domainSource} = prepareInquiry(input.value);
  if (cleaned.length < 20) {
    get('status').textContent = '清洗后的询盘正文至少需要 20 个字符。';
    return;
  }
  const controller = new AbortController();
  review = controller;
  announce(t.modelChecking);
  const extracted = await extractModelDetails(cleaned,modelRequest(controller.signal)).catch(()=>null);
  if (controller.signal.aborted) return;
  if (!extracted) {
    announce(t.modelFailed);
    return;
  }
  announce('');
  details = extracted.details;
  fields = fieldValues(details);
  result = grade(fields, domainSignal(domainSource), cleaned);
  get('lang').value = inquiryLanguage(cleaned) ?? 'zh';
  version = 0;
  get('level').textContent = t[result.level];
  get('level').className = result.level;
  get('fields').replaceChildren();
  for (const [name, detail] of Object.entries(details)) {
    add(get('fields'), 'dt', name);
    add(get('fields'), 'dd', describeField(name,detail,'zh',t));
  }
  get('hits').replaceChildren();
  for (const note of result.needsConfirmation) add(get('hits'),'p',note);
  for (const hit of result.hits) {
    const card = add(get('hits'), 'div', '');
    card.className = 'hit';
    add(card, 'strong', hit.signal);
    add(card, 'p', hit.reason);
    if (hit.action) add(card,'p','建议动作：'+hit.action);
    if (hit.context) add(card,'p','合作背景原句：'+hit.context);
    if (hit.businessReview==='pending') add(card,'p',t.pending);
    if (!hit.evidence) add(card, 'p', '暂无核验依据');
    for (const entry of hit.evidenceList ?? []) {
      const isArticle = entry.kind === 'article';
      const link = add(card, 'a', (isArticle ? '查看知乎原帖' : '查看知乎原回答')+' · '+entry.title);
      link.href = entry.url;
      link.target = '_blank';
      link.rel = 'noreferrer';
      add(card,'p',entry.author+' · 编辑于 '+entry.editedOn);
      if (!isArticle) add(card,'p',entry.summary);
    }
    const button = add(card, 'button', '反馈误报');
    let receipt;
    button.onclick = () => {
      try {
        if (receipt) {
          undoFeedback(receipt);
          receipt = undefined;
          button.textContent = '反馈误报';
          announce('已撤销误报反馈');
        } else {
          receipt = recordFeedback(hit.id);
          button.textContent = '撤销反馈';
          announce('误报已保存到此浏览器');
        }
      } catch {
        announce('反馈保存失败，请检查浏览器存储后重试。');
      }
    };

  }
  get('experts').replaceChildren();
  for (const expert of recommend(result.hits)) add(get('experts'),'a',expert.name).href = expert.url;
  showDraft();
  get('results').hidden = false;
  get('results').focus({preventScroll:true});
  get('results').scrollIntoView({block:'start'});
};
get('lang').onchange = showDraft;
get('retry').onclick = () => {version++; showDraft();};
get('copy').onclick = () => copy(get('draft').textContent);
get('summary').onclick = () => copy([t[result.level],...Object.entries(details).map(([key,detail])=>key+'：'+describeField(key,detail,'zh',t)),...result.needsConfirmation,...result.hits.map(hit=>hit.signal+'：'+hit.reason)].join('\n'));


get('export-feedback').onclick = () => {
  try {
    const entries = readFeedback();
    if (!entries.length) {
      announce('当前浏览器没有反馈记录。');
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(entries, null, 2)], {type:'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'kanshan-feedback.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce('已导出本机反馈。');
  } catch {
    announce('无法读取本机反馈。');
  }
};
