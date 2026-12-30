import {consentVersion,countries,fields,steps,declines} from './verification-spec.js'

const text=(tag,content,css='')=>{
  const n=document.createElement(tag)
  if(css)n.className=css
  if(content)n.textContent=content
  return n
}
function group(css,...nodes){
  const div=text('div','',css)
  div.append(...nodes.filter(Boolean))
  return div
}
const choice=(name,title,items,value='')=>{
  const select=text('select')
  select.name=name
  select.required=true
  if(title)select.add(new Option(title,''))
  for(const [key,label] of items)select.add(new Option(label,key))
  select.value=value
  return select
}
function field(title,input){
  const label=text('label',title)
  label.append(input)
  return label
}
function checkBox(name,label,required=true){
  const input=text('input')
  input.type='checkbox'
  input.name=name
  input.required=required
  const wrap=text('label','','id-check')
  wrap.append(input,text('span',label))
  return wrap
}
function button(title,click,primary=false){
  const b=text('button',title,primary?'id-main':'')
  b.type=click?'button':'submit'
  if(click)b.onclick=click
  return b
}
function link(url,title){
  const a=text('a',title)
  a.href=url
  a.target='_blank'
  a.rel='noopener noreferrer'
  return a
}
function form(save,...children){
  const f=text('form'),error=text('p','','id-error')
  f.autocomplete='off'
  error.setAttribute('role','alert')
  f.append(...children,error)
  f.oninput=()=>{error.textContent=''}
  f.onsubmit=async e=>{
    e.preventDefault()
    if(f.ariaBusy==='true')return
    f.ariaBusy='true'
    const values=Object.fromEntries(new FormData(f))
    const controls=f.querySelectorAll('button,select,input')
    for(const el of controls)el.disabled=true
    error.textContent=''
    try{await save(values)}catch(err){error.textContent=err.message}
    finally{
      for(const el of controls)el.disabled=false
      f.ariaBusy='false'
    }
  }
  return f
}
const closed=r=>['rejected','cancelled'].includes(r.status)
const corrections=item=>item?.reasons??[item?.reason]
function labels(en){
  const language=en?'en':'id'
  const t=(a,b)=>en?b:a
  const label=pair=>pair[en?1:0]
  const countryNames=new Intl.DisplayNames([language],{type:'region'})
  const countryList=countries.map(k=>[k,countryNames.of(k)]).sort((a,b)=>a[1].localeCompare(b[1],language))
  const time=at=>new Date(at).toLocaleString(language,{dateStyle:'medium',timeStyle:'short'})
  const statuses={
    pending:t('Diajukan','Submitted'),review:t('Sedang ditinjau','In review'),
    needs_info:t('Perlu perbaikan','Changes requested'),ready:t('Data lengkap','Details complete'),
    referral:t('Lanjut ke mitra','Referred to partner'),rejected:t('Ditolak','Declined'),cancelled:t('Dibatalkan','Withdrawn')
  }
  const options=spec=>spec===countries?countryList:Object.entries(spec).map(([k,v])=>[k,label(v)])
  function facts(service,profile){
    const dl=text('dl','','id-facts')
    for(const [key,name,spec] of fields(service)){
      const raw=profile[key]
      if(!raw)continue
      const value=spec?options(spec).find(([k])=>k===raw)?.[1]:raw
      dl.append(group('',text('dt',label(name)),text('dd',value||'—')))
    }
    return dl
  }
  function explanation(service,h){
    if(h.status==='rejected'&&declines[h.reason])return label(declines[h.reason])
    const names=keys=>fields(service).filter(([key])=>keys.includes(key)).map(([,title])=>label(title)).join(', ')
    if(h.changed)return h.changed.length?t('Kolom yang diubah','Updated fields')+' · '+names(h.changed):
      t('Dikirim ulang tanpa perubahan','Resubmitted without changes')
    const requested=names(corrections(h))
    if(h.status==='needs_info'&&requested)return t('Periksa kembali','Please review')+' · '+requested
    return ''
  }
  function history(r){
    const details=text('details'),summary=text('summary',t('Riwayat pengajuan','Application history'))
    details.append(summary)
    for(const item of [...r.history].reverse()){
      details.append(group('id-log',text('span',time(item.at)),text('span',[statuses[item.status]||item.status,explanation(r.service,item)].filter(Boolean).join(' · '))))
    }
    return details
  }
  const badge=status=>text('span',statuses[status],'id-state '+status)
  return {t,label,options,time,facts,history,statuses,badge,explanation}
}

export function merchantPanel(items,en,send,focus){
  const {t,label,options,time,facts,history,badge,explanation}=labels(en)
  const titles={KYC:t('Individu','Individual'),KYB:t('Badan usaha','Business')}
  const panel=group('id-panel')
  const privacy=()=>link('https://drackpay.online/privacy#verification',t('Kebijakan Privasi ↗','Privacy policy ↗'))
  const purpose=t('DRACK Pay memeriksa kelengkapan data. Verifikasi dokumen oleh mitra belum tersedia.',
    'DRACK Pay reviews your details for completeness. Document checks by a partner are not yet available.')
  function display(...nodes){
    panel.replaceChildren(...nodes)
    const title=panel.querySelector('h2')
    if(title){title.tabIndex=-1;title.focus()}
  }
  function fill(service,row,initial=row?.profile||{}){
    const fix=corrections(row?.history.at(-1))
    const inputs=fields(service).map(([key,name,spec])=>{
      const title=label(name)+(fix.includes(key)?t(' · Perlu perbaikan',' · Update required'):'')
      if(spec)return field(title,choice(key,t('Pilih','Select'),options(spec),initial[key]))
      const input=text('input')
      input.name=key
      input.maxLength=80
      input.required=true
      input.value=initial[key]||''
      return field(title,input)
    })
    const submit=form(values=>preview(service,row,values),group('id-fields',...inputs),
      group('id-actions',button(t('Tinjau data','Review details'),null,true),button(t('Kembali','Back'),home)))
    display(group('id-card',text('h2',titles[service]+' · '+service),
      text('p',t('Jangan masukkan nomor identitas, nomor rekening, atau data kartu.','Do not enter ID numbers, bank account numbers or card details.')),
      row&&text('strong',row.legacy?t('Lengkapi pengajuan sebelumnya.','Complete your previous application.'):explanation(service,row.history.at(-1))),submit))
  }
  function preview(service,row,values){
    const declaration=service==='KYC'?
      t('Saya mengajukan untuk diri sendiri dan data saya benar.','I am applying for myself and my information is accurate.'):
      t('Saya berwenang mewakili badan usaha ini. Informasi usaha dan kepemilikan sudah benar.','I am authorized to represent this business. The business and ownership information is accurate.')
    const confirmForm=form(checks=>send({service,...values,consent:checks.consent?consentVersion:null,declaration:!!checks.declaration,...(row?
      {action:'resubmit',id:row.id,revision:row.revision}:{action:'submit'})}),
      checkBox('declaration',declaration),
      checkBox('consent',t('Saya menyetujui pengolahan data ini oleh DRACK Pay untuk meninjau pengajuan.','I agree to DRACK Pay processing these details to review my application.')),
      group('id-actions',button(row?t('Kirim perbaikan','Resubmit'):t('Kirim pengajuan','Submit application'),null,true),
        button(t('Ubah data','Edit details'),()=>fill(service,row,values)),button(t('Kembali','Back'),home)))
    display(group('id-card',text('h2',t('Tinjau pengajuan ','Review application · ')+service),
      facts(service,values),text('p',purpose),privacy(),confirmForm))
  }
  function detail(r){
    const actions=group('id-actions')
    if(r.unread)actions.append(button(t('Tandai sudah dibaca','Mark as read'),()=>update('acknowledge'),true))
    if(r.status==='needs_info')actions.append(button(t('Lengkapi data','Update details'),()=>fill(r.service,r),true))
    if(r.status==='referral'&&r.partner)actions.append(link(r.partner.url,t('Lanjut ke ','Continue to ')+r.partner.host+' ↗'))
    if(!closed(r))actions.append(button(t('Batalkan pengajuan','Withdraw application'),()=>{
      if(confirm(t('Batalkan di DRACK Pay dan hapus data formulir? Proses di mitra tetap terpisah.',
        'Withdraw and erase this form in DRACK Pay? Partner processes are separate.')))update('cancel')
    }))
    actions.append(button(t('Kembali','Back'),home))
    const error=text('p','','id-error')
    error.setAttribute('role','alert')
    async function update(action){
      const buttons=actions.querySelectorAll('button')
      for(const el of buttons)el.disabled=true
      error.textContent=''
      try{await send({id:r.id,action,revision:r.revision})}
      catch(err){error.textContent=err.message}
      finally{for(const el of buttons)el.disabled=false}
    }
    display(group('id-card',group('id-heading',text('h2',titles[r.service]+' · '+r.service),badge(r.status)),
      text('p',message(r)),r.profile&&facts(r.service,r.profile),history(r),actions,error))
  }
  function message(r){
    return r.legacy?t('Lengkapi formulir baru untuk melanjutkan pengajuan lama.','Complete the new form to continue your previous application.'):
      explanation(r.service,r.history.at(-1))||({
        ready:t('Tinjauan awal selesai. Verifikasi resmi masih menunggu mitra.','Initial review complete. Official verification is pending a partner.'),
        referral:r.partner?t('Buka situs mitra untuk pemeriksaan dokumen.','Open the partner site for document checks.'):t('Tautan mitra belum tersedia.','Partner link unavailable.')
      })[r.status]||t('Diajukan pada ','Submitted ')+time(r.created)
  }
  function card(service){
    const row=items.find(r=>r.service===service&&!closed(r))
    const desc=service==='KYC'?t('Untuk Anda yang berjualan atas nama pribadi.','For merchants operating in their own name.'):
      t('Untuk perwakilan resmi badan usaha.','For authorized business representatives.')
    return group('id-card',group('id-heading',text('h2',titles[service]+' · '+service),row&&badge(row.status)),
      text('p',row?message(row):desc),group('id-actions',row?
        button(row.status==='needs_info'?t('Perbaiki data','Update details'):row.unread?t('Lihat pembaruan','View update'):t('Lihat rincian','View details'),()=>detail(row),true):
        button(t('Mulai ','Start ')+service,()=>fill(service),true)))
  }
  function home(){
    const past=items.filter(r=>closed(r)&&!r.unread)
    const decisions=items.filter(r=>closed(r)&&r.unread)
    const cards=['KYC','KYB'].sort((a,b)=>Number(items.some(r=>r.service===b&&r.status==='needs_info'))-Number(items.some(r=>r.service===a&&r.status==='needs_info')))
    panel.replaceChildren(group('id-grid',...cards.map(card)),group('id-foot',text('p',purpose),privacy()))
    if(decisions.length)panel.prepend(group('id-card',text('h2',t('Pembaruan verifikasi','Verification updates')),
      ...decisions.map(r=>group('id-heading',text('span',r.service+' · '+time(r.history.at(-1).at)),badge(r.status),
        button(t('Lihat pembaruan','View update'),()=>detail(r))))))
    if(past.length)panel.append(group('id-card',text('h2',t('Pengajuan sebelumnya','Past applications')),
      ...past.map(r=>group('id-heading',text('span',r.service+' · '+time(r.created)),badge(r.status),
        button(t('Rincian','Details'),()=>detail(r))))))
  }
  const matches=focus?items.filter(r=>focus==='verificationUpdates'?r.unread:r.status==='needs_info'):[]
  if(matches.length===1)detail(matches[0])
  else home()
  return panel
}

export function reviewQueue(items,retrieve,send){
  const {label,statuses,time,facts,history,badge,explanation}=labels(false)
  const kind=choice('kind','KYC dan KYB',[['KYC','KYC'],['KYB','KYB']])
  const status=choice('filter','Semua status',Object.entries(statuses))
  const search=text('input')
  search.type='search'
  search.placeholder='Nama atau ID merchant'
  const results=group('id-panel')
  function controls(r){
    if(r.frozen)return text('p','Akun merchant dibekukan.')
    const allowed=(steps[r.status]||[]).filter(k=>k!=='referral'||r.provider)
    if(!allowed.length)return text('p',r.status==='needs_info'?'Menunggu perbaikan dari merchant.':'')
    const titles={review:r.status==='pending'?'Mulai tinjauan':'Tinjau kembali',ready:'Tandai data lengkap',needs_info:'Minta perbaikan',rejected:'Tolak pengajuan',referral:'Rujuk ke '+r.provider}
    const decision=choice('status','Pilih tindakan',allowed.map(k=>[k,titles[k]]))
    const extra=group('id-extra')
    decision.onchange=()=>{
      extra.replaceChildren()
      if(decision.value==='ready')extra.append(checkBox('checked','Saya telah meninjau kelengkapan data. Pemeriksaan dokumen masih diperlukan.'))
      if(decision.value==='needs_info'){
        const fixes=text('fieldset','','id-fixes')
        fixes.append(text('legend','Pilih kolom yang perlu diperbaiki'),group('id-fields',
          ...fields(r.service).map(([key,title])=>checkBox('fix-'+key,label(title),false))))
        extra.append(fixes)
      }
      if(decision.value==='rejected')extra.append(field('Alasan penolakan',choice('reason','Pilih alasan',Object.entries(declines).map(([k,v])=>[k,label(v)]))))
    }
    return form(values=>{
      const reasons=values.status==='needs_info'?fields(r.service).map(([key])=>key).filter(key=>values['fix-'+key]):undefined
      if(reasons&&!reasons.length)throw new Error('Pilih setidaknya satu kolom.')
      if(values.status==='rejected'&&!confirm('Tolak pengajuan dan hapus data formulir?'))return
      return send({id:r.id,revision:r.revision,status:values.status,reason:values.reason,reasons,provider:r.provider,checked:!!values.checked})
    },field('Tindakan',decision),extra,group('id-actions',button('Simpan',null,true)))
  }
  function record(item){
    const details=text('details','','id-card')
    const head=text('summary','','id-heading')
    head.append(text('strong',item.shop+' · '+item.service),badge(item.status),text('span',time(item.created)))
    details.append(head)
    let sequence=0
    details.ontoggle=async()=>{
      const current=++sequence
      details.replaceChildren(head)
      if(!details.open)return
      const state=text('p','Memuat rincian…')
      details.append(state)
      let r
      try{r=await retrieve(item.id)}catch(error){state.textContent=error.message;return}
      if(!details.open||!details.isConnected||current!==sequence)return
      state.textContent='ID merchant · '+r.merchant
      head.querySelector('.id-state').replaceWith(badge(r.status))
      if(r.profile)details.append(facts(r.service,r.profile))
      if(r.profile?.declaredAt)details.append(text('p','Pernyataan dan persetujuan · '+time(r.profile.declaredAt)+' · '+r.profile.consent))
      if(r.legacy)details.append(text('p','Pengajuan lama menunggu pengisian formulir baru.'))
      const reason=explanation(r.service,r.history.at(-1))
      if(reason)details.append(text('p',reason))
      details.append(history(r),controls(r))
    }
    return details
  }
  function filter(){
    const shown=items.filter(r=>(!kind.value||r.service===kind.value)&&(!status.value||r.status===status.value)&&
      (r.shop+' '+r.merchant).toLowerCase().includes(search.value.trim().toLowerCase()))
    results.replaceChildren(...(shown.length?shown.map(record):[text('p','Tidak ada pengajuan yang sesuai.')]))
  }
  kind.onchange=status.onchange=search.oninput=filter
  filter()
  return group('id-panel',text('p','Tinjau kelengkapan data merchant. Verifikasi dokumen memerlukan mitra.'),
    group('id-fields',field('Jenis',kind),field('Status',status),field('Merchant',search)),results)
}
