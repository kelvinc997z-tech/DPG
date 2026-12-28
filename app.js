const $=id=>document.getElementById(id), dialog=document.querySelector('dialog')
const assets={USDT:['Tether','assets/usdt.svg',1],USDC:['USD Coin','assets/usdc.svg',1],QRIS:['Rupiah','',1]}
const names=['Studio Nusa','Atlas Digital','Kopi Senja','Luna Creative','Pixel Labs','Forma Studio','Orbit Media']
const rates={USD:1,EUR:.9,SGD:1.3,IDR:16000}
let en=localStorage.language==='en',page=0,hidden=false,currency,rows,filtered
const t=(a,b)=>en?b:a, locale=()=>en?'en-US':'id-ID'
const money=n=>hidden?'••••••':n.toLocaleString(locale(),{style:'currency',currency,minimumFractionDigits:0,maximumFractionDigits:currency==='IDR'?0:2})
const date=d=>new Date(d).toLocaleDateString(locale(),{day:'numeric',month:'short'})
const safe=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const statusText=s=>t(['Berhasil','Menunggu','Dibatalkan'][s],['Paid','Pending','Canceled'][s])
const badge=s=>`<span class="badge ${['success','pending',''][s]}">${statusText(s)}</span>`
const icon=a=>a==='QRIS'?'<b>Rp</b>':`<img src="${assets[a][1]}" alt="${a}">`
const quantity=r=>hidden?'••••':r.a==='QRIS'?'QRIS':(r.n/rates[currency]/assets[r.a][2]).toLocaleString(locale(),{maximumFractionDigits:8})+' '+r.a
function save(){localStorage['drackStableDemo'+currency]=JSON.stringify(rows)}
function load(){
 currency=$('market').value
 localStorage.market=currency
 rows=JSON.parse(localStorage['drackStableDemo'+currency]||'null')
 if(!rows){
 rows=Array.from({length:120},(_,i)=>{
 let d=Math.floor(i/4),a=currency==='IDR'?'QRIS':['USDT','USDC','USDT'][i%3]
 let time=new Date();time.setDate(time.getDate()-d)
 return {id:'INV-'+(1084-i),name:names[i%7],a,time:+time,n:Math.round(rates[currency]*(1.65-d/30+.38*Math.sin(d*1.55)+.3*Math.cos(d*2.8))*[325,175,220,120,85,250,180][i%7]),s:i%11===1?1:i%17===7?2:0}
 });save()}
 navigate(0)
}
function navigate(n){
 page=n;$('search').value='';$('status').selectedIndex=0;render()
}
function render(){
 document.documentElement.lang=en?'en':'id'
 document.title='DRACK Pay · '+t('Simulasi','Sandbox')
 const titles=t(['Beranda','Transaksi','Tagihan'],['Overview','Transactions','Invoices'])
 document.querySelectorAll('nav button').forEach((b,i)=>{b.lastChild.data=titles[i];b.classList.toggle('active',i===page)})
 document.querySelector('h1').textContent=titles[page]
 $('lang').textContent=t('EN','ID')
 $('info').textContent='●  '+t('Simulasi','Sandbox')
 $('create').lastChild.data=t('Buat tagihan','New invoice')
 $('all').firstChild.data=t('Lihat semua','View all')
 $('dashboard').hidden=$('all').hidden=!!page
 $('filters').hidden=!page
 $('heading').textContent=[t('Transaksi terbaru','Recent transactions'),t('Semua transaksi','All transactions'),t('Menunggu pembayaran','Awaiting payment')][page]
 $('search').placeholder=t('Cari nama atau ID','Search name or ID')
 $('status').hidden=page===2
 Array.from($('status').options).forEach((o,i)=>o.textContent=i?statusText(i-1):t('Semua status','All statuses'))
 document.querySelector('footer').textContent=t('Simulasi lokal · Data contoh · Tanpa transfer dana','Local sandbox · Sample data · No funds transferred')
 if(!page)chart()
 list()
}
function chart(){
 const days=+$('period').value,dates=Array.from({length:days},(_,i)=>{let d=new Date();d.setDate(d.getDate()+i-days+1);return d})
 const key=d=>new Date(d).toDateString(),keys=dates.map(key)
 const paid=rows.filter(r=>!r.s&&keys.includes(key(r.time)))
 const sum=rs=>rs.reduce((n,r)=>n+r.n,0),total=sum(paid)
 $('period').parentNode.firstChild.data=t('Total pembayaran','Payment volume')
 for(let o of $('period').options)o.textContent=t(o.value+' hari terakhir','Last '+o.value+' days')
 $('volume').textContent=money(total)
 $('summary').textContent=paid.length+t(' transaksi berhasil',' successful transactions')
 document.querySelector('section h2').textContent=t('Volume per metode','Volume by method')
 let methods=currency==='IDR'?['QRIS']:Object.keys(assets).slice(0,2)
 $('coins').innerHTML=methods.map(a=>[a,sum(paid.filter(r=>r.a===a))]).sort((a,b)=>b[1]-a[1]).map(([a,n])=>`<div class="coin">${icon(a)}<div><b>${a}</b><small>${assets[a][0]}</small></div><div class="right"><b>${money(n)}</b><small>${total?(100*n/total).toFixed(1):0}%</small></div></div>`).join('')+(currency==='IDR'?'<p>'+t('Simulasi pembayaran domestik menggunakan rupiah melalui QRIS.','Domestic payments are simulated in rupiah via QRIS.')+'</p>':'')
 let values=keys.map(k=>sum(paid.filter(r=>key(r.time)===k))),max=Math.max(...values,1)
 $("plot").labels=values.map((v,i)=>date(dates[i])+" · "+money(v))
 let x=i=>600*i/(days-1),y=i=>137-126*values[i]/max
 let path='M0 '+y(0)
 for(let i=1;i<days;i++)path+=' C'+x(i-.55)+' '+y(i-1)+' '+x(i-.45)+' '+y(i)+' '+x(i)+' '+y(i)
 $('plot').innerHTML=`<svg viewBox="0 0 600 140" preserveAspectRatio="none"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#bdf7c6" stop-opacity=".32"/><stop offset="1" stop-color="#bdf7c6" stop-opacity="0"/></linearGradient></defs><path d="M0 20H600M0 75H600M0 130H600" stroke="#ffffff20" stroke-dasharray="4 5"/><path d="${path} V140H0Z" fill="url(#g)"/><path d="${path}" stroke="#bdf7c6" fill="none" stroke-width="3" vector-effect="non-scaling-stroke"/><circle cx="600" cy="${y(days-1)}" r="4" fill="#bdf7c6"/></svg><output hidden></output>`
 $('dates').innerHTML=Array.from({length:5},(_,i)=>'<span>'+date(dates[Math.round(i*(days-1)/4)])+'</span>').join('')
}
$('plot').onpointermove=e=>{
 const box=$('plot').getBoundingClientRect(),i=Math.max(0,Math.min(1,(e.clientX-box.left)/box.width))
 const out=document.querySelector('output')
 out.hidden=false;out.style.left=Math.min(i*box.width,box.width-150)+'px'
 out.textContent=$('plot').labels[Math.round(i*($('plot').labels.length-1))]
}
$('plot').onpointerleave=()=>document.querySelector('output').hidden=true
function list(){
 const q=$('search').value.toLowerCase(),s=$('status').selectedIndex
 filtered=rows.filter(r=>(page!==2||r.s===1)&&(!s||r.s===s-1)&&(r.name+r.id+r.a).toLowerCase().includes(q))
 $('rows').innerHTML=filtered.slice(0,page?undefined:5).map((r,i)=>`<button class="row" data-index="${i}">${icon(r.a)}<span>${safe(r.name)}<small>${r.id}</small></span><span>${r.a}<small>${date(r.time)}</small></span>${badge(r.s)}<span class="right">${money(r.n)}<small>${quantity(r)}</small></span><i data-i="caret-right"></i></button>`).join('')||'<p>'+t('Tidak ada hasil','No results')+'</p>'
}
function modal(title,html){
 $('caption').textContent=title;$('body').innerHTML=html;dialog.showModal()
}
function detail(r){
 modal(r.id,`<div class="flex">${safe(r.name)} ${badge(r.s)}</div><h2>${money(r.n)}</h2><div class="flex">${icon(r.a)} ${quantity(r)}</div><p>${t('Simulasi dengan kurs contoh. Jangan kirim dana.','Simulation with sample rates. Do not send funds.')}</p>${r.s===1?`<div class="flex"><button id="cancel">${t('Batalkan','Cancel invoice')}</button><button class="primary" id="pay">${t('Simulasi lunas','Simulate payment')}</button></div>`:''}`)
 if(r.s===1)for(let id of ['pay','cancel'])$(id).onclick=()=>{r.s=id==='pay'?0:2;r.time=Date.now();rows=[r,...rows.filter(v=>v!==r)];save();dialog.close();render()}
}
$('rows').onclick=e=>{let b=e.target.closest('button');if(b)detail(filtered[b.dataset.index])}
$('create').onclick=()=>{
 modal(t('Buat tagihan','New invoice'),`<form><label>${t('Nama pelanggan','Customer name')}<input required maxlength="48" pattern=".*\\S.*" id="customer"></label><label>${t('Nominal','Amount')} (${currency})<input type="number" step="${currency==='IDR'?1:0.01}" min="1" max="1000000000" required id="amount"></label><label>${t('Metode','Method')}<select id="asset">${(currency==='IDR'?['QRIS']:Object.keys(assets).slice(0,2)).map(a=>'<option>'+a+'</option>').join('')}</select></label><small>${t('Hanya simulasi lokal','Local simulation only')}</small><button class="primary">${t('Buat tagihan','Create invoice')}</button></form>`)
 document.querySelector('form').onsubmit=e=>{e.preventDefault();hidden=false;$('hide').innerHTML='<i data-i="eye"></i>';let r={id:'INV-'+(965+rows.length),name:$('customer').value.trim(),n:+$('amount').value,a:$('asset').value,time:Date.now(),s:1};rows.unshift(r);save();dialog.close();navigate(2);detail(r)}
}
$('info').onclick=()=>modal(t('Mode simulasi','Sandbox mode'),'<p>'+t('Data contoh tersimpan terpisah per mata uang di browser ini. Kurs bersifat ilustratif. Tidak ada koneksi ke blockchain, bank, atau QRIS.','Each currency has separate sample data in this browser. Rates are illustrative. No blockchain, bank or QRIS connection.')+'</p>')
$('export').onclick=()=>{
 let a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([['ID,Date,Currency,Amount,Method,Status',...filtered.map(r=>[r.id,new Date(r.time).toISOString(),currency,r.n,r.a,statusText(r.s)].join(','))].join('\n')],{type:'text/csv'}))
 a.download='DRACK-demo-'+currency+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
$('theme').onclick=()=>{let dark=document.body.classList.toggle('dark');$('theme').innerHTML=dark?'<i data-i="sun"></i>':'<i data-i="moon"></i>'}
$('hide').onclick=()=>{hidden=!hidden;$('hide').innerHTML=hidden?'<i data-i="eye-slash"></i>':'<i data-i="eye"></i>';render()}
$('lang').onclick=()=>{en=!en;localStorage.language=en?'en':'id';render()}
$('all').onclick=()=>navigate(1)
document.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>navigate(i))
$('period').onchange=chart;$('market').onchange=load;$('search').oninput=$('status').onchange=list
$('market').value=localStorage.market||'USD';load()
if(location.pathname==='/demo') $('gatewayLink').hidden=false
if(location.pathname==='/demo'){
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
 window.addEventListener('focus',async()=>{
   const res=await fetch('/dashboard',{method:'HEAD',redirect:'manual'})
   if(!res.ok)location.replace('/login')
 })
}
$('closeDialog').onclick=()=>dialog.close()
