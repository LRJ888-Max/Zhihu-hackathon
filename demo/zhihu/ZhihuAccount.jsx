import {useEffect, useState} from 'react';

const base = '/mail-api/zhihu/oauth';
const errorKeys = {
  state:'zhihuLoginState',
  cancelled:'zhihuLoginCancelled',
  unavailable:'zhihuLoginFailed',
};

export default function ZhihuAccount({t, account}) {
  const [notice] = useState(()=>errorKeys[new URLSearchParams(window.location.search).get('zhihu')]);

  useEffect(()=>{
    if (!notice) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('zhihu');
    window.history.replaceState(window.history.state, '', url);
  },[notice]);

  const user = account?.user;
  const callbackElsewhere = account?.origin && account.origin!==window.location.origin;
  const status = account===undefined ? t.zhihuLoginChecking
    : account===null ? t.zhihuLoginService
    : !account.configured ? t.zhihuLoginNotConfigured
    : callbackElsewhere ? t.zhihuLoginPublic : null;
  return <div className="wb-account">
    {!user && !status ? <form method="post" action={base+'/login'}>
      <button type="submit" className="wb-account-trigger wb-account-sign-in">{t.zhihuLogin}</button>
    </form> : <>
      <button type="button" className="wb-account-trigger" popoverTarget="wb-zhihu-menu">
        {user && <span className="wb-account-avatar" aria-hidden="true">{Array.from(user.name)[0]}</span>}
        <span className="wb-account-name">{user?.name ?? t.zhihuAccountLabel}</span>
        <span className="wb-account-chevron" aria-hidden="true" />
      </button>
      <div id="wb-zhihu-menu" popover="auto" className="wb-account-menu">
        <div className="wb-account-info">
          {user ? <><strong>{user.name}</strong><span>{t.zhihuAccount}</span></> : <span>{status}</span>}
        </div>
        {user && <form method="post" action={base+'/logout'}>
          <button type="submit">{t.zhihuLogout}</button>
        </form>}
      </div>
    </>}
    {notice && <p role="status" className="wb-account-notice">{t[notice]}</p>}
  </div>;
}
