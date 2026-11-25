import { PAZO_STYLE_LINKS, PAZO_UI_SCRIPT } from "./brand";

export const LOGIN_HTML = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrar | Pazo</title>${PAZO_STYLE_LINKS}<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"></head>
<body class="pazo-public">
<header class="pazo-public-header"><a href="/" class="pazo-brand" aria-label="Pazo, início"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a><a href="/cadastro" class="pazo-text-button">Criar conta gratuita</a></header>
<main class="pazo-auth-single">
<div class="pazo-auth-intro">
  <h1 id="authTitle">Bom ter você de volta.</h1>
  <p id="authSubtitle">Entre para acompanhar seu atendimento.</p>
</div>
<section class="pazo-card">
<div id="errorAlert" class="hidden pazo-note pazo-auth-error" role="alert"><span id="errorMessage"></span></div>
<div id="successAlert" class="hidden pazo-note" role="alert" style="margin-bottom:18px; border-color:var(--pazo-success-line); color:#276348; background:rgba(16,185,129,0.08); font-size:13px; padding:12px 14px; border-radius:8px; line-height:1.5;"><span id="successMessage"></span></div>

<!-- Formulário de Login -->
<form id="loginForm" autocomplete="off" novalidate onsubmit="handleLogin(event)" class="pazo-auth-form">
  <label class="pazo-field" for="email">E-mail
    <input id="email" type="email" autocomplete="off" required placeholder="voce@exemplo.com">
  </label>
  <label class="pazo-field" for="password">
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
      <span>Senha</span>
      <button type="button" onclick="showForgotPassword()" class="pazo-password-toggle" style="position:static; padding:0; height:auto; text-decoration:underline; cursor:pointer;" id="forgotPasswordBtn">Esqueci minha senha</button>
    </div>
    <div class="pazo-password-field">
      <input id="password" type="password" autocomplete="off" required>
      <button type="button" id="togglePassword" onclick="togglePasswordVisibility()" aria-label="Mostrar senha" class="pazo-password-toggle">Mostrar</button>
    </div>
  </label>
  <button id="submitBtn" class="pazo-primary">Entrar</button>
</form>

<!-- Formulário de Esqueci Minha Senha (Solicitar Código) -->
<form id="forgotForm" autocomplete="off" novalidate onsubmit="handleForgotPassword(event)" class="pazo-auth-form hidden">
  <label class="pazo-field" for="forgotEmail">E-mail cadastrado
    <input id="forgotEmail" type="email" autocomplete="off" required placeholder="voce@exemplo.com">
  </label>
  <button id="forgotSubmitBtn" class="pazo-primary">Enviar código de recuperação</button>
  <p style="text-align:center; margin:8px 0 0; font-size:13px;">
    <button type="button" onclick="showLogin()" class="pazo-password-toggle" style="position:static; padding:0; height:auto; cursor:pointer;">&larr; Voltar para o login</button>
  </p>
</form>

<!-- Formulário de Redefinição com Código -->
<form id="resetForm" autocomplete="off" novalidate onsubmit="handleResetPassword(event)" class="pazo-auth-form hidden">
  <label class="pazo-field" for="resetEmail">E-mail
    <input id="resetEmail" type="email" autocomplete="off" required placeholder="voce@exemplo.com" readonly style="opacity:0.75; cursor:not-allowed;">
  </label>
  <label class="pazo-field" for="resetCode">Código de 6 dígitos
    <input id="resetCode" type="text" autocomplete="off" data-required-message="Informe o código de recuperação." data-pattern-message="Informe o código de 6 dígitos." pattern="[0-9]{6}" maxlength="6" inputmode="numeric" required placeholder="Ex: 123456" style="max-width:12rem; letter-spacing:4px; font-weight:700; font-family:monospace; font-size:16px;">
  </label>
  <label class="pazo-field" for="newPassword">Nova senha
    <div class="pazo-password-field">
      <input id="newPassword" type="password" autocomplete="off" required minlength="8" placeholder="No mínimo 8 caracteres">
      <button type="button" id="toggleNewPassword" onclick="toggleNewPasswordVisibility()" aria-label="Mostrar senha" class="pazo-password-toggle">Mostrar</button>
    </div>
  </label>
  <label class="pazo-field" for="confirmNewPassword">Confirmar nova senha
    <input id="confirmNewPassword" type="password" autocomplete="off" required minlength="8" placeholder="Repita a nova senha">
  </label>
  <button id="resetSubmitBtn" class="pazo-primary">Salvar nova senha</button>
  <p style="text-align:center; margin:8px 0 0; font-size:13px;">
    <button type="button" onclick="showLogin()" class="pazo-password-toggle" style="position:static; padding:0; height:auto; cursor:pointer;">&larr; Cancelar e voltar</button>
  </p>
</form>

<p id="authFooter" class="pazo-auth-footer">Primeira vez por aqui? <a href="/cadastro">Crie sua conta grátis.</a></p>
</section></main>
<script>
function togglePasswordVisibility(){
  const input=document.getElementById('password'),button=document.getElementById('togglePassword');
  const show=input.type==='password';
  input.type=show?'text':'password';
  button.textContent=show?'Ocultar':'Mostrar';
  button.setAttribute('aria-label',show?'Ocultar senha':'Mostrar senha');
}
function toggleNewPasswordVisibility(){
  const input=document.getElementById('newPassword'),button=document.getElementById('toggleNewPassword');
  const show=input.type==='password';
  input.type=show?'text':'password';
  button.textContent=show?'Ocultar':'Mostrar';
  button.setAttribute('aria-label',show?'Ocultar senha':'Mostrar senha');
}
function hideAlerts(){
  const err=document.getElementById('errorAlert');if(err)err.classList.add('hidden');
  const suc=document.getElementById('successAlert');if(suc)suc.classList.add('hidden');
}
function showError(msg){
  hideAlerts();
  const err=document.getElementById('errorMessage');if(err)err.textContent=msg;
  const box=document.getElementById('errorAlert');if(box)box.classList.remove('hidden');
}
function showSuccess(msg){
  hideAlerts();
  const suc=document.getElementById('successMessage');if(suc)suc.textContent=msg;
  const box=document.getElementById('successAlert');if(box)box.classList.remove('hidden');
}
function showLogin(){
  hideAlerts();
  document.getElementById('loginForm').classList.remove('hidden');
  document.getElementById('forgotForm').classList.add('hidden');
  document.getElementById('resetForm').classList.add('hidden');
  document.getElementById('authTitle').textContent='Bom ter você de volta.';
  document.getElementById('authSubtitle').textContent='Entre para acompanhar seu atendimento.';
}
function showForgotPassword(){
  hideAlerts();
  document.getElementById('loginForm').classList.add('hidden');
  document.getElementById('forgotForm').classList.remove('hidden');
  document.getElementById('resetForm').classList.add('hidden');
  document.getElementById('authTitle').textContent='Recuperar senha';
  document.getElementById('authSubtitle').textContent='Enviaremos um código para redefinir seu acesso.';
  const emailVal=document.getElementById('email').value.trim();
  if(emailVal) document.getElementById('forgotEmail').value=emailVal;
  document.getElementById('forgotEmail').focus();
}
function showReset(email, code){
  hideAlerts();
  document.getElementById('loginForm').classList.add('hidden');
  document.getElementById('forgotForm').classList.add('hidden');
  document.getElementById('resetForm').classList.remove('hidden');
  document.getElementById('authTitle').textContent='Definir nova senha';
  document.getElementById('authSubtitle').textContent='Digite o código recebido no e-mail e sua nova senha.';
  if(email) document.getElementById('resetEmail').value=email;
  if(code) document.getElementById('resetCode').value=code;
  if(!code) document.getElementById('resetCode').focus();
  else document.getElementById('newPassword').focus();
}
async function handleLogin(event){
  event.preventDefault();
  const button=document.getElementById('submitBtn');
  hideAlerts();
  if (button.disabled) return;
  button.disabled=true;
  button.textContent='Entrando...';
  try{
    const response=await fetch('/api/auth/login',{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({email:document.getElementById('email').value.trim(),password:document.getElementById('password').value})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Não foi possível entrar.');
    window.location.href=data.redirect||'/home';
  }catch(error){
    showError(error.message);
  }finally{
    button.disabled=false;
    button.textContent='Entrar';
  }
}
async function handleForgotPassword(event){
  event.preventDefault();
  const button=document.getElementById('forgotSubmitBtn');
  const email=document.getElementById('forgotEmail').value.trim();
  hideAlerts();
  if (button.disabled) return;
  button.disabled=true;
  button.textContent='Enviando...';
  try{
    const response=await fetch('/api/auth/forgot-password',{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({email})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Não foi possível enviar o código.');
    showReset(email,'');
    showSuccess('Código de recuperação enviado para seu e-mail! Verifique sua caixa de entrada e spam.');
  }catch(error){
    showError(error.message);
  }finally{
    button.disabled=false;
    button.textContent='Enviar código de recuperação';
  }
}
async function handleResetPassword(event){
  event.preventDefault();
  const button=document.getElementById('resetSubmitBtn');
  const email=document.getElementById('resetEmail').value.trim();
  const code=document.getElementById('resetCode').value.trim();
  const passwordField=document.getElementById('newPassword');
  const confirmField=document.getElementById('confirmNewPassword');
  const newPassword=passwordField.value;
  hideAlerts();
  if(newPassword.length<8){
    window.pazoUI.showFieldErrors([{field:passwordField,message:'A senha deve ter no mínimo 8 caracteres.',resolved:()=>passwordField.value.length>=8}]);
    return;
  }
  if(newPassword!==confirmField.value){
    window.pazoUI.showFieldErrors([{field:confirmField,message:'As senhas digitadas não coincidem.',resolved:()=>passwordField.value===confirmField.value}]);
    return;
  }
  if (button.disabled) return;
  button.disabled=true;
  button.textContent='Salvando...';
  try{
    const response=await fetch('/api/auth/reset-password',{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({email,code,newPassword})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Não foi possível alterar a senha.');
    showLogin();
    document.getElementById('email').value=email;
    showSuccess('Senha alterada com sucesso! Entre agora com sua nova senha.');
    document.getElementById('password').focus();
  }catch(error){
    showError(error.message);
  }finally{
    button.disabled=false;
    button.textContent='Salvar nova senha';
  }
}
try{
  const params=new URLSearchParams(window.location.search);
  const action=params.get('action');
  const code=params.get('code')||params.get('token');
  const email=params.get('email');
  if(code||action==='reset'){
    showReset(email||'',code||'');
  }else if(action==='forgot'){
    showForgotPassword();
  }
}catch(e){}
</script>${PAZO_UI_SCRIPT}</body></html>`;
