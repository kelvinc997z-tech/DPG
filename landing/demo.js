const $=id=>document.getElementById(id)
let en=false,step=0,ref=1048
function render(){
 document.documentElement.lang=en?'en':'id'
 for(const e of document.querySelectorAll('[data-en]')){
  e.dataset.id??=e.innerHTML
  e.innerHTML=en?e.dataset.en:e.dataset.id
 }
 $('lang').textContent=en?'ID':'EN'
 $('pay').textContent=(en?['Simulate payment','Show result','Try again']:['Simulasikan pembayaran','Lihat hasil','Ulangi simulasi'])[step]
 $('state').textContent=(en?['Pending','Processing','Paid']:['Menunggu','Diproses','Lunas'])[step]
 $('amount').readOnly=step!==0
 $('ref').textContent='DP-'+ref
}
$('lang').onclick=()=>{en=!en;render()}
$('theme').onclick=()=>document.body.classList.toggle('dark')
$('start').onclick=()=>{$('amount').focus();$('amount').select()}
$('pay').onclick=()=>{
 const input=$('amount')
 if(!/^0[.,]\d{1,7}$/.test(input.value)||Number(input.value.replace(',','.'))<=0){
  input.setCustomValidity(en?'Enter an amount between 0.0000001 and 0.9999999 ETH.':'Masukkan jumlah antara 0,0000001 dan 0,9999999 ETH.')
  input.reportValidity();return
 }
 step=(step+1)%3
 if(!step)ref++
 render()
}
$('amount').oninput=e=>e.target.setCustomValidity('')
render()
