const $=id=>document.getElementById(id)
const input=$('amount')
let en=false,step=0,ref=1048

function validAmount(value){
 return /^[0-9]+(?:[.,][0-9]{1,6})?$/.test(value)&&/[1-9]/.test(value)
}

function render(){
 document.documentElement.lang=en?'en':'id'
 for(const e of document.querySelectorAll('[data-en]')){
  e.dataset.id??=e.textContent
  e.textContent=en?e.dataset.en:e.dataset.id
 }
 $('lang').textContent=en?'ID':'EN'
 $('pay').textContent=(en?['Simulate payment','Show result','Try again']:['Simulasikan pembayaran','Lihat hasil','Ulangi simulasi'])[step]
 $('state').textContent=(en?['Pending','Processing','Paid']:['Menunggu','Diproses','Lunas'])[step]
 $('tokens').disabled=input.readOnly=step!==0
 $('unit').textContent=document.querySelector('input[name="token"]:checked').value
 $('ref').textContent='DP-'+ref
 input.setCustomValidity('')
}

$('lang').onclick=()=>{en=!en;render()}
$('theme').onclick=()=>document.body.classList.toggle('dark')
$('tokens').onchange=render
$('start').onclick=()=>{if(step)$('pay').focus();else input.select()}
$('pay').onclick=()=>{
 if(!validAmount(input.value)){
  input.setCustomValidity(en?'Enter a positive amount with up to 6 decimal places.':'Masukkan nominal di atas nol dengan maksimal 6 angka desimal.')
  input.reportValidity()
  return
 }
 step=(step+1)%3
 if(!step)ref++
 render()
}
input.oninput=()=>input.setCustomValidity('')
render()
