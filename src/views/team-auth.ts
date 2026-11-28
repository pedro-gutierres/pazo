import type { AccountTeamRecord } from '../shared/types';
import { escapeHtml } from '../shared/http';
import {
  PAZO_FONT_LINK,
  PAZO_PUBLIC_THEME_BUTTON,
  PAZO_PUBLIC_THEME_INIT,
  PAZO_PUBLIC_THEME_SCRIPT,
  PAZO_STYLE_LINKS,
  PAZO_UI_SCRIPT,
} from './brand';

export function teamNotFoundHtml(slug: string, baseDomain: string): string {
  const safeSlug = escapeHtml(slug);
  const safeDomain = escapeHtml(baseDomain);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Portal não encontrado | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head>
<body class="pazo-public">
<div class="pazo-public-header-wrap"><header class="pazo-public-header"><a href="https://${safeDomain}" class="pazo-brand" aria-label="Pazo"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span></a><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}</div></header></div>
<main class="pazo-auth-single">
  <div class="pazo-auth-intro">
    <h1>Portal de equipe não encontrado</h1>
    <p>O endereço <strong>${safeSlug}.${safeDomain}</strong> não corresponde a nenhuma equipe ativa.</p>
  </div>
  <section class="pazo-card" style="text-align:center;">
    <p class="pazo-field-hint" style="margin-bottom:1.25rem;">Verifique se o endereço foi digitado corretamente ou peça ao responsável da equipe o link atualizado.</p>
    <a href="https://${safeDomain}" class="pazo-primary" style="display:inline-flex;justify-content:center;text-decoration:none;">Ir para pazo.dev</a>
  </section>
</main>
${PAZO_PUBLIC_THEME_SCRIPT}${PAZO_UI_SCRIPT}</body></html>`;
}

export function teamLoginHtml(team: AccountTeamRecord): string {
  const safeTeamName = escapeHtml(team.name);
  const teamNameJson = JSON.stringify(team.name);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrar · ${safeTeamName} | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head>
<body class="pazo-public">
<div class="pazo-public-header-wrap"><header class="pazo-public-header"><div class="pazo-brand"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span><span class="pazo-team-header-sep" aria-hidden="true">·</span><span class="pazo-team-header-name">${safeTeamName}</span></div><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}</div></header></div>
<main class="pazo-auth-single">
<div class="pazo-auth-intro">
  <h1 id="authTitle">Entrar em ${safeTeamName}</h1>
  <p id="authSubtitle">Acesse o portal da equipe com seu e-mail e senha.</p>
</div>
<section class="pazo-card">
<div id="errorAlert" class="hidden pazo-note pazo-auth-error" role="alert"><span id="errorMessage"></span></div>
<div id="successAlert" class="hidden pazo-note pazo-auth-success" role="alert"><span id="successMessage"></span></div>

<form id="loginForm" autocomplete="off" novalidate onsubmit="handleLogin(event)" class="pazo-auth-form">
  <label class="pazo-field" for="email">E-mail
    <input id="email" type="email" autocomplete="off" required placeholder="voce@empresa.com">
  </label>
  <label class="pazo-field" for="password">
    <div class="pazo-field-row">
      <span>Senha</span>
      <button type="button" onclick="showForgotPassword()" class="pazo-inline-link" id="forgotPasswordBtn">Esqueci minha senha</button>
    </div>
    <div class="pazo-password-field">
      <input id="password" type="password" autocomplete="off" required>
      <button type="button" id="togglePassword" onclick="togglePasswordVisibility()" aria-label="Mostrar senha" class="pazo-password-toggle">Mostrar</button>
    </div>
  </label>
  <button id="submitBtn" class="pazo-primary">Entrar</button>
</form>

<form id="forgotForm" autocomplete="off" novalidate onsubmit="handleForgotPassword(event)" class="pazo-auth-form hidden">
  <label class="pazo-field" for="forgotEmail">E-mail cadastrado
    <input id="forgotEmail" type="email" autocomplete="off" required placeholder="voce@empresa.com">
  </label>
  <button id="forgotSubmitBtn" class="pazo-primary">Enviar código de recuperação</button>
  <p class="pazo-auth-back">
    <button type="button" onclick="showLogin()" class="pazo-inline-link">Voltar para o login</button>
  </p>
</form>

<form id="resetForm" autocomplete="off" novalidate onsubmit="handleResetPassword(event)" class="pazo-auth-form hidden">
  <label class="pazo-field" for="resetEmail">E-mail
    <input id="resetEmail" type="email" autocomplete="off" required placeholder="voce@empresa.com" readonly class="pazo-readonly-input">
  </label>
  <label id="resetCodeField" class="pazo-field" for="resetCode">Código de 6 dígitos
    <input id="resetCode" type="text" autocomplete="off" data-required-message="Informe o código de recuperação." data-pattern-message="Informe o código de 6 dígitos." pattern="[0-9]{6}" maxlength="6" inputmode="numeric" required placeholder="000000" class="pazo-code-input">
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
  <p class="pazo-auth-back">
    <button type="button" onclick="showLogin()" class="pazo-inline-link">Cancelar e voltar</button>
  </p>
</form>
</section></main>
${PAZO_PUBLIC_THEME_SCRIPT}
<script>
const TEAM_NAME = ${teamNameJson};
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
let activeResetToken='';
function showLogin(){
  hideAlerts();
  activeResetToken='';
  document.getElementById('loginForm').classList.remove('hidden');
  document.getElementById('forgotForm').classList.add('hidden');
  document.getElementById('resetForm').classList.add('hidden');
  document.getElementById('authTitle').textContent='Entrar em ' + TEAM_NAME;
  document.getElementById('authSubtitle').textContent='Acesse o portal da equipe com seu e-mail e senha.';
}
function showForgotPassword(){
  hideAlerts();
  activeResetToken='';
  document.getElementById('loginForm').classList.add('hidden');
  document.getElementById('forgotForm').classList.remove('hidden');
  document.getElementById('resetForm').classList.add('hidden');
  document.getElementById('authTitle').textContent='Recuperar senha';
  document.getElementById('authSubtitle').textContent='Enviaremos um código para redefinir seu acesso.';
  const emailVal=document.getElementById('email').value.trim();
  if(emailVal) document.getElementById('forgotEmail').value=emailVal;
  document.getElementById('forgotEmail').focus();
}
function showReset(email, code, token){
  hideAlerts();
  activeResetToken=(token||'').trim();
  document.getElementById('loginForm').classList.add('hidden');
  document.getElementById('forgotForm').classList.add('hidden');
  document.getElementById('resetForm').classList.remove('hidden');
  document.getElementById('authTitle').textContent='Definir nova senha';
  const codeField=document.getElementById('resetCodeField');
  const codeInput=document.getElementById('resetCode');
  if(email) document.getElementById('resetEmail').value=email;
  if(activeResetToken){
    if(codeField) codeField.classList.add('hidden');
    if(codeInput){ codeInput.required=false; codeInput.value=''; }
    document.getElementById('authSubtitle').textContent='Link verificado. Defina sua nova senha abaixo.';
    document.getElementById('newPassword').focus();
  }else{
    if(codeField) codeField.classList.remove('hidden');
    if(codeInput){ codeInput.required=true; codeInput.value=code||''; }
    document.getElementById('authSubtitle').textContent='Digite o código recebido no e-mail e sua nova senha.';
    if(!code) codeInput.focus();
    else document.getElementById('newPassword').focus();
  }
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
      headers:{'content-type':'application/json','X-Requested-With':'Pazo'},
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
      headers:{'content-type':'application/json','X-Requested-With':'Pazo'},
      body:JSON.stringify({email})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Não foi possível enviar o código.');
    showReset(email,'');
    showSuccess('Código de recuperação enviado para seu e-mail. Verifique sua caixa de entrada e spam.');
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
    const payload=activeResetToken?{email,token:activeResetToken,newPassword}:{email,code,newPassword};
    const response=await fetch('/api/auth/reset-password',{
      method:'POST',
      headers:{'content-type':'application/json','X-Requested-With':'Pazo'},
      body:JSON.stringify(payload)
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Não foi possível alterar a senha.');
    showLogin();
    document.getElementById('email').value=email;
    showSuccess('Senha alterada com sucesso. Entre agora com sua nova senha.');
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
  const token=params.get('token');
  const code=params.get('code');
  const email=params.get('email');
  if(token||code||action==='reset'){
    showReset(email||'',code||'',token||'');
  }else if(action==='forgot'){
    showForgotPassword();
  }
}catch(e){}
</script>${PAZO_UI_SCRIPT}</body></html>`;
}

export function teamInviteHtml(team: AccountTeamRecord, token: string): string {
  const safeTeamName = escapeHtml(team.name);
  const tokenJson = JSON.stringify(token);
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Convite · ${safeTeamName} | Pazo</title>${PAZO_PUBLIC_THEME_INIT}${PAZO_STYLE_LINKS}${PAZO_FONT_LINK}</head>
<body class="pazo-public">
<div class="pazo-public-header-wrap"><header class="pazo-public-header"><div class="pazo-brand"><span class="pazo-brand-mark" aria-hidden="true"></span><span class="pazo-brand-name">pazo</span><span class="pazo-team-header-sep" aria-hidden="true">·</span><span class="pazo-team-header-name">${safeTeamName}</span></div><div class="pazo-public-header-end">${PAZO_PUBLIC_THEME_BUTTON}<a href="/login" class="pazo-text-button">Já tenho acesso</a></div></header></div>
<main class="pazo-auth-single">
  <div class="pazo-auth-intro">
    <h1 id="inviteTitle">Convite para ${safeTeamName}</h1>
    <p id="inviteSubtitle">Validando seu convite...</p>
  </div>
  <section class="pazo-card">
    <div id="inviteError" class="hidden pazo-note pazo-auth-error" role="alert"><span id="inviteErrorMsg"></span></div>
    <div id="inviteLoading" class="pazo-field-hint" style="text-align:center;padding:1rem 0;">Verificando detalhes do convite…</div>

    <div id="inviteInvalidBox" class="hidden" style="text-align:center;padding:0.5rem 0;">
      <p id="inviteInvalidText" class="pazo-field-hint" style="margin-bottom:1.25rem;"></p>
      <a href="/login" class="pazo-secondary" style="display:inline-flex;justify-content:center;text-decoration:none;">Ir para o login da equipe</a>
    </div>

    <form id="inviteAcceptForm" autocomplete="off" novalidate onsubmit="handleAcceptInvite(event)" class="pazo-auth-form hidden">
      <div id="inviteSummaryBox" class="pazo-note" style="margin-bottom:0.25rem;"></div>

      <label class="pazo-field" for="inviteEmail">E-mail convidado
        <input id="inviteEmail" type="email" readonly class="pazo-readonly-input">
      </label>

      <label class="pazo-field hidden" id="inviteNameWrap" for="inviteName">Seu nome
        <input id="inviteName" type="text" maxlength="80" placeholder="Seu nome completo">
      </label>

      <label class="pazo-field" for="invitePassword">
        <span id="invitePasswordLabel">Criar senha</span>
        <div class="pazo-password-field">
          <input id="invitePassword" type="password" autocomplete="off" required minlength="8" placeholder="No mínimo 8 caracteres">
          <button type="button" id="toggleInvitePassword" onclick="toggleInvitePwd()" aria-label="Mostrar senha" class="pazo-password-toggle">Mostrar</button>
        </div>
      </label>

      <label class="pazo-field hidden" id="inviteConfirmWrap" for="inviteConfirmPassword">Confirmar senha
        <input id="inviteConfirmPassword" type="password" autocomplete="off" minlength="8" placeholder="Repita sua senha">
      </label>

      <button id="inviteSubmitBtn" type="submit" class="pazo-primary">Aceitar convite e entrar</button>
    </form>
  </section>
</main>
${PAZO_PUBLIC_THEME_SCRIPT}
<script>
const INVITE_TOKEN = ${tokenJson};
let inviteHasExistingAccount = false;

function toggleInvitePwd(){
  const input=document.getElementById('invitePassword'),btn=document.getElementById('toggleInvitePassword');
  const show=input.type==='password';
  input.type=show?'text':'password';
  btn.textContent=show?'Ocultar':'Mostrar';
}

function showInviteError(msg){
  const box=document.getElementById('inviteError'),span=document.getElementById('inviteErrorMsg');
  if(span)span.textContent=msg;
  if(box)box.classList.remove('hidden');
}

function hideInviteError(){
  const box=document.getElementById('inviteError');
  if(box)box.classList.add('hidden');
}

async function loadInvite(){
  const loading=document.getElementById('inviteLoading');
  const invalidBox=document.getElementById('inviteInvalidBox');
  const invalidText=document.getElementById('inviteInvalidText');
  const form=document.getElementById('inviteAcceptForm');
  const subtitle=document.getElementById('inviteSubtitle');
  try{
    const res=await fetch('/api/team/invite/' + encodeURIComponent(INVITE_TOKEN));
    const data=await res.json();
    if(loading) loading.classList.add('hidden');
    if(!res.ok || !data.valid){
      if(subtitle) subtitle.textContent='Não foi possível validar este convite.';
      if(invalidText){
        invalidText.textContent=data.reason==='expired'
          ? 'Este convite expirou. Peça ao administrador da equipe para reenviar o convite.'
          : 'Este convite não foi encontrado ou já foi utilizado.';
      }
      if(invalidBox) invalidBox.classList.remove('hidden');
      return;
    }

    inviteHasExistingAccount = Boolean(data.hasExistingAccount);
    if(subtitle){
      subtitle.textContent=inviteHasExistingAccount
        ? 'Confirme com sua senha atual para vincular seu acesso a esta equipe.'
        : 'Defina sua senha para começar a usar o portal da equipe.';
    }
    const summary=document.getElementById('inviteSummaryBox');
    if(summary){
      const roleDesc = data.invite.role === 'admin'
        ? 'Gestor (opera e configura os negócios liberados)'
        : 'Atendente (acesso a Conversas, Funil e Agenda)';
      summary.textContent = (data.inviterName || 'O titular') + ' convidou você como ' + roleDesc + '.';
    }
    document.getElementById('inviteEmail').value = data.invite.email || '';
    document.getElementById('inviteName').value = data.invite.name || '';

    const nameWrap=document.getElementById('inviteNameWrap');
    const confirmWrap=document.getElementById('inviteConfirmWrap');
    const pwdLabel=document.getElementById('invitePasswordLabel');
    const pwdInput=document.getElementById('invitePassword');
    const submitBtn=document.getElementById('inviteSubmitBtn');

    if(inviteHasExistingAccount){
      nameWrap.classList.add('hidden');
      confirmWrap.classList.add('hidden');
      pwdLabel.textContent='Sua senha atual do Pazo';
      pwdInput.placeholder='Digite sua senha atual';
      pwdInput.removeAttribute('minlength');
      submitBtn.textContent='Confirmar e entrar na equipe';
    } else {
      nameWrap.classList.remove('hidden');
      confirmWrap.classList.remove('hidden');
      pwdLabel.textContent='Criar senha';
      pwdInput.placeholder='No mínimo 8 caracteres';
      submitBtn.textContent='Criar acesso e entrar';
    }
    form.classList.remove('hidden');
    pwdInput.focus();
  }catch{
    if(loading) loading.classList.add('hidden');
    showInviteError('Erro de conexão ao validar o convite. Recarregue a página.');
  }
}

async function handleAcceptInvite(event){
  event.preventDefault();
  hideInviteError();
  const btn=document.getElementById('inviteSubmitBtn');
  const password=document.getElementById('invitePassword').value;
  const confirmPassword=document.getElementById('inviteConfirmPassword').value;
  const name=document.getElementById('inviteName').value.trim();

  if(!inviteHasExistingAccount){
    if(password.length < 8){
      showInviteError('A senha deve ter no mínimo 8 caracteres.');
      return;
    }
    if(password !== confirmPassword){
      showInviteError('As senhas digitadas não coincidem.');
      return;
    }
  } else if(!password){
    showInviteError('Informe sua senha atual para confirmar o vínculo.');
    return;
  }

  if(btn.disabled) return;
  btn.disabled=true;
  btn.textContent='Entrando...';
  try{
    const res=await fetch('/api/team/invite/' + encodeURIComponent(INVITE_TOKEN) + '/accept', {
      method:'POST',
      headers:{'content-type':'application/json','X-Requested-With':'Pazo'},
      body:JSON.stringify({ password, ...(inviteHasExistingAccount ? {} : { name }) })
    });
    const data=await res.json();
    if(!res.ok) throw new Error(data.error || 'Não foi possível aceitar o convite.');
    window.location.href = data.redirect || '/home';
  }catch(err){
    showInviteError(err.message || 'Erro ao aceitar convite.');
    btn.disabled=false;
    btn.textContent=inviteHasExistingAccount ? 'Confirmar e entrar na equipe' : 'Criar acesso e entrar';
  }
}

loadInvite();
</script>${PAZO_UI_SCRIPT}</body></html>`;
}
