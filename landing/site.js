const root=document.documentElement,$=id=>document.getElementById(id)
const systemDark=matchMedia('(prefers-color-scheme: dark)')
let lang
function remember(key,value){
  try{if(value===undefined)return localStorage.getItem(key);localStorage.setItem(key,value)}catch{}
}
function setLang(next){
  lang=root.lang=next
  document.title=lang==='en'?'DRACK Pay · Accept Kaspa payments':'DRACK Pay · Terima pembayaran Kaspa'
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
  for(const b of document.querySelectorAll('[data-lang]'))b.setAttribute('aria-pressed',String(b.dataset.lang===lang))
}

const isDark=()=>root.dataset.theme?root.dataset.theme==='dark':systemDark.matches
const drawTheme=()=>$('theme').setAttribute('aria-pressed',String(isDark()))
$('theme').onclick=()=>{
  root.dataset.theme=isDark()?'light':'dark'
  remember('theme',root.dataset.theme)
  drawTheme()
}
systemDark.addEventListener('change',drawTheme)

for(const b of document.querySelectorAll('[data-lang]'))b.onclick=()=>{setLang(b.dataset.lang);remember('lang',lang)}
const asked=new URLSearchParams(location.search).get('lang')
setLang(['id','en'].includes(asked)?asked:remember('lang')==='en'?'en':'id')
drawTheme()
