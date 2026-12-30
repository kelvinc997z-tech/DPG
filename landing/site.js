const root=document.documentElement,$=id=>document.getElementById(id)
const systemDark=matchMedia('(prefers-color-scheme: dark)')
let lang
function remember(key,value){
  try{if(value===undefined)return localStorage.getItem(key);localStorage.setItem(key,value)}catch{}
}
function updateLandingTitle(){
  if(!root.dataset.audience)return
  const business=root.dataset.audience==='business'
  const name=business
    ? (lang==='en'?'Accept crypto payments':'Terima pembayaran kripto')
    : (lang==='en'?'Explore crypto':'Jelajahi kripto')
  document.title='DRACK Pay · '+name
}
function setLang(next){
  lang=root.lang=next
  updateLandingTitle()
  for(const e of document.querySelectorAll('[data-en]')){
    e.dataset.id??=e.textContent
    e.textContent=e.dataset[lang]
  }
  for(const e of document.querySelectorAll('[data-en-label]')){
    e.dataset.idLabel??=e.getAttribute('aria-label')
    e.setAttribute('aria-label',e.dataset[lang+'Label'])
  }
  for(const e of document.querySelectorAll('[data-en-th]')){
    e.dataset.idTh??=e.dataset.th
    e.dataset.th=e.dataset[lang+'Th']
  }
  if(!$('start'))document.title=document.querySelector('main h1').textContent+' · DRACK Pay'
  for(const b of document.querySelectorAll('[data-lang]'))b.setAttribute('aria-pressed',String(b.dataset.lang===lang))
}

const isDark=()=>root.dataset.theme?root.dataset.theme==='dark':systemDark.matches
const drawTheme=()=>$('theme').setAttribute('aria-pressed',String(isDark()))
if($('theme'))$('theme').onclick=()=>{
  root.dataset.theme=isDark()?'light':'dark'
  remember('theme',root.dataset.theme)
  drawTheme()
}
if($('theme'))systemDark.addEventListener('change',drawTheme)

for(const b of document.querySelectorAll('[data-lang]'))b.onclick=()=>{setLang(b.dataset.lang);remember('lang',lang)}
const asked=new URLSearchParams(location.search).get('lang')
setLang(['id','en'].includes(asked)?asked:remember('lang')==='en'?'en':'id')
if($('theme'))drawTheme()

const topMenus=[...document.querySelectorAll('.head-menu')]
const audienceChoices=[...document.querySelectorAll('[data-audience-choice]')]
function setAudience(audience){
  if(!audienceChoices.length)return
  root.dataset.audience=audience
  for(const choice of audienceChoices)choice.setAttribute('aria-pressed',String(choice.dataset.audienceChoice===audience))
  for(const menu of topMenus)menu.open=false
  updateLandingTitle()
}
for(const choice of audienceChoices)choice.addEventListener('click',()=>setAudience(choice.dataset.audienceChoice))
function showLinkedMenu(){
  const linked=topMenus.find(menu=>'#'+menu.id===location.hash)
  if(linked){
    const audience=linked.closest('[data-audience-content]')?.dataset.audienceContent
    if(audience && root.dataset.audience!==audience)setAudience(audience)
    linked.open=true
  }
}
for(const menu of topMenus){
  menu.addEventListener('click',event=>{
    if(event.target.closest('a'))menu.open=false
  })
}
if(topMenus.length){
  document.addEventListener('click',event=>{
    for(const menu of topMenus)if(!menu.contains(event.target))menu.open=false
  })
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return
    const open=topMenus.find(menu=>menu.open)
    if(open){
      open.open=false
      open.querySelector('summary').focus()
    }
  })
  addEventListener('hashchange',showLinkedMenu)
  showLinkedMenu()
}

const ribbon=document.querySelector('.ribbon')
if(ribbon){
  const brands=[...ribbon.children]
  const distance=brands.reduce((total,item)=>total+item.offsetWidth,0) || 420*brands.length
  ribbon.style.setProperty("--distance", -distance+"px")
  ribbon.style.animationDuration=distance/45+"s"
  for(let i=0;i<Math.ceil(Math.max(screen.width,innerWidth)/distance)+1;i++){
    for(const brand of brands){
      const copy=brand.cloneNode(true)
      copy.setAttribute('aria-hidden','true')
      copy.querySelectorAll('a').forEach(link=>link.tabIndex=-1)
      ribbon.append(copy)
    }
  }
  ribbon.classList.add('loop')
  $('pause-ribbon').onclick=event=>{
    const paused=$('drack-wallet').classList.toggle('paused')
    event.currentTarget.setAttribute('aria-pressed',String(paused))
  }
}

if($('pasar')){
  const coin=$('coin'),side=$('direction'),quantity=$('quantity')
  const keys={btc:'XXBTZUSD',doge:'XDGUSD',xrp:'XXRPZUSD',eth:'XETHZUSD',ada:'ADAUSD',ltc:'XLTCZUSD',pol:'POLUSD',avax:'AVAXUSD',link:'LINKUSD',sol:'SOLUSD',bnb:'BNBUSD',bch:'BCHUSD'}
  const symbols=Object.keys(keys)
  let tick={},updated=0,loading=false
  const renderTrade=()=>{
    const symbol=coin.value,buy=side.value==='buy',en=lang==='en'
    const fmt=n=>new Intl.NumberFormat(en?'en-US':'id-ID',{maximumSignificantDigits:9}).format(n)
    const price=(asset,ask)=>Number(tick[keys[asset]]?.[ask?'a':'b']?.[0])
    const rate=price(symbol,buy),value=quantity.value.trim().replace(',','.')
    const valid=/^\d+(\.\d+)?$/.test(value)&&Number(value)>0
    const available=Number.isFinite(rate)&&rate>0
    const result=buy?Number(value)/rate:Number(value)*rate
    $('denom').textContent=buy?'USD':symbol.toUpperCase()
    $('quote').textContent=!valid?(en?'Enter a positive amount':'Masukkan nominal positif'):available?'≈ '+fmt(result)+' '+(buy?symbol.toUpperCase():'USD'):'—'
    $('quote-time').textContent=available?'1 '+symbol.toUpperCase()+' ≈ '+fmt(rate)+' USD · Kraken · '+new Date(updated).toLocaleTimeString(en?'en-GB':'id-ID'):loading?(en?'Loading rates…':'Memuat harga…'):(en?'No quote. Check prices on Kraken.':'Harga tidak tersedia. Periksa di Kraken.')
    $('exchange').href='https://pro.kraken.com/app/trade/'+symbol+'-usd'
    $('exchange').textContent=(buy?(en?'Buy ':'Beli '):(en?'Sell ':'Jual '))+symbol.toUpperCase()+(en?' on Kraken Pro ↗':' di Kraken Pro ↗')
    for(const node of document.querySelectorAll('[data-price]')){
      const v=price(node.dataset.price,buy)
      node.textContent=Number.isFinite(v)&&v>0?fmt(v)+' USD':'— USD'
    }
  }
  async function refreshPrices(){
    if(loading||document.hidden)return
    loading=true
    renderTrade()
    try{
      const r=await fetch('https://api.kraken.com/0/public/Ticker?pair='+symbols.map(s=>s.toUpperCase()+'USD').join(','),{cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(9000)})
      const response=await r.json()
      if(!r.ok||response.error?.length||!response.result)throw Error()
      tick=response.result
      updated=Date.now()
    }catch{tick={}}
    finally{loading=false;renderTrade()}
  }
  function chooseSide(value){
    if(side.value!==value)side.value=value
    quantity.value=value==='buy'?'100':'1'
    renderTrade()
  }
  function linkedAsset(){
    const id=location.hash.slice(1)
    if(symbols.includes(id)){
      coin.value=id
      renderTrade()
      $('pasar').scrollIntoView()
    }else if(id==='jual')chooseSide('sell')
  }
  coin.onchange=quantity.oninput=renderTrade
  side.onchange=()=>chooseSide(side.value)
  for(const a of document.querySelectorAll('[data-select]'))a.onclick=()=>{coin.value=a.dataset.select;renderTrade()}
  for(const a of document.querySelectorAll('[data-side]'))a.onclick=()=>chooseSide(a.dataset.side)
  for(const b of document.querySelectorAll('[data-lang]'))b.addEventListener('click',renderTrade)
  addEventListener('hashchange',linkedAsset)
  addEventListener('load',linkedAsset)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){tick={};refreshPrices()}})
  setInterval(refreshPrices,30000)
  refreshPrices()
}
