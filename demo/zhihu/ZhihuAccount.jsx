import {useEffect, useState} from 'react';

const base = '/mail-api/zhihu/oauth';
const errorKeys = {
  state:'zhihuLoginState',
  cancelled:'zhihuLoginCancelled',
  unavailable:'zhihuLoginFailed',
};

export default function ZhihuAccount({t}) {
  const [account, setAccount] = useState(undefined);
  const [notice] = useState(()=>errorKeys[new URLSearchParams(window.location.search).get('zhihu')]);

  useEffect(()=>{
    if (!notice) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('zhihu');
    window.history.replaceState(window.history.state, '', url);
  },[notice]);

  useEffect(()=>{
    const controller = new AbortController();
    fetch(base+'/status',{signal:controller.signal})
      .then(response=>response.ok ? response.json() : null)
      .then(result=>{if (!controller.signal.aborted) setAccount(result);})
      .catch(()=>{if (!controller.signal.aborted) setAccount(null);});
    return ()=>controller.abort();
  },[]);

  const user = account?.user;
  const callbackElsewhere = account?.origin && account.origin!==window.location.origin;
  const status = account===undefined ? t.zhihuLoginChecking
    : account===null ? t.zhihuLoginService
    : !account.configured ? t.zhihuLoginNotConfigured
    : callbackElsewhere ? t.zhihuLoginPublic : null;
  return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-2">
    <form method="post" action={base+(user ? '/logout' : '/login')} className="flex flex-wrap items-center gap-2">
      {user && <span className="text-sm break-all" title={t.zhihuAccount}>{user.name}</span>}
      <button type="submit" className="desk-button" disabled={!account?.configured || callbackElsewhere}
        aria-describedby={status ? 'zhihu-account-status' : undefined}>{user ? t.zhihuLogout : t.zhihuLogin}</button>
    </form>
    {status && <span id="zhihu-account-status" role="status" className="text-xs text-neutral-600">{status}</span>}
    {notice && <p role="status" className="text-xs text-amber-800">{t[notice]}</p>}
  </div>;
}
