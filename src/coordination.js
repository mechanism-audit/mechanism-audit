// Coldread-owned gateway client. Missing configuration, any network error, timeout,
// malformed response or denial means no sending. Never log tokens or addresses.
export function coordinationClient(env, fetcher = fetch) {
  // Test fixtures can inject a function, which is not a Worker binding type.
  if (typeof env.MAIL_COORDINATOR_TEST === 'function') return env.MAIL_COORDINATOR_TEST;
  let root;
  try {
    root=new URL(String(env.MAIL_COORDINATOR_URL || ''));
    if(root.protocol!=='https:' || root.username || root.password || root.port || root.search || root.hash || root.pathname!=='/' ||
      !/^coldcode-mail-coordinator\.[a-z0-9-]+\.workers\.dev$/.test(root.hostname)) return null;
  } catch { return null; }
  const token=String(env.MAIL_COORDINATOR_TOKEN || '');
  if(token.length<40 || token.length>200 || /[\r\n]/.test(token))return null;
  return async (operation, data) => {
    if(!['reserve','consume','suppress'].includes(operation))return false;
    const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),5000);
    try {
      const r=await fetcher(new URL(operation,root), {method:'POST',redirect:'error',signal:controller.signal,
        headers:{'authorization':'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(data)});
      if(!r.ok)return false;
      const v=await r.json();
      if(!v || v.ok!==true)return false;
      return operation==='suppress' ? true : v.authorized===true;
    } catch { return false; }
    finally { clearTimeout(timer); }
  };
}
