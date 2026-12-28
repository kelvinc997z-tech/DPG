const form=document.querySelector('form')
const en=localStorage.language==='en'
const button=form.querySelector('button')
if(en)button.textContent='Sign in'
form.onsubmit=async event=>{
  event.preventDefault()
  button.disabled=true
  try{
    const response=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({key:form.elements[0].value})})
    if(response.ok){location.replace('/dashboard');return}
    document.querySelector('[role=alert]').textContent=response.status===429?
      (en?'Try again in one minute.':'Coba lagi dalam satu menit.'):
      (en?'Sign-in failed.':'Login gagal.')
  }catch{
    document.querySelector('[role=alert]').textContent=en?'Connection failed.':'Koneksi gagal.'
  }finally{form.reset();button.disabled=false}
}
fetch('/api/registration').then(r=>r.json()).then(({enabled})=>{
  if(enabled){
    const signup=document.getElementById('signup')
    walletForm(signup,true)
    if(location.hash==='#register'){signup.open=true;signup.querySelector('input').focus()}
  }
}).catch(()=>{})
