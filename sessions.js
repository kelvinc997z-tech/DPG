import {randomBytes,timingSafeEqual} from 'node:crypto'

export function sessions(key,check,json,accounts,merchantOrigin){
  const active=new Map(), attempts=new Map()
  const ttl=12*60*60
  const identify=value=>valid(value)?"legacy":accounts.identify(value)
  const valid=value=>{
    const given=Buffer.from(typeof value==='string'?value:'')
    const expected=Buffer.from(key)
    return given.length===expected.length&&timingSafeEqual(given,expected)
  }
  function inspect(req,res){
    const host=req.headers.host
    const secure=!!merchantOrigin||!!req.socket.encrypted
    // Require the configured TLS proxy host or a local loopback host. Never trust forwarded headers.
    check(merchantOrigin?host===new URL(merchantOrigin).host:/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host),403,'Invalid host')
    const origin=(secure?'https://':'http://')+host
    const id=req.headers.cookie?.match(/(?:^|;\s*)drack_sid=([a-f0-9]{64})(?:;|$)/)?.[1]
    const entry=active.get(id),authenticated=entry?.end>Date.now()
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
          const merchant=identify(token)
          check(merchant,401,'Unauthorized')
          return merchant
        }else{
          check(authenticated,401,'Unauthorized')
          if(req.method!=='GET')check(sameOrigin,403,'Invalid origin')
          return entry.merchant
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
        const peer=req.socket.remoteAddress+req.url
        const now=Date.now()
        const recent=(attempts.get(peer)||[]).filter(at=>now-at<60000)
        check(recent.length<5,429,'Try again in one minute')
        attempts.set(peer,[...recent,now])
        const data=await json(req)
        if(req.url==='/api/register/message')return accounts.challenge(null,data)
        if(req.url==='/api/register')return accounts.register(data)
        const merchant=identify(data.key)
        check(merchant,401,'Unauthorized')
        attempts.delete(peer)
        active.delete(id)
        for(const [token,{end}] of active)if(end<=Date.now())active.delete(token)
        const token=randomBytes(32).toString('hex')
        active.set(token,{merchant,end:Date.now()+ttl*1000})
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
      check(recent.filter(call=>call.id===id).length<6&&recent.length<30,429,'Try again in one minute')
      recent.push({id,at:now})
    }
  }
}
