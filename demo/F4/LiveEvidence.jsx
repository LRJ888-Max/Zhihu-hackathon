import React from 'react';
import zhihuFavicon from './zhihu-favicon.ico';

export function ZhihuSourceIcon() {
  return <img src={zhihuFavicon} alt="" width={16} height={16} className="mt-0.5 shrink-0" />;
}

export async function lookupZhihu(ruleId) {
  const response = await fetch('/mail-api/zhihu/search', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ruleId}),
    signal:AbortSignal.timeout(10000)
  });
  const result = await response.json();
  if (typeof result?.status!=='string' || (result.status==='ok' &&
      (!response.ok || !Array.isArray(result.items) || !Number.isFinite(result.searchedAt)))) {
    throw new Error('Invalid Zhihu search response');
  }
  return result;
}

export function LiveEvidence({hit, result, search, t, locale}) {
  const status = result?.status;
  const language = locale==='en' ? 'en' : 'zh-CN';
  const localIds = new Set((hit.evidenceList ?? []).map(entry=>entry.kind+':'+entry.url.match(/\/(\d+)\/?$/)?.[1]));
  const entries = status==='ok'
    ? result.items.filter(entry=>!localIds.has(entry.kind+':'+entry.contentId)).slice(0,2)
    : [];
  const message = status==='ok'
    ? entries.length ? t.zhihuFound.replace('{n}',entries.length) : t.zhihuEmpty
    : status && (t['zhihu_'+status] ?? t.zhihu_unavailable);
  return <section className="mt-3 border-t border-neutral-200 pt-2 text-sm" aria-busy={status==='loading'}>
    <button type="button" className="desk-button" disabled={status==='loading'} onClick={search}>
      {status==='ok' ? t.refreshZhihu : t.searchZhihu}
    </button>
    {message && <p role="status" className="mt-2 text-xs text-neutral-600">
      {message}{status==='ok' && ' · '+new Date(result.searchedAt*1000).toLocaleString(language)}
    </p>}
    {entries.length>0 && <ul className="mt-2 grid gap-2">
      {entries.map(entry=><li key={entry.kind+':'+entry.contentId} className="rounded-md border border-neutral-200 p-2">
        <a href={entry.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-start gap-1.5 font-medium underline">
          <ZhihuSourceIcon />
          <span className="min-w-0 break-words">{entry.title} ↗</span>
        </a>
        <p className="mt-1 break-words text-xs text-neutral-600">
          {[entry.author, entry.editedAt && new Date(entry.editedAt*1000).toLocaleDateString(language)].filter(Boolean).join(' · ')}
        </p>
        {entry.summary && <p className="mt-1 line-clamp-4 break-words text-xs text-neutral-700">{entry.summary}</p>}
      </li>)}
    </ul>}
  </section>;
}
