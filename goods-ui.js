// The digital item of an invoice, shown on the checkout page. gateway.js calls this after each redraw.
let goodsBox,goodsState
async function showGoods(invoice){
  if(!invoice.product)return
  if(!goodsBox){
    goodsBox=document.createElement('div')
    goodsBox.id='goods'
    document.getElementById('network').after(goodsBox)
  }
  const add=(tag,text,parent=goodsBox)=>{
    const node=document.createElement(tag)
    node.textContent=text
    parent.append(node)
    return node
  }
  const paid=invoice.status==='paid'
  if(goodsState===paid+invoice.id)return
  goodsState=paid+invoice.id
  goodsBox.replaceChildren()
  add('strong',invoice.product)
  if(!paid)return add('p',t('Produk digital. Isinya muncul di halaman ini setelah pembayaran terkonfirmasi. Simpan tautan halaman ini.','Digital product. It appears on this page once the payment is confirmed. Keep the link to this page.'))
  goodsBox.classList.add('ready')
  try{
    const response=await fetch('/api/goods',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:invoice.id})})
    if(!response.ok)throw Error()
    const item=await response.json()
    if(item.state!=='ready'){
      // Asked again with the next redraw or reload.
      goodsState=null
      return add('p',t('Pembayaran Anda sudah lunas, tetapi stok penjual sedang kosong. Hubungi penjual. Isinya akan muncul di halaman ini.','Your payment is complete, but the seller is out of stock. Contact the seller. The item will appear on this page.'))
    }
    add('code',item.content)
    const actions=add('div','')
    actions.className='actions'
    const copy=add('button',t('Salin','Copy'),actions)
    copy.type='button'
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(item.content);copy.textContent=t('Disalin','Copied')}
      catch{getSelection().selectAllChildren(goodsBox.querySelector('code'))}
    }
    if(/^https:\/\/\S+$/.test(item.content)){
      const link=add('a',t('Buka ','Open ')+new URL(item.content).hostname+' ↗',actions)
      link.href=item.content
      link.target='_blank'
      link.rel='noopener noreferrer'
    }
    add('p',t('Isi ini dari penjual. Siapa pun yang memiliki tautan halaman ini dapat melihatnya, jadi jangan dibagikan.','This item comes from the seller. Anyone with the link to this page can see it, so do not share it.'))
  }catch{
    goodsState=null
    add('p',t('Isi belum bisa dimuat. Muat ulang halaman ini.','The item could not be loaded. Reload this page.'))
  }
}
