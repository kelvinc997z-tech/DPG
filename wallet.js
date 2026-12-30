// Shared by registration and the signed-in merchant's address form.
function walletForm(box,register,emailAccount,bsc=false){
  if(emailAccount)return emailWallet(box,bsc)
  const tr=(id,en)=>localStorage.language==='en'?en:id
  const path=register?'/api/register':'/api/wallets'
  box.hidden=false
  const summary=document.createElement('summary')
  summary.textContent=register?tr('Daftar sebagai merchant','Register as a merchant'):tr('Ganti dompet toko','Change store wallet')
  const form=document.createElement('form')
  form.method='post'
  form.autocomplete='off'
  form.style.cssText='display:grid;gap:14px;max-width:540px;margin:16px 0'
  box.append(summary,form)
  function field(parent,title,name,maxLength,pattern){
    const label=document.createElement('label'),input=document.createElement('input')
    label.textContent=title
    Object.assign(input,{name,maxLength,required:true,spellcheck:false})
    if(pattern)input.pattern=pattern
    input.style.cssText='width:100%;margin-top:6px'
    label.append(input)
    parent.append(label)
    return input
  }
  const shop=register&&field(form,tr('Nama toko di checkout','Shop name on checkout'),'shop',60)
  const address=field(form,tr('Alamat baru Kaspa Mainnet','Fresh Kaspa Mainnet address'),'address',71,'kaspa:[a-z0-9]{60,65}')
  address.placeholder='kaspa:…'
  const hint=document.createElement('small')
  hint.textContent=tr('Gunakan satu alamat baru untuk setiap tagihan. Jangan masukkan private key atau seed phrase.','Use a new address per invoice. Never enter a private key or seed phrase.')
  const proof=document.createElement('div'),message=document.createElement('code'),copy=document.createElement('button')
  proof.hidden=true
  proof.textContent=tr('Tandatangani pesan ini di wallet Kaspa dalam 10 menit. Tidak ada dana yang dikirim.','Sign this message in your Kaspa wallet within 10 minutes. No funds will move.')
  message.style.cssText='display:block;overflow-wrap:anywhere;white-space:pre-wrap;margin:12px 0'
  copy.type='button'
  copy.textContent=tr('Salin pesan','Copy message')
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(message.textContent);copy.textContent=tr('Tersalin','Copied')}
    catch{error.textContent=tr('Salin pesan secara manual.','Copy the message manually.')}
  }
  proof.append(message,copy)
  const pub=field(proof,tr('Kunci publik (hex)','Public key (hex)'),'publicKey',66,'(0[23])?[a-fA-F0-9]{64}')
  const sig=field(proof,tr('Tanda tangan (hex)','Signature (hex)'),'signature',128,'[a-fA-F0-9]{128}')
  const submit=document.createElement('button'),error=document.createElement('div')
  submit.className='primary'
  error.role='alert'
  form.append(hint,proof,submit,error)
  let expires
  function reset(){
    expires=null
    proof.hidden=pub.disabled=sig.disabled=true
    pub.value=sig.value=''
    submit.textContent=tr('Minta pesan verifikasi','Get verification message')
  }
  reset()
  address.oninput=reset
  if(shop)shop.oninput=reset
  form.onsubmit=async event=>{
    event.preventDefault()
    error.textContent=''
    submit.disabled=address.readOnly=true
    if(shop)shop.readOnly=true
    try{
      const body={address:address.value.trim()}
      if(shop)body.name=shop.value.trim()
      if(expires)Object.assign(body,{expires,publicKey:pub.value,signature:sig.value})
      const response=await fetch(path+(expires?'':'/message'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const data=await response.json()
      if(!response.ok){
        if(response.status===401)return location.replace('/login')
        if(response.status===429)throw Error(tr('Coba lagi dalam satu menit.','Try again in one minute.'))
        if(response.status===409)throw Error(tr('Gunakan alamat lain yang belum terdaftar.','Use a different, unused address.'))
        if(expires&&expires<=Date.now())reset()
        throw Error(tr('Periksa nama, alamat, kunci publik, dan tanda tangan.','Check the name, address, public key and signature.'))
      }
      if(!expires){
        expires=data.expires
        message.textContent=data.message
        proof.hidden=pub.disabled=sig.disabled=false
        copy.textContent=tr('Salin pesan','Copy message')
        submit.textContent=register?tr('Daftar toko','Register shop'):tr('Simpan alamat','Save address')
      }else if(register){
        const key=document.createElement('code')
        key.style.cssText='overflow-wrap:anywhere;user-select:all'
        key.textContent=data.key
        form.replaceChildren(tr('Simpan merchant key ini di pengelola kata sandi. Kunci hanya ditampilkan sekali. Gunakan untuk masuk di atas.','Save this merchant key in your password manager. It is shown only once. Use it to sign in above.'),key)
      }else location.reload()
    }catch(e){error.textContent=e.message}
    finally{submit.disabled=address.readOnly=false;if(shop)shop.readOnly=false}
  }
}

function emailWallet(box,bsc){
  const {form,update}=addressForm(bsc)
  box.hidden=false
  box.append(el('summary',{},t('Ganti dompet toko','Change store wallet')),form)
  return update
}

// One form for both networks. update(token) picks the network and clears what was typed.
function addressForm(bsc){
  const form=el('form',{class:'address-form',method:'post'})
  const address=el('input',{required:true,pattern:'kaspa:[a-z0-9]{61}',placeholder:'kaspa:…',autocomplete:'off'})
  const code=el('input',{pattern:'[0-9]{6}',inputmode:'numeric',autocomplete:'one-time-code',maxlength:6,required:true,disabled:true})
  const label=el('label',{hidden:true},t('Kode OTP dari email','Code from email'),code)
  const send=el('button',{class:'primary'},t('Kirim kode OTP','Send code'))
  const error=el('p',{role:'alert'})
  const note=el('p',{},t('Pastikan alamat ini milik Anda. Periksa kembali alamat di email sebelum memasukkan kode.','Check the address in your email before entering the code.'))
  const title=el('span')
  form.append(el('label',{},title,address),note,label,send,error)
  let challenge
  address.oninput=()=>{challenge=null;label.hidden=code.disabled=true;code.value='';send.textContent=t('Kirim kode OTP','Send code')}
  let active
  function update(token){
    if(active===token)return
    active=token
    const bep20=bsc&&token==='USDT'
    title.textContent=bep20?t('Alamat BNB Smart Chain baru (BEP-20)','New BNB Smart Chain address (BEP-20)'):t('Alamat Kaspa Mainnet baru','New Kaspa Mainnet address')
    address.pattern=bep20?'0x[a-fA-F0-9]{40}':'kaspa:[a-z0-9]{61}'
    address.placeholder=bep20?'0x…':'kaspa:…'
    address.value=error.textContent=''
    address.oninput()
  }
  update('KAS')
  form.onsubmit=run(async()=>{
    if(!challenge){
      const target=address.value
      const data=await call('/api/wallets/message',{body:{address:target}})
      if(address.value!==target)return
      challenge=data.challenge
      label.hidden=code.disabled=false
      code.focus()
      send.textContent=t('Simpan alamat','Save address')
    }else{
      await call('/api/wallets',{body:{address:address.value,challenge,code:code.value}})
      location.reload()
    }
  },error)
  return {form,update}
}
