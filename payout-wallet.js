// Pays many USDT recipients from the merchant's own browser wallet. The server locks the rows
// first, the wallet signs, and the server reads the result from the chain. This page never sees
// a key, asks for no token approval, and calls the token contract for transfers only.
const chain='0x38',token='0x55d398326f99059fF775485246999027B3197955',chunk=10
// Refusals that a wallet gives before anything is signed. Any other error leaves the outcome open.
const refused=new Set([4001,4100,4200,-32601,-32602,5700,5710,5740,5750,5760])
const noBatch=new Set([4200,-32601,5700,5710,5740,5750,5760])
const code=error=>[error?.code,error?.data?.originalError?.code,error?.cause?.code].find(c=>refused.has(c))
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const word=value=>BigInt(value).toString(16).padStart(64,'0')
const transfer=r=>'0xa9059cbb'+word(r.recipient)+word(r.units)

// Browser wallets announce themselves (EIP-6963). Older ones only set window.ethereum.
const wallets=new Map()
addEventListener('eip6963:announceProvider',({detail})=>{
  if(detail?.info?.uuid&&detail.provider)wallets.set(detail.info.uuid,{name:String(detail.info.name).slice(0,40),provider:detail.provider})
})
dispatchEvent(new Event('eip6963:requestProvider'))
function found(){
  const list=[...wallets.values()]
  if(!list.length&&window.ethereum)list.push({name:'Browser wallet',provider:window.ethereum})
  return list
}

export async function payFromWallet({el,t,note,entry,action,choices,popup,dialog,amount,short,business,reload,address,rows}){
  await pause(50)
  const stage=el('div',{class:'payout-wallet'}),status=el('p',{role:'status'}),problem=el('p',{class:'error',role:'alert'})
  const show=(...nodes)=>stage.replaceChildren(...nodes.flat().filter(Boolean),status,problem)
  const say=text=>{status.textContent=text}
  const total=list=>String(list.reduce((sum,r)=>sum+BigInt(r.units),0n))
  popup(t('Kirim dari dompet browser','Send from browser wallet'),stage)
  const open=()=>dialog.open&&stage.isConnected
  let touched=false
  dialog.addEventListener('close',()=>{if(touched)reload()},{once:true})
  const step=work=>async()=>{
    problem.textContent=''
    try{await work()}catch(error){
      say('')
      problem.textContent=code(error)===4001?t('Ditolak di dompet. Tidak ada yang dikirim.','Rejected in the wallet. Nothing was sent.'):error.message
    }
  }
  if(!address)return show(note(t('Tambahkan alamat USDT toko di Pengaturan dulu.','Add the store USDT address in Settings first.')))
  const available=found()
  if(!available.length)return show(note(t('Browser ini tidak memiliki dompet. Di komputer, pasang ekstensi dompet seperti MetaMask. Di HP, buka dasbor ini dari browser di dalam aplikasi dompet Anda.','This browser has no wallet. On a computer, install a wallet extension such as MetaMask. On a phone, open this dashboard in the browser inside your wallet app.')),
    note(t('Kirim satu per satu lewat QR tetap bisa di Rincian.','You can still send one at a time with the QR code in Details.')))

  // 1. Which transfers, from which wallet.
  const sum=el('strong'),boxes=rows.map(r=>el('input',{type:'checkbox',value:r.id,checked:true}))
  const chosen=()=>rows.filter((r,i)=>boxes[i].checked)
  const count=()=>{sum.textContent=amount(total(chosen()),'USDT')+' · '+chosen().length+t(' penerima',' recipients')}
  for(const input of boxes)input.onchange=count
  count()
  const picker=choices(t('Dompet','Wallet'),'wallet',available.map((w,i)=>[i,w.name]))
  show(sum,el('div',{class:'payout-rows'},rows.map((r,i)=>el('label',{class:'payout-row'},boxes[i],
      el('span',{},el('strong',{},r.ref+' · '+amount(r.units,'USDT')),el('small',{},r.recipient))))),
    available.length>1&&picker,
    note(t('Pengirim harus alamat USDT toko: ','The sender must be the store USDT address: ')+short(address)),
    action(t('Hubungkan dompet','Connect wallet'),step(async()=>{
      const list=chosen()
      if(!list.length)throw Error(t('Pilih minimal satu transfer.','Select at least one transfer.'))
      await review(available[picker.querySelector('select').value||0].provider,list)
    })))

  // 2. The balance, the fee and how many approvals it takes, before anything is locked.
  async function review(provider,list){
    const ask=(method,...params)=>provider.request({method,params})
    async function account(){
      const from=(await ask('eth_accounts')).find(a=>a.toLowerCase()===address.toLowerCase())
      if(!from)throw Error(t('Pilih akun ','Select account ')+short(address)+t(' di dompet, lalu hubungkan lagi.',' in the wallet, then connect again.'))
      if(BigInt(await ask('eth_chainId'))!==BigInt(chain))throw Error(t('Pilih BNB Smart Chain di dompet.','Select BNB Smart Chain in the wallet.'))
      return from
    }
    say(t('Setujui koneksi di dompet Anda.','Approve the connection in your wallet.'))
    await ask('eth_requestAccounts')
    if(BigInt(await ask('eth_chainId'))!==BigInt(chain))try{await ask('wallet_switchEthereumChain',{chainId:chain})}catch(error){
      if(code(error)===4001)throw error
    }
    const from=await account(),data=transfer(list[0])
    say(t('Memeriksa saldo dan biaya jaringan.','Checking the balance and network fee.'))
    const [held,coins,price,gas,able]=await Promise.all([
      ask('eth_call',{to:token,data:'0x70a08231'+word(from)},'latest'),ask('eth_getBalance',from,'latest'),ask('eth_gasPrice'),
      ask('eth_estimateGas',{from,to:token,data,value:'0x0'}).catch(()=>'0x15f90'),
      ask('wallet_getCapabilities',from,[chain]).catch(()=>null)])
    const need=BigInt(total(list)),fee=BigInt(price)*BigInt(gas)*BigInt(list.length)*12n/10n
    const atomic=able?.[chain]?.atomic?.status,approvals=Math.ceil(list.length/chunk)
    const poor=BigInt(held)<need,dry=BigInt(coins)<fee
    const bnb=wei=>(Number(wei/10n**12n)/1e6).toLocaleString(undefined,{maximumFractionDigits:6})+' BNB'
    // A batch needs a wallet that is, or agrees to become, a smart account. Only the merchant decides that.
    const mode=choices(t('Cara menyetujui','Approval'),'mode',[
      ...(atomic==='supported'?[['batch',approvals+t(' persetujuan, maksimal 10 transfer sekaligus',' approvals, up to 10 transfers each')]]:[]),
      ['single',list.length+t(' persetujuan, satu per transfer',' approvals, one per transfer')],
      ...(atomic==='ready'?[['batch',approvals+t(' persetujuan, dompet akan minta peningkatan ke smart account',' approvals, the wallet will ask to upgrade to a smart account')]]:[])])
    const line=new Map(list.map(r=>[r.id,el('span',{class:'state'},t('Belum dikirim','Not sent'))]))
    say('')
    show(el('strong',{},amount(String(need),'USDT')+' · '+list.length+t(' penerima',' recipients')),
      entry(t('Dari dompet','From wallet'),from),
      entry(t('Saldo USDT','USDT balance'),amount(String(BigInt(held)),'USDT')),
      entry(t('Perkiraan biaya jaringan','Estimated network fee'),bnb(fee)+t(' · saldo ',' · balance ')+bnb(BigInt(coins))),
      poor&&el('p',{class:'error'},t('Saldo USDT tidak cukup. Tidak ada yang dikirim.','Not enough USDT. Nothing was sent.')),
      dry&&el('p',{class:'error'},t('Saldo BNB tidak cukup untuk biaya jaringan. Tidak ada yang dikirim.','Not enough BNB for the network fee. Nothing was sent.')),
      !poor&&!dry&&mode,
      !poor&&!dry&&note(t('Periksa alamat dan nominal di dompet setiap kali menyetujui. Transfer yang sudah disetujui tidak bisa dibatalkan.','Check the address and amount in the wallet at every approval. An approved transfer cannot be undone.')),
      !poor&&!dry&&el('button',{type:'button',class:'primary',onclick:event=>{
        event.target.disabled=true
        const batch=mode.querySelector('select').value==='batch'
        show(el('strong',{},amount(String(need),'USDT')+' · '+list.length+t(' penerima',' recipients')),
          el('div',{class:'payout-rows'},list.map(r=>entry(r.ref+' · '+amount(r.units,'USDT'),r.recipient,line.get(r.id)))))
        step(()=>send({ask,account,list,line,batch}))()
      }},t('Kirim ','Send ')+list.length+t(' transfer',' transfers')))
  }

  // 3. One approval at a time: lock, sign, note the hash, go on.
  async function send({ask,account,list,line,batch}){
    const names={wait:['',t('Setujui di dompet','Approve in wallet')],sent:['confirming',t('Menunggu jaringan','Waiting for network')],
      done:['paid',t('Terkirim','Sent')],no:['',t('Tidak dikirim','Not sent')],open:['underpaid',t('Terkunci, dicek otomatis','Locked, checked automatically')]}
    const mark=(items,name)=>{for(const r of items){const tag=line.get(r.id);tag.className='state '+names[name][0];tag.textContent=names[name][1]}}
    // Waits out the request limit. Safe to repeat: a lock that exists already is refused.
    const post=async body=>{
      for(let i=0;;i++)try{return await business('payouts',body)}catch(error){
        if(error.code!=='Try again in one minute'||i===4)throw error
        say(t('Menunggu sebentar sebelum melanjutkan.','Pausing for a moment before going on.'))
        await pause(20000)
      }
    }
    const record=(send,tx)=>post({action:'sent',send,tx}).catch(()=>{}) // The server also searches the chain by itself.
    touched=true
    const size=batch?chunk:1,sent=[]
    let stopped='',unclear=false
    for(let i=0;i<list.length&&!stopped;i+=size){
      if(!open())return
      const part=list.slice(i,i+size)
      let from,send,transfers
      try{
        from=await account()
        ;({send,transfers}=await post({action:'start',from,batch,ids:part.map(r=>r.id)}))
      }catch(error){stopped=error.message;break}
      mark(part,'wait')
      say(t('Setujui di dompet: ','Approve in wallet: ')+(i+1)+(part.length>1?'–'+(i+part.length):'')+t(' dari ',' of ')+list.length)
      try{
        if(batch){
          const {id}=await ask('wallet_sendCalls',{version:'2.0.0',from,chainId:chain,atomicRequired:true,
            calls:transfers.map(r=>({to:token,value:'0x0',data:transfer(r)}))})
          mark(part,'sent')
          sent.push(...part)
          say(t('Menunggu jaringan.','Waiting for the network.'))
          for(let n=0;n<40;n++){
            const result=await ask('wallet_getCallsStatus',id).catch(()=>null),tx=result?.receipts?.at(-1)?.transactionHash
            if(tx){await record(send,tx);break}
            if(result?.status===400){
              await post({action:'release',send})
              mark(part,'no')
              sent.splice(-part.length)
              stopped=t('Dompet membatalkan pengiriman ini. Transfernya siap dikirim lagi.','The wallet dropped this batch. Its transfers can be sent again.')
              break
            }
            await pause(1500)
          }
        }else{
          const tx=await ask('eth_sendTransaction',{from,to:token,value:'0x0',chainId:chain,data:transfer(transfers[0])})
          mark(part,'sent')
          sent.push(...part)
          await record(send,tx)
        }
      }catch(error){
        const why=code(error)
        if(why===undefined){
          mark(part,'open')
          unclear=true
          if(!sent.includes(part[0]))sent.push(...part)
          stopped=t('Dompet tidak memberi jawaban pasti. Transfer ini dikunci sampai jaringan menjawab. Jangan kirim ulang.','The wallet gave no clear answer. These transfers stay locked until the network answers. Do not send them again.')
        }else{
          await post({action:'release',send})
          mark(part,'no')
          stopped=why===4001?t('Ditolak di dompet. Sisanya tidak dikirim.','Rejected in the wallet. The rest was not sent.')
            :noBatch.has(why)&&batch?t('Dompet ini tidak bisa mengirim sekaligus. Ulangi dengan satu persetujuan per transfer.','This wallet cannot send in one go. Try again with one approval per transfer.')
            :t('Dompet menolak permintaan ini. Sisanya tidak dikirim.','The wallet refused this request. The rest was not sent.')
        }
      }
    }
    mark(list.filter(r=>!sent.includes(r)),'no')
    problem.textContent=stopped
    // The chain decides what was sent. Closing this window does not stop the check.
    let left=sent
    for(let n=0;n<15&&left.length&&open();n++){
      say(sent.length-left.length+' / '+sent.length+t(' terkonfirmasi di jaringan. Jendela ini boleh ditutup.',' confirmed on the network. You can close this window.'))
      await pause(n?12000:8000)
      const locked=await business('payouts',{action:'settle'}).then(r=>new Set(r.locked),()=>null)
      if(!locked)continue
      mark(left.filter(r=>!locked.has(r.id)),'done')
      left=left.filter(r=>locked.has(r.id))
    }
    if(unclear&&!left.length)problem.textContent=''
    say(left.length?left.length+t(' transfer masih menunggu jaringan dan dicek otomatis.',' transfers still wait for the network and are checked automatically.')
      :sent.length?sent.length+t(' transfer terkirim dan terkonfirmasi.',' transfers sent and confirmed.'):'')
  }
}
