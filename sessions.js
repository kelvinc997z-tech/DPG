import {randomBytes,timingSafeEqual} from 'node:crypto'

export function sessions(key,check,json){
  const active=new Map(), attempts=new Map()
  const ttl=1800
  const valid=value=>{
    const given=Buffer.from(typeof value==='string'?value:'')
    const expected=Buffer.from(key)
    return given.length===expected.length&&timingSafeEqual(given,expected)
  }
  function inspect(req,res){
    const host=req.headers.host
    const secure=!!req.socket.encrypted
    // Only serve this development gateway on loopback. Never trust forwarded headers.
    check(/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host),403,'Invalid host')
    const origin=(secure?'https://':'http://')+host
    const id=req.headers.cookie?.match(/(?:^|;\s*)drack_sid=([a-f0-9]{64})(?:;|$)/)?.[1]
    const authenticated=(active.get(id)||0)>Date.now()
    const sameOrigin=req.headers.origin===origin
    if(req.headers.origin&&req.method==='POST')check(sameOrigin,403,'Invalid origin')
    function cookie(value,seconds){
      res.setHeader('Set-Cookie','drack_sid='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds+(secure?'; Secure':''))
    }
    return {
      authenticated,
      authorize(){
        if(req.headers.authorization){
          const token=req.headers.authorization.match(/^Bearer (.+)$/)?.[1]
          check(valid(token),401,'Unauthorized')
        }else{
          check(authenticated,401,'Unauthorized')
          if(req.method!=='GET')check(sameOrigin,403,'Invalid origin')
        }
      },
      async handle(){
        check(req.method==='POST',405,'Method not allowed')
        check(sameOrigin,403,'Invalid origin')
        if(req.url==='/api/logout'){
          active.delete(id)
          cookie('',0)
          return {ok:true}
        }
        const peer=req.socket.remoteAddress
        const now=Date.now()
        const recent=(attempts.get(peer)||[]).filter(at=>now-at<60000)
        check(recent.length<5,429,'Try again in one minute')
        attempts.set(peer,[...recent,now])
        const data=await json(req)
        check(valid(data.key),401,'Unauthorized')
        attempts.delete(peer)
        active.delete(id)
        for(const [token,end] of active)if(end<=Date.now())active.delete(token)
        const token=randomBytes(32).toString('hex')
        active.set(token,Date.now()+ttl*1000)
        cookie(token,ttl)
        return {ok:true}
      }
    }
  }
  return inspect
}

// Guard for the public checkout listener. It has no cookies and no credentials,
// so an invoice link is the only thing a caller can hold.
export function checkoutGuard(origin,check){
  const {host}=new URL(origin)
  let recent=[]
  return {
    inspect(req){
      check(req.headers.host===host,403,'Invalid host')
      if(req.method==='POST'&&req.headers.origin)check(req.headers.origin===origin,403,'Invalid origin')
    },
    // Verification calls an outside indexer or RPC. Clients share the proxy address
    // here, so the limit is per invoice, with a ceiling for the whole service.
    limit(id){
      const now=Date.now()
      recent=recent.filter(call=>now-call.at<60000)
      check(recent.filter(call=>call.id===id).length<12&&recent.length<120,429,'Try again in one minute')
      recent.push({id,at:now})
    }
  }
}
