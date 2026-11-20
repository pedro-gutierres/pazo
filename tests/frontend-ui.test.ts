import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Window } from 'happy-dom';
import { INBOX_HTML, inboxHtml } from '../src/views/inbox';
import { INBOX_BLOCKS_VIEW_HTML } from '../src/views/inbox/blocks-view';
import { REGISTER_HTML } from '../src/views/register';
import { LOGIN_HTML } from '../src/views/login';
import { LANDING_HTML } from '../src/views/landing';
import { checkoutHtml } from '../src/views/checkout';
import type { Env } from '../src/types';
import { PLANS } from '../src/plans';

// DOM-only tests: no browser, network, external scripts, screenshots or layout rendering.
async function dom(html:string, scripts:string[]=['public/js/ui.js']) {
  const window=new Window({url:'https://unit.invalid',settings:{disableJavaScriptFileLoading:true,disableCSSFileLoading:true,enableImageFileLoading:false,enableJavaScriptEvaluation:true,suppressInsecureJavaScriptEnvironmentWarning:true}});
  window.fetch=(async()=>{throw new Error('Network is disabled in frontend unit tests');}) as any;
  window.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
  // The emulator has no layout. Fixed rectangles test popup logic, not visual appearance.
  window.HTMLElement.prototype.getClientRects=()=>[new window.DOMRect(30,30,220,40)] as any;
  window.HTMLElement.prototype.getBoundingClientRect=()=>new window.DOMRect(30,30,220,40);
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  window.eval(fs.readFileSync('public/js/inbox/data.js','utf8'));
  for(const script of scripts)window.eval(fs.readFileSync(script,'utf8'));
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await window.happyDOM.whenAsyncComplete();
  return window;
}
const source='public/js/ui.js';
function trigger(window:Window,id:string){return window.document.querySelector(`[data-for="${id}"] .pazo-control-trigger`) as any;}

test('Payment link stays inactive without configuration or a valid transaction',async()=>{
  for(const config of [null,{token:'test_example',environment:'sandbox'}]){
    const window=await dom('<p id="checkoutStatus"></p><button id="retryCheckout" class="hidden"></button>',[]);
    try{
      const script=window.document.createElement('script');script.type='application/json';script.id='paddlePublicConfig';script.textContent=JSON.stringify(config);window.document.body.append(script);
      window.eval(fs.readFileSync('public/js/checkout.js','utf8'));await window.happyDOM.whenAsyncComplete();
      assert.equal(window.document.querySelectorAll('script[src]').length,0);
      assert.ok(window.document.getElementById('checkoutStatus')!.textContent.includes(config?'link completo':'temporariamente indisponível'));
    }finally{await window.happyDOM.close();}
  }
});

test('Payment email link initializes once, supports reopening and waits for server confirmation',async()=>{
  const window=await dom('<p id="checkoutStatus"></p><button id="retryCheckout" class="hidden"></button>',[]);
  try{
    const transaction='txn_01234567890123456789012345';window.history.replaceState(null,'','/checkout?_ptxn='+transaction);
    const script=window.document.createElement('script');script.type='application/json';script.id='paddlePublicConfig';script.textContent=JSON.stringify({token:'test_example',environment:'sandbox'});window.document.body.append(script);
    let initialized=0,opened=0,options:any;const environments:string[]=[];
    window.Paddle={Environment:{set:(value:string)=>environments.push(value)},Initialize:(value:any)=>{initialized++;options=value;},Checkout:{open:(value:any)=>{assert.equal(value.transactionId,transaction);opened++;}}};
    window.eval(fs.readFileSync('public/js/checkout.js','utf8'));await window.happyDOM.whenAsyncComplete();
    assert.equal(initialized,1);assert.equal(opened,0,'Paddle handles _ptxn automatically on initialization');assert.deepEqual(environments,['sandbox']);
    options.eventCallback({name:'checkout.closed'});(window.document.getElementById('retryCheckout') as any).click();await window.happyDOM.whenAsyncComplete();assert.equal(initialized,1);assert.equal(opened,1);
    options.eventCallback({name:'checkout.completed'});assert.ok(window.document.getElementById('checkoutStatus')!.textContent.includes('confirmação do seu plano'));assert.ok(window.document.getElementById('retryCheckout')!.classList.contains('hidden'));
  }finally{await window.happyDOM.close();}
});

test('Checkout public configuration escapes HTML and excludes private credentials',()=>{
  const html=checkoutHtml({PADDLE_ENABLED:'true',PADDLE_ENVIRONMENT:'sandbox',PADDLE_API_KEY:'pdl_sdbx_apikey_private',PADDLE_WEBHOOK_SECRET:'private-signature',PADDLE_CLIENT_TOKEN:'test_</script><img src=x>',PADDLE_MONTHLY_PRICE_ID:'pri_monthly',PADDLE_YEARLY_PRICE_ID:'pri_yearly',PADDLE_PRO_MONTHLY_PRICE_ID:'pri_pro_monthly',PADDLE_PRO_YEARLY_PRICE_ID:'pri_pro_yearly',PADDLE_ULTRA_MONTHLY_PRICE_ID:'pri_ultra_monthly',PADDLE_ULTRA_YEARLY_PRICE_ID:'pri_ultra_yearly'} as Env);
  assert.ok(!html.includes('<img src=x>'));assert.ok(!html.includes('pdl_sdbx_apikey_private'));assert.ok(!html.includes('private-signature'));assert.ok(html.includes('\\u003c'));
});
test('Dropdown changes the native value and emits the existing change event once',async()=>{
  const window=await dom('<label for="choice">Profissional</label><select id="choice"><option value="a">Ana</option><option value="b">Bia</option><option value="c" disabled>Indisponível</option></select>');
  try{let changes=0;const select=window.document.getElementById('choice') as any;select.addEventListener('change',()=>changes++);trigger(window,'choice').click();
    const items=window.document.querySelectorAll('.pazo-option') as any;assert.equal(items.length,3);assert.equal(items[2].disabled,true);items[1].click();assert.equal(select.value,'b');assert.equal(changes,1);assert.equal(trigger(window,'choice').textContent,'Bia');assert.equal(window.document.querySelector('.pazo-popover'),null);
  }finally{await window.happyDOM.close();}
});
test('Dynamic dropdowns reflect loaded options, programmatic selection and disabled state',async()=>{
  const window=await dom('<label for="choice">Profissional</label><select id="choice"></select>');
  try{const select=window.document.getElementById('choice') as any;select.innerHTML='<option value="a">Ana</option><option value="b">Bia</option>';select.value='b';select.disabled=true;await window.happyDOM.whenAsyncComplete();assert.equal(trigger(window,'choice').textContent,'Bia');assert.equal(trigger(window,'choice').disabled,true);assert.equal(window.document.querySelectorAll('[data-for=choice]').length,1);
    select.disabled=false;window.pazoUI.refresh();await window.happyDOM.whenAsyncComplete();assert.equal(trigger(window,'choice').disabled,false);
  }finally{await window.happyDOM.close();}
});
test('Long option lists can be searched without changing the saved value',async()=>{
  const window=await dom('<select id="choice">'+Array.from({length:10},(_,index)=>`<option value="${index}">Serviço ${index}</option>`).join('')+'</select>');
  try{trigger(window,'choice').click();const search=window.document.querySelector('.pazo-popover-search') as any;search.value='servico 8';search.dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(window.document.querySelectorAll('.pazo-option').length,1);assert.equal((window.document.getElementById('choice') as any).value,'0');(window.document.querySelector('.pazo-option') as any).click();assert.equal((window.document.getElementById('choice') as any).value,'8');
  }finally{await window.happyDOM.close();}
});
test('Escape closes the selector and restores focus; required input focuses its visible control',async()=>{
  const window=await dom('<form><label for="choice">Área</label><select id="choice" required><option value="">Selecione</option><option value="a">Odontologia</option></select></form>');
  try{trigger(window,'choice').click();window.document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(window.document.querySelector('.pazo-popover'),null);assert.equal(window.document.activeElement,trigger(window,'choice'));(window.document.getElementById('choice') as any).dispatchEvent(new window.Event('invalid',{cancelable:true}));assert.equal(trigger(window,'choice').getAttribute('aria-invalid'),'true');
  }finally{await window.happyDOM.close();}
});
test('Calendar preserves ISO dates and supports leap days and limits',async()=>{
  const window=await dom('<label for="day">Dia</label><input id="day" type="date" value="2032-02-10" min="2032-02-05" max="2032-02-29">');
  try{trigger(window,'day').click();assert.equal((window.document.querySelector('[data-date="2032-02-04"]') as any).disabled,true);(window.document.querySelector('[data-date="2032-02-29"]') as any).click();assert.equal((window.document.getElementById('day') as any).value,'2032-02-29');assert.ok(trigger(window,'day').textContent.includes('29'));
  }finally{await window.happyDOM.close();}
});
test('Keyboard navigation crosses calendar months correctly',async()=>{
  const window=await dom('<input id="day" type="date" value="2030-01-31">');
  try{trigger(window,'day').click();const day=window.document.querySelector('[data-date="2030-01-31"]') as any;day.dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));assert.equal((window.document.activeElement as any).dataset.date,'2030-02-01');(window.document.activeElement as any).click();assert.equal((window.document.getElementById('day') as any).value,'2030-02-01');
  }finally{await window.happyDOM.close();}
});
test('Time picker accepts exact minutes without rounding and rejects invalid hours',async()=>{
  const window=await dom('<label for="hour">Das</label><input id="hour" type="time" value="09:07" required>');
  try{trigger(window,'hour').click();const exact=window.document.querySelector('.pazo-time-exact') as any;exact.value='25:00';const apply=[...window.document.querySelectorAll('button')].find(button=>button.textContent==='Usar horário') as any;apply.click();assert.equal((window.document.getElementById('hour') as any).value,'09:07');assert.ok(window.document.querySelector('.pazo-error')!.textContent);exact.value='14:37';apply.click();assert.equal((window.document.getElementById('hour') as any).value,'14:37');
  }finally{await window.happyDOM.close();}
});
test('Block editor keeps day/time values and validates overnight periods',async()=>{
  const window=await dom(INBOX_BLOCKS_VIEW_HTML,[source,'public/js/inbox/onboarding.js']);
  try{const value=(id:string,val:string)=>{(window.document.getElementById(id) as any).value=val;};value('blockDate','2030-01-01');value('blockStartTime','23:30');value('blockEndTime','00:30');assert.equal(window.syncBlockPeriod(),false);(window.document.getElementById('blockMultipleDays') as any).checked=true;value('blockEndDate','2030-01-02');assert.equal(window.syncBlockPeriod(),true);assert.equal((window.document.getElementById('blockStart') as any).value,'2030-01-01T23:30');assert.equal((window.document.getElementById('blockEnd') as any).value,'2030-01-02T00:30');assert.equal((window.document.getElementById('blockEndDate') as any).required,true);
  }finally{await window.happyDOM.close();}
});
test('Dashboard has unique field IDs and preserves every view and critical action',async()=>{
  const window=await dom(INBOX_HTML);
  try {
    const ids = [...window.document.querySelectorAll('[id]')].map(element => element.id);
    assert.equal(new Set(ids).size, ids.length, 'Duplicate IDs make actions target the wrong field');
    for (const id of ['viewChat','viewAgenda','viewConfig','viewSettings','viewSupport','viewOnboarding','viewPlan','viewAccount','viewTracking','viewCrm','viewFollowup','viewOverview','viewWorkspaceRequired',
      'whatsappAttendanceStatus','instagramAttendanceStatus','whatsappOperationalButton','instagramOperationalButton','conversationChannel',
      'plano','checkout-free','checkout-pro','checkout-ultra','billingPortal',
      'wsEditName','wsEditHealth','wsEditAgenda','blockStart','blockEnd','appDate']) {
      assert.ok(window.document.getElementById(id), id);
    }
    assert.equal(window.document.querySelectorAll('[data-nav-tab]').length, 17);
  }finally{await window.happyDOM.close();}
});

test('business fields, attendance base and WhatsApp instructions live in their respective pages',async()=>{
  const window=await dom(INBOX_HTML,[]);
  try {
    const business=window.document.getElementById('viewWorkspaceSettings')!;
    const attendanceBase=window.document.getElementById('viewAttendanceBase')!;
    const whatsapp=window.document.getElementById('viewConfig')!;
    for(const id of ['wsEditName','cfgInitEvalDuration','generalServicesList','trainingSchedule','cfgAddress','spCnpj'])
      assert.ok(business.querySelector('#'+id),id);
    for(const key of ['qualification_questions','objections','faq_items'])
      assert.ok(attendanceBase.querySelector(`[data-playbook-list="${key}"]`),key);
    for(const id of ['odontoList','esteticaList','wsSettingsHeading','cfgClinicName','cfgSpecialties','cfgEmergencyContact','cfgExtra','businessProfessionalsList'])
      assert.equal(business.querySelector('#'+id),null);
    assert.doesNotMatch(business.textContent,/Dados e políticas compartilhados|Identidade do negócio|Outras informações|Profissionais e agendas/);
    for(const id of ['cfgDoctorName','cfgDoctorCro','cfgInsurance','cfgClinicalRules'])
      assert.ok(business.querySelector('#'+id),id);
    assert.equal(business.querySelector('[data-playbook-list]'),null);
    for(const id of ['cfgTone','cfgVoiceReplies','cfgPricesNote','cfgMessageStyle','cfgEmojiStyle','cfgBookingGuidance','cfgChannelInstructions','cfgSendSecondaryContact'])
      assert.ok(whatsapp.querySelector('#'+id),id);
    assert.equal(whatsapp.querySelector('#cfgAddress'),null);
    assert.equal(business.querySelector('#cfgTone'),null);
  } finally { await window.happyDOM.close(); }
});
test('Pages no longer publish demo credentials or imply signup starts the trial',()=>{
  assert.ok(!LOGIN_HTML.includes('admin123'));assert.ok(!LOGIN_HTML.includes('admin@clinica.com'));assert.ok(!REGISTER_HTML.includes('Iniciar Teste Grátis'));assert.ok(LANDING_HTML.includes('Ative o WhatsApp quando estiver tudo pronto'));assert.ok(!INBOX_HTML.includes('type="datetime-local"'));
  for(const section of ['como-funciona','recursos','planos','duvidas']){
    assert.ok(LANDING_HTML.includes('id="'+section+'"'));assert.ok(LANDING_HTML.includes('href="#'+section+'"'));
  }
  assert.ok(LANDING_HTML.includes('R$ 1.970 por ano'));assert.ok(LANDING_HTML.includes('R$ 4.970 por ano'));
  assert.ok(LANDING_HTML.includes('Plano Free'));assert.ok(LANDING_HTML.includes('R$ 197/mês'));assert.ok(LANDING_HTML.includes('R$ 497/mês'));
  assert.ok(LANDING_HTML.includes('href="/register"'));
  assert.ok(LANDING_HTML.includes('Todas as contas incluem suporte e simulação de atendimento.'));
  for (const page of [LANDING_HTML, REGISTER_HTML, INBOX_HTML]) assert.doesNotMatch(page, /30 (mensagens|respostas)|Test Drive|Simulador da IA/i);
  assert.ok(LANDING_HTML.includes('até 50 respostas automáticas com IA por mês'));
});

test('Registration sends a code, verifies email, then creates an empty account',async()=>{
 const window=await dom(REGISTER_HTML,[]);try{
  for(const script of REGISTER_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g))window.eval(script[1]);
  const field=(id:string)=>window.document.getElementById(id) as any;
  const calls:{url:string;body:any}[]=[];
  window.fetch=(async(url:string,options:any)=>{const body=JSON.parse(options.body);calls.push({url,body});
    if(url.endsWith('/code'))return new window.Response(JSON.stringify({success:true}),{status:200});
    if(url.endsWith('/verify'))return new window.Response(JSON.stringify({success:true,verificationToken:'verified-token'}),{status:200});
    return new window.Response(JSON.stringify({success:true,redirect:'/u_test/dashboard'}),{status:201});
  }) as any;
  field('email').value='invalido';await window.nextQuizStep();assert.equal(calls.length,0);
  field('email').value='mariana@example.test';await window.nextQuizStep();assert.equal(calls[0].url,'/api/auth/register/code');assert.equal(field('quizStepLabel').textContent,'Etapa 2 de 3');
  field('verificationCode').value='123456';await window.nextQuizStep();assert.equal(calls[1].url,'/api/auth/register/verify');assert.equal(field('quizStepLabel').textContent,'Etapa 3 de 3');
  field('password').value='curta';await window.handleRegister({preventDefault(){}});assert.equal(calls.length,2);
  field('password').value='senha-segura';await window.handleRegister({preventDefault(){}});
  assert.equal(calls[2].url,'/api/auth/register');assert.deepEqual(Object.keys(calls[2].body).sort(),['email','password','verificationToken']);
  assert.equal(window.location.pathname,'/u_test/dashboard');assert.ok(!REGISTER_HTML.includes('businessKind'));assert.ok(!REGISTER_HTML.includes('adminName'));
 }finally{await window.happyDOM.close();}
});

test('Login reports invalid credentials and restores its submit button',async()=>{
  const window=await dom(LOGIN_HTML);
  try{
    for(const script of LOGIN_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g))window.eval(script[1]);
    (window.document.getElementById('email') as any).value='pessoa@example.test';(window.document.getElementById('password') as any).value='senha-de-teste';
    window.fetch=(async(url:any,options:any)=>{assert.equal(url,'/api/auth/login');assert.equal(JSON.parse(options.body).email,'pessoa@example.test');return new window.Response(JSON.stringify({error:'Credenciais inválidas.'}),{status:401});}) as any;
    await window.handleLogin({preventDefault(){}});assert.equal(window.document.getElementById('errorMessage')!.textContent,'Credenciais inválidas.');assert.equal((window.document.getElementById('submitBtn') as any).disabled,false);
    window.togglePasswordVisibility();assert.equal((window.document.getElementById('password') as any).type,'text');
  }finally{await window.happyDOM.close();}
});

test('Login page supports forgot password and reset password transitions and validation', async () => {
  const window = await dom(LOGIN_HTML);
  try {
    for (const script of LOGIN_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)) window.eval(script[1]);

    // Initial state: loginForm visible, forgotForm hidden, resetForm hidden
    assert.equal(window.document.getElementById('loginForm')!.classList.contains('hidden'), false);
    assert.equal(window.document.getElementById('forgotForm')!.classList.contains('hidden'), true);
    assert.equal(window.document.getElementById('resetForm')!.classList.contains('hidden'), true);

    // Click "Esqueci minha senha"
    window.showForgotPassword();
    assert.equal(window.document.getElementById('loginForm')!.classList.contains('hidden'), true);
    assert.equal(window.document.getElementById('forgotForm')!.classList.contains('hidden'), false);
    assert.equal(window.document.getElementById('authTitle')!.textContent, 'Recuperar senha');

    // Request code
    (window.document.getElementById('forgotEmail') as any).value = 'doutor@exemplo.com';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/forgot-password');
      assert.equal(JSON.parse(options.body).email, 'doutor@exemplo.com');
      return new window.Response(JSON.stringify({ success: true }), { status: 200 });
    }) as any;

    await window.handleForgotPassword({ preventDefault() {} });
    assert.equal(window.document.getElementById('resetForm')!.classList.contains('hidden'), false);
    assert.equal((window.document.getElementById('resetEmail') as any).value, 'doutor@exemplo.com');
    assert.equal(window.document.getElementById('successAlert')!.classList.contains('hidden'), false);

    // Mismatch passwords validation
    (window.document.getElementById('resetCode') as any).value = '123456';
    (window.document.getElementById('newPassword') as any).value = 'nova-senha-123';
    (window.document.getElementById('confirmNewPassword') as any).value = 'senha-diferente';
    await window.handleResetPassword({ preventDefault() {} });
    assert.equal(window.document.getElementById('errorMessage')!.textContent, 'As senhas digitadas não coincidem.');

    // Successful reset
    (window.document.getElementById('confirmNewPassword') as any).value = 'nova-senha-123';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/reset-password');
      const body = JSON.parse(options.body);
      assert.equal(body.email, 'doutor@exemplo.com');
      assert.equal(body.code, '123456');
      assert.equal(body.newPassword, 'nova-senha-123');
      return new window.Response(JSON.stringify({ success: true }), { status: 200 });
    }) as any;

    await window.handleResetPassword({ preventDefault() {} });
    assert.equal(window.document.getElementById('loginForm')!.classList.contains('hidden'), false);
    assert.equal((window.document.getElementById('email') as any).value, 'doutor@exemplo.com');
    assert.equal(window.document.getElementById('successAlert')!.classList.contains('hidden'), false);
  } finally {
    await window.happyDOM.close();
  }
});
test('The actual dashboard initializes and navigates all eight pages with offline API fixtures',async()=>{
  const window=await dom(inboxHtml(undefined,'u_test','test'),[]);const errors:string[]=[];
  window.__PAZO_CONTEXT__={userSlug:'u_test',workspaceSlug:'test'};
  window.history.replaceState(null,'','/u_test/test');
  window.console.error=(...values:any[])=>errors.push(values.map(value=>value?.stack || String(value)).join(' '));window.setInterval=(()=>0) as any;
  const whatsapp={configured:false,raw_phone_number_id:'unconfigured:test',phone_number_id:null,waba_id:null,has_custom_token:false,token_source:'none',display_phone_number:null,verified_name:null,connected_at:null,webhook_url:'https://unit.invalid/webhook',embedded_signup:{enabled:false,missing_env:['META_APP_ID'],app_id:null,config_id:null,graph_version:'v26.0'}};
  const state = (connected: boolean) => ({
    connected, ready:false, enabled:false, can_operate:false, can_simulate:false, objective:'qualify_handoff',
    objective_configured:false, account_label:'', blockers:['first_offer','business_info','objective'],
    readiness:{training:false},
  });
  const access={can_operate:false,can_prepare:true,can_read_history:true,
    setup:{has_offer:false,has_business_info:false},
    channels:{whatsapp:state(false),instagram:state(true)},
    modules:{agenda:true,crm:true,followup:false,tracking:true,health:false},readiness:{training:false,whatsapp:false,agenda:false}};
  const fixtures:Record<string,unknown>={
    '/api/auth/me':{user:{name:'Pessoa',email:'pessoa@example.test',tenantId:'test',canManageWorkspace:true,canManageBilling:true,workspaceRole:'owner'},access},
    '/api/onboarding':{access},'/api/billing':{enabled:false,has_subscription:false,plan:'free',plans:PLANS},
    '/api/professionals':{professionals:[]},'/api/appointments':{appointments:[]},'/api/agenda/blocks':{blocks:[]},
    '/api/business/config':{config:{clinic_name:'Negócio',hours:'',procedure_items:[],initial_consultation:{}}},
    '/api/channels/whatsapp/config':{config:{}},
    '/api/clinic/profile':{clinic:{id:'test',name:'Negócio'},whatsapp,canManageWorkspace:true},
    '/api/channels/whatsapp/conversations':{conversations:[]},'/api/clinic/whatsapp/status':{whatsapp,canManageWorkspace:true},'/api/time':{server_time:Date.now()},
    '/api/workspaces':{workspaces:[],userSlug:'u_test'},'/api/templates':{templates:[]},
    '/api/support':{threadId:null,messages:[],ticket:null,hours:{open:false,nextOpening:null}}
  };
  const requests:string[]=[];
  const activations: unknown[] = [];
  window.fetch=(async(input:any,options?:RequestInit)=>{
    const path=String(input).split('?')[0];requests.push(path);
    if(path==='/api/auth/me')assert.equal(new window.Headers(options?.headers as any).get('X-Workspace-Slug'),'test');
    if (path === '/api/workspace/operational') {
      if (!options?.body) {
        const channel = new URL(String(input),window.location.origin).searchParams.get('channel');
        return window.Response.json({ access, review:{channel,id:channel+'-review'} });
      }
      const update = JSON.parse(String(options.body));
      activations.push(update);
      const channel = access.channels[update.channel as 'whatsapp' | 'instagram'];
      channel.enabled = channel.can_operate = update.enabled;
      access.can_operate = access.channels.whatsapp.enabled || access.channels.instagram.enabled;
      return window.Response.json({ access });
    }
    if (path === '/api/attendance/simulation') {
      return window.Response.json({ reply:'Vou encaminhar seu pedido.', action:'handoff' });
    }
    assert.ok(path in fixtures,'Unexpected request: '+path);return new window.Response(JSON.stringify(fixtures[path]),{status:200,headers:{'content-type':'application/json'}});
  }) as any;
  try{
    const scripts=['ui','inbox/billing','inbox/onboarding','inbox/core','inbox/chat','inbox/professionals','inbox/agenda','inbox/training','inbox/settings','inbox/support','inbox/simulation'];
    window.eval(scripts.map(name=>fs.readFileSync('public/js/'+name+'.js','utf8')).join('\n'));
    await window.init();await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.title,'Atendimento IA | Pazo');
    assert.equal(window.document.querySelector('h1')?.textContent,'Atendimento IA');
    assert.equal(window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),'painel');
    const doc=window.document;
    const home=doc.getElementById('viewOnboarding')!;
    assert.doesNotMatch(home.textContent,/Abrir conversas do WhatsApp|Módulos e Recursos|Acesse e gerencie as configurações do seu negócio|WhatsApp Oficial|Dados do negócio|Agenda e profissionais|Preparar Agenda/);
    assert.equal(doc.getElementById('whatsappAttendanceStatus')!.textContent,'Com pendências');
    const statusTrigger=doc.getElementById('connectionStatusTrigger')!;
    const notificationsTrigger=doc.getElementById('notificationsTrigger')!;
    assert.ok(!doc.querySelector('#menuWhatsappStatusDot, #menuInstagramStatusDot'));
    assert.equal(doc.getElementById('connectionStatusNeutral')!.hidden,true);
    assert.ok(!requests.some(path=>path.endsWith('/status')));
    statusTrigger.click();
    assert.equal(statusTrigger.getAttribute('aria-expanded'),'true');
    assert.ok(doc.querySelector('[data-connection-channel="whatsapp"] .fa-xmark.is-disconnected'));
    assert.ok(doc.querySelector('[data-connection-channel="instagram"] .fa-check.is-connected'));
    notificationsTrigger.click();
    assert.equal(doc.getElementById('connectionStatusPopover')!.hidden,true);
    assert.equal(doc.getElementById('notificationsPopover')!.hidden,false);
    doc.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(doc.getElementById('notificationsPopover')!.hidden,true);
    assert.equal(doc.activeElement,notificationsTrigger);
    const destinations:string[]=[];
    window.location.assign=(url:string)=>{ destinations.push(url); };
    window.document.querySelector<HTMLButtonElement>('[data-nav-tab="overview"]')!.click();
    assert.deepEqual(destinations,['/u_test/dashboard']);
    const expectedTab = (page:string) => ({ chat:'conversas',config:'whatsapp-parametros',settings:'whatsapp-conexao' }[page] || page);
    for(const page of ['painel','plan','config','settings','agenda','account','support','chat']){
      window.selectNavigationTab(page);await window.happyDOM.whenAsyncComplete();assert.equal(window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),expectedTab(page));
    }
    (window.document.querySelector('[data-chat-nav="simulation"]') as any).click();
    assert.equal(window.location.hash,'#painel/simular/whatsapp');
    window.selectNavigationTab('config');
    (window.document.querySelector('[data-config-nav="simulation"]') as any).click();
    assert.equal(window.location.hash,'#painel/simular/whatsapp');
    window.selectNavigationTab('chat');
    assert.ok(window.document.getElementById('conversationList'));
    assert.equal(window.document.getElementById('selectedMenuLabel')!.textContent,'Conversas');
    window.toggleVerticalMenu({stopPropagation(){}});assert.equal(window.document.getElementById('verticalMenuTrigger')!.getAttribute('aria-expanded'),'true');
    window.document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(window.document.getElementById('verticalMenuTrigger')!.getAttribute('aria-expanded'),'false');
    assert.equal((window.document.getElementById('btnLaunchEmbeddedSignup') as any).disabled,true,'Missing Meta configuration must keep guided connection disabled');
    for(const tab of ['support','painel','plan','config','settings','agenda','account','chat']){
      window.history.replaceState(null,'','#'+tab);await window.init();await window.happyDOM.whenAsyncComplete();
      assert.equal(window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),expectedTab(tab));
    }
    window.history.replaceState(null, '', '#painel/simular/whatsapp');
    await window.init();await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#painel/simular/whatsapp');
    assert.equal(window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'), 'painel');
    for(const hash of ['#invalid','#constructor','#toString']){
      window.history.replaceState(null,'',hash);await window.init();await window.happyDOM.whenAsyncComplete();
      assert.equal(window.document.getElementById('selectedMenuLabel')!.textContent,'Atendimento IA');
    }
    const whatsappState = access.channels.whatsapp;
    const instagram = access.channels.instagram;
    const next = doc.getElementById('attendanceSetupNext')!;
    const channel = doc.querySelector<HTMLSelectElement>('#attendanceSetupChannel')!;
    const simulationInput = doc.querySelector<HTMLInputElement>('#simulationInput')!;
    assert.equal(next.textContent,'Cadastrar a primeira oferta');
    assert.equal(doc.querySelector('[aria-current=step]')?.dataset.status,'current');
    access.setup.has_offer = true;
    whatsappState.blockers.shift();
    instagram.blockers.shift();
    await window.loadOnboarding();
    assert.equal(next.textContent,'Adicionar informações do negócio');
    access.setup.has_business_info = true;
    whatsappState.blockers.shift();
    instagram.blockers.shift();
    await window.loadOnboarding();
    assert.equal(next.textContent,'Definir o objetivo do canal');
    Object.assign(whatsappState,{objective_configured:true,can_simulate:true,blockers:['whatsapp_connection']});
    await window.loadOnboarding();
    assert.equal(next.textContent,'Testar com mensagem sugerida');
    next.click();
    assert.equal(window.location.hash,'#painel/simular/whatsapp');
    assert.match(simulationInput.value,/Tenho interesse/);
    simulationInput.value = 'Olá, quero pedir informações';
    simulationInput.dispatchEvent(new window.Event('input',{bubbles:true}));
    doc.getElementById('simulationForm')!.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
    await window.happyDOM.whenAsyncComplete();
    assert.match(doc.getElementById('simulationMessages')!.textContent,/Encaminhamento simulado/);
    assert.equal(next.textContent,'Conectar ou verificar WhatsApp');
    Object.assign(whatsappState,{connected:true,ready:true,blockers:[],account_label:'5511000000000'});
    await window.loadOnboarding();
    next.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.getElementById('activationReview')!.hidden,false);
    assert.equal(doc.getElementById('activationReviewAccount')!.textContent,'5511000000000');
    assert.equal(doc.getElementById('confirmWorkspaceActivation')!.textContent,'Ativar WhatsApp');
    assert.deepEqual(activations,[]);
    doc.getElementById('confirmWorkspaceActivation')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(activations,[{enabled:true,channel:'whatsapp',reviewId:'whatsapp-review'}]);
    assert.equal(doc.getElementById('whatsappAttendanceStatus')!.textContent,'IA ativa');

    channel.value = 'instagram';
    channel.dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.equal(next.textContent,'Definir o objetivo do canal');
    Object.assign(instagram,{objective:'sell_link',objective_configured:true,can_simulate:true,ready:true,blockers:[],account_label:'@solar.norte'});
    await window.loadOnboarding();
    assert.match(doc.getElementById('attendanceSetupHeading')!.textContent,/Instagram.*Enviar link/);
    assert.equal(next.textContent,'Testar com mensagem sugerida');
    doc.getElementById('attendanceSetupSkip')!.click();
    assert.equal(next.textContent,'Revisar ativação do Instagram');
    next.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.getElementById('activationReviewAccount')!.textContent,'@solar.norte');
    assert.equal(doc.getElementById('confirmWorkspaceActivation')!.textContent,'Ativar Instagram');
    doc.getElementById('confirmWorkspaceActivation')!.click();
    await window.happyDOM.whenAsyncComplete();
    doc.getElementById('instagramOperationalButton')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(activations,[
      {enabled:true,channel:'whatsapp',reviewId:'whatsapp-review'},
      {enabled:true,channel:'instagram',reviewId:'instagram-review'},
      {enabled:false,channel:'instagram'},
    ]);
    assert.equal(doc.getElementById('whatsappAttendanceStatus')!.textContent,'IA ativa');
    assert.equal(doc.getElementById('instagramAttendanceStatus')!.textContent,'IA desabilitada');
    access.modules.agenda = false;
    window.currentUser = { ...window.currentUser, workspaceRole:'admin', canManageBilling:false };
    await window.loadOnboarding();
    assert.equal((window.document.querySelector('[data-nav-tab="agenda"]') as any).hidden,true);
    assert.equal((window.document.querySelector('[data-nav-tab="plan"]') as any).hidden,true);
    window.selectNavigationTab('plan');
    assert.equal(window.document.body.dataset.view,'chat');
    window.currentUser = { ...window.currentUser, workspaceRole:'member', canManageWorkspace:false };
    window.selectNavigationTab('workspace-settings');
    assert.equal(window.document.body.dataset.view,'chat');
    assert.ok(window.document.querySelector('[data-chat-nav="simulation"]')!.classList.contains('hidden'));
    assert.equal(doc.querySelector<HTMLElement>('[data-nav-tab="conversas"]')!.hidden,false);
    assert.ok([...doc.querySelectorAll<HTMLElement>('[data-nav-channel]')].every(group=>group.hidden));
    assert.deepEqual(errors,[]);
  }finally{await window.happyDOM.close();}
});
test('Falha ao carregar a conta interrompe a inicialização do painel',async()=>{
  const window=await dom(INBOX_HTML,[]);
  try{
    const requests:string[]=[];const toasts:string[]=[];
    window.fetch=(async(input:any)=>{requests.push(String(input));return new window.Response('<html>Erro interno</html>',{status:500});}) as any;
    window.eval(['ui','inbox/billing','inbox/onboarding','inbox/core','inbox/chat','inbox/professionals','inbox/agenda','inbox/training','inbox/settings','inbox/support']
      .map(name=>fs.readFileSync('public/js/'+name+'.js','utf8')).join('\n'));
    window.showToast=(message:string)=>toasts.push(message);
    window.console.error=()=>{};
    await window.init();
    assert.deepEqual(requests,['/api/auth/me']);
    assert.equal(toasts.length,1);
    assert.ok(toasts[0].includes('Não foi possível carregar sua conta'));
  }finally{await window.happyDOM.close();}
});

test('Suporte geral preserva histórico e retenta envios com segurança', async () => {
  const window = await dom(INBOX_HTML, []);
  const field = (id: string) => window.document.getElementById(id) as any;
  const now = '2026-11-13T22:00:00.000Z';
  const base = { threadId: 'thread-1', messages: [] as object[] };
  const thread = { ...base, before: 'm1', messages: [
    { id: 'm1', role: 'user', content: 'Posso usar uma agenda externa?', createdAt: now },
    { id: 'm2', role: 'assistant', content: '<script>exemplo literal</script>', createdAt: now },
  ] };
  const calls: Array<{path:string, body:any}> = [];
  let state: object = base;
  let supportSends = 0;
  try {
    window.setInterval = (() => 0) as any;
    window.eval(['core', 'support'].map(name => fs.readFileSync('public/js/inbox/' + name + '.js', 'utf8')).join('\n'));
    window.eval('currentUser={tenantId:"tenant-a",userId:1,canManageWorkspace:true};');
    window.fetch = (async (url: any, options: any) => {
      const path = String(url), body = options?.body ? JSON.parse(options.body) : null;
      calls.push({ path, body });
      let response = state, status = 200;
      if (path === '/api/support/chat') {
        supportSends++;
        if (supportSends === 1) {
          status = 429;
          response = { error: 'Tente novamente.' };
        } else if (supportSends === 2) {
          status = 502;
          state = { ...base, messages: [thread.messages[0]] };
          response = { error: 'A IA está indisponível.', messageSaved: true };
        } else {
          state = thread;
          response = thread;
        }
      } else if (path === '/api/support?before=m1') response = { ...base, before: null, messages: [{ id: 'm0', role: 'assistant', content: 'Mensagem anterior', createdAt: now }] };
      else if (path === '/api/support/reset') state = response = { ...base, threadId: null };
      else assert.equal(path, '/api/support');
      return new window.Response(JSON.stringify(response), { status });
    }) as any;
    window.selectNavigationTab('support');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('supportMessageInput').disabled, false);
    field('supportMessageInput').value = 'Posso usar uma agenda externa?';
    await window.handleSupportSubmit({ preventDefault() {} });
    assert.match(field('supportNotice').textContent, /Aguarde um momento/);
    assert.equal(field('supportMessageInput').value, 'Posso usar uma agenda externa?');
    await window.handleSupportSubmit({ preventDefault() {} });
    assert.match(field('supportNotice').textContent, /mensagem ficou registrada/);
    assert.match(field('supportMessagesArea').textContent, /Posso usar uma agenda externa/);
    assert.equal(field('supportMessageInput').value, '');
    assert.equal(field('supportRetryButton').hidden, false);
    field('supportMessageInput').value = 'Outra dúvida';
    window.updateSupportRetryButton();
    assert.equal(field('supportRetryButton').hidden, true);
    field('supportMessageInput').value = '';
    window.updateSupportRetryButton();
    await window.retrySavedSupportMessage();
    assert.equal(field('supportRetryButton').hidden, true);
    const attempts = calls.filter(call => call.path === '/api/support/chat');
    assert.deepEqual(attempts[0].body, attempts[1].body);
    assert.deepEqual(attempts[1].body, attempts[2].body);
    assert.match(field('supportMessagesArea').textContent, /<script>exemplo literal<\/script>/);
    assert.equal(field('supportMessagesArea').querySelector('script'), null);
    assert.equal(field('supportHistoryButton').hidden, false);
    await window.loadOlderSupportMessages();
    assert.match(field('supportMessagesArea').firstElementChild.textContent, /Mensagem anterior/);
    assert.equal(field('supportHistoryButton').hidden, true);

    assert.equal(field('viewSupport').querySelector('#attendanceSimulation'), null);
    assert.doesNotMatch(field('viewSupport').textContent, /Simular atendimento/);

    await window.resetSupportConversation();
    assert.deepEqual(calls.find(call => call.path === '/api/support/reset')?.body, { threadId: 'thread-1' });
    assert.equal(field('supportMessagesArea').textContent, '');
    assert.equal(field('supportMessageInput').disabled, false);

  } finally { await window.happyDOM.close(); }
});

test('Simulador isola o histórico por canal, reinicia envios pendentes e mantém o anexo para retentar', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/simulation.js']);
  const field = (id: string) => window.document.getElementById(id) as any;
  const calls: Array<{
    body: { channel: string; requestId: string; message: string; history: unknown[] };
    file?: File; resolve: (response: unknown) => void;
  }> = [];
  try {
    window.fetch = ((path: string, init: RequestInit) => {
      assert.equal(path, '/api/attendance/simulation');
      const data = init.body as FormData;
      const body = JSON.parse(typeof init.body === 'string' ? init.body : String(data.get('data')));
      return new Promise(resolve => calls.push({ body, file:typeof init.body === 'string' ? undefined : data.get('file') as File, resolve }));
    }) as any;
    const choose = (channel: 'whatsapp' | 'instagram') => window.syncAttendanceSimulation(channel, true, true, 'test');
    const tick = () => new Promise(resolve => setImmediate(resolve));
    const send = (text: string) => {
      field('simulationInput').value = text;
      field('simulationInput').dispatchEvent(new window.Event('input', { bubbles:true }));
      field('simulationForm').dispatchEvent(new window.Event('submit', { cancelable:true }));
    };
    const respond = async (index: number, data: unknown, status = 200) => {
      calls[index].resolve(window.Response.json(data, { status }));
      await tick();
    };
    choose('whatsapp');
    send('Mensagem WA');
    assert.equal(calls[0].body.channel, 'whatsapp');
    choose('instagram');
    send('Mensagem IG');
    await respond(0, { reply:'Resposta WA' });
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta WA/);
    await respond(1, { reply:'Resposta IG' });
    assert.match(field('simulationMessages').textContent, /Resposta IG/);
    choose('whatsapp');
    assert.match(field('simulationMessages').textContent, /Resposta WA/);
    send('Mensagem que será descartada');
    assert.deepEqual(calls[2].body.history, [
      { role:'user', content:'Mensagem WA' }, { role:'assistant', content:'Resposta WA' },
    ]);
    field('simulationReset').click();
    await respond(2, { reply:'Resposta atrasada' });
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta atrasada|Resposta WA/);
    choose('instagram');
    assert.match(field('simulationMessages').textContent, /Resposta IG/);

    const input = field('simulationFile');
    Object.defineProperty(input, 'files', { configurable:true, value:[new window.File(['Conteúdo'], 'instruções.txt', { type:'text/plain' })] });
    input.dispatchEvent(new window.Event('change', { bubbles:true }));
    assert.match(field('simulationAttachment').textContent, /instruções.txt/);
    send('Veja o documento');
    assert.equal(calls[3].file?.name, 'instruções.txt');
    await respond(3, { error:'Falha temporária' }, 502);
    assert.equal(field('simulationRetry').hidden, false);
    field('simulationRetry').click();
    assert.equal(calls[4].body.requestId, calls[3].body.requestId);
    await respond(4, { reply:'Documento lido' });
    assert.match(field('simulationMessages').textContent, /Documento lido/);

    Object.defineProperty(window, 'MediaRecorder', { configurable:true, value:class {} });
    Object.defineProperty(window, 'OfflineAudioContext', { configurable:true, value:class {} });
    Object.defineProperty(window.navigator, 'mediaDevices', { configurable:true, value:{
      getUserMedia:async () => { throw new DOMException('Permissão negada', 'NotAllowedError'); },
    } });
    field('simulationRecord').click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(field('simulationNotice').textContent, /microfone.*permissão/);
    assert.equal(field('simulationAttach').disabled, false);

    let stoppedTracks = 0;
    Object.defineProperty(window.navigator, 'mediaDevices', { configurable:true, value:{
      getUserMedia:async () => ({ getTracks:() => [{ stop:() => { stoppedTracks++; } }] }),
    } });
    Object.defineProperty(window, 'MediaRecorder', { configurable:true, value:class {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data:new window.Blob(['áudio de teste']) as unknown as Blob });
        this.onstop?.();
      }
    } });
    Object.defineProperty(window, 'OfflineAudioContext', { configurable:true, value:class {
      length = 3200;
      async decodeAudioData() {
        return { length:1600, numberOfChannels:1, getChannelData:() => new Float32Array(1600) };
      }
    } });
    field('simulationRecord').click();
    await tick();
    assert.equal(field('simulationRecord').getAttribute('aria-label'), 'Concluir gravação');
    field('simulationRecord').click();
    await tick();
    assert.ok(stoppedTracks);
    assert.ok(field('simulationAttachment').querySelector('audio'));
    send('');
    assert.equal(calls[5].file?.type, 'audio/wav');
    await respond(5, { reply:'Áudio recebido', transcript:'Oi, quero ajuda' });
    assert.match(field('simulationMessages').textContent, /Oi, quero ajuda/);
    assert.ok(field('simulationMessages').querySelector('[data-chat-action="play"]'));
  } finally { await window.happyDOM.close(); }
});


test('Client sidebar separates operation and account controls without an administrative entry',async()=>{
 const window=await dom(inboxHtml(undefined,'u_test','test'),[]);try{
 assert.equal(window.document.getElementById('superAdminNavBtn'),null);assert.equal(window.document.querySelector('.pazo-topbar'),null);
 const footer=window.document.querySelector('.pazo-sidebar-footer')!;
 assert.deepEqual([...footer.querySelectorAll('button')].map(button=>button.id),['sidebarCollapseTrigger']);
 const support=window.document.querySelector('[data-nav-tab="support"]')!;
 assert.equal(support.parentElement!.nextElementSibling, footer);
 assert.equal(support.textContent, 'Suporte');
 assert.ok(support.querySelector('.fa-headset'));
 assert.ok(!window.document.querySelector('#verticalMenuDropdown [data-nav-tab="support"]'));
 const header=window.document.querySelector('.pazo-dashboard-page-header')!;
 for(const id of ['accountMenuTrigger','headerAccountName','topUserName','topUserEmail'])assert.ok(header.querySelector('#'+id),id);
 assert.ok(window.document.querySelector('#accountQuickMenu #themeIcon'));
 window.eval(fs.readFileSync('public/js/inbox/core.js','utf8'));
 const sidebar=window.document.getElementById('verticalMenuContainer')!;
 const whatsappToggle=window.document.getElementById('whatsappMenuToggle')!;
 const whatsappSubmenu=window.document.getElementById('whatsappSubmenu')!;
 assert.ok(!window.document.querySelector('#verticalMenuDropdown .pazo-nav-label'));
 assert.deepEqual([...whatsappSubmenu.querySelectorAll('[data-nav-tab]')].map(item=>item.textContent),['Parâmetros','Conexão','Follow-up']);
 assert.equal(whatsappSubmenu.querySelectorAll('i').length,0);
 assert.equal(whatsappSubmenu.hidden,true);
 window.toggleChannelMenu('whatsapp');
 assert.equal(whatsappToggle.getAttribute('aria-expanded'),'true');
 window.toggleChannelMenu('whatsapp');
 assert.equal(whatsappSubmenu.hidden,true);
 assert.equal(whatsappToggle.getAttribute('aria-expanded'),'false');
 window.toggleChannelMenu('whatsapp');
 assert.equal(whatsappSubmenu.hidden,false);
 const instagramSubmenu=window.document.getElementById('instagramSubmenu')!;
 assert.equal(instagramSubmenu.hidden,true);
 window.toggleChannelMenu('instagram');
 assert.equal(instagramSubmenu.hidden,false);
 assert.equal(whatsappSubmenu.hidden,false);
 assert.deepEqual([...instagramSubmenu.querySelectorAll('[data-nav-tab]')].map(item=>item.textContent),['Parâmetros','Conexão']);
 const toggle=footer.querySelector('button')!;
 window.toggleSidebarCollapse();
 sidebar.querySelector('[data-nav-tab="agenda"]')!.dispatchEvent(new window.PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
 assert.ok(sidebar.classList.contains('pazo-sidebar-peek'));
 toggle.firstElementChild!.dispatchEvent(new window.PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
 assert.ok(!sidebar.classList.contains('pazo-sidebar-peek'));
 assert.ok(window.document.body.classList.contains('pazo-sidebar-collapsed'));
 window.toggleSidebarCollapse();
 assert.ok(!window.document.body.classList.contains('pazo-sidebar-collapsed'));
 assert.equal(window.document.querySelectorAll('[data-nav-tab]').length,17);
 }finally{await window.happyDOM.close();}
});

test('Seletor de negócios fecha quando o mouse sai do painel dinâmico', async () => {
  const window = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    const doc = window.document;
    const sidebar = doc.getElementById('verticalMenuContainer')!;
    const selector = doc.getElementById('sidebarWorkspaceBtn')!;
    const dropdown = doc.getElementById('sidebarWorkspaceDropdown')!;
    const collapse = doc.getElementById('sidebarCollapseTrigger')!;
    const enter = (target: HTMLElement) => target.dispatchEvent(new window.PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
    const leave = (pointerType: string) => sidebar.dispatchEvent(new window.PointerEvent('pointerleave',{pointerType}));
    const assertOpen = (open: boolean) => {
      assert.equal(dropdown.classList.contains('hidden'),!open);
      assert.equal(selector.getAttribute('aria-expanded'),String(open));
      assert.equal(doc.getElementById('sidebarWsChevron')!.style.transform,open ? 'rotate(180deg)' : 'rotate(0deg)');
    };

    selector.click();
    leave('mouse');
    assertOpen(true);

    collapse.click();
    enter(selector);
    selector.click();
    assertOpen(true);
    leave('touch');
    assertOpen(true);
    leave('mouse');
    assertOpen(false);
    assert.ok(!sidebar.classList.contains('pazo-sidebar-peek'));

    enter(selector);
    assertOpen(false);
    selector.click();
    assertOpen(true);
    enter(collapse);
    assertOpen(false);
    assert.ok(!sidebar.classList.contains('pazo-sidebar-peek'));

    await window.happyDOM.setViewport({width:390,height:760});
    selector.click();
    leave('mouse');
    assertOpen(true);
  } finally { await window.happyDOM.close(); }
});

test('Modo do painel lateral é restaurado ao trocar de negócio e voltar à Visão geral', async () => {
  const sidebarModeStorageKey = 'pazo_sidebar_mode';
  const core = fs.readFileSync('public/js/inbox/core.js','utf8');
  const modeButton = (window: Window) => window.document.getElementById('sidebarCollapseTrigger')!;
  const overview = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    assert.equal(modeButton(overview).getAttribute('aria-expanded'),'true');
    modeButton(overview).click();
    const savedMode = overview.localStorage.getItem(sidebarModeStorageKey);
    assert.equal(savedMode,'dynamic');

    const html = inboxHtml(undefined,'u_test','loja');
    const bootstrap = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(match => match[1].includes(sidebarModeStorageKey));
    assert.ok(bootstrap);
    const workspace = await dom(html,[]);
    try {
      workspace.localStorage.setItem(sidebarModeStorageKey,savedMode);
      workspace.eval(bootstrap[1]);
      assert.ok(workspace.document.body.classList.contains('pazo-sidebar-collapsed'));
      workspace.eval(core);
      assert.equal(modeButton(workspace).getAttribute('aria-expanded'),'false');
      assert.equal(modeButton(workspace).getAttribute('aria-label'),'Expandir menu');

      modeButton(workspace).click();
      const fixedMode = workspace.localStorage.getItem(sidebarModeStorageKey);
      assert.equal(fixedMode,'fixed');
      overview.localStorage.setItem(sidebarModeStorageKey,fixedMode);
      const restored = Object.assign(new overview.Event('pageshow'),{persisted:true});
      overview.dispatchEvent(restored);
      assert.ok(!overview.document.body.classList.contains('pazo-sidebar-collapsed'));
      assert.equal(modeButton(overview).getAttribute('aria-expanded'),'true');
      assert.equal(modeButton(overview).getAttribute('aria-label'),'Recolher menu');
    } finally { await workspace.happyDOM.close(); }
  } finally { await overview.happyDOM.close(); }
});

test('Menu lateral segue a ordem da Visão geral até o botão de recolher', async () => {
  const window = await dom(inboxHtml(undefined,'u_test','test'),[]);
  try {
    const sidebar = window.document.getElementById('verticalMenuContainer')!;
    const entries = [...sidebar.querySelectorAll('.pazo-brand, .pazo-nav-divider, #sidebarWorkspaceBtn, [data-nav-channel], #sidebarCollapseTrigger, [data-nav-tab]:not(.pazo-nav-subitem)')];
    assert.deepEqual(entries.map(item => item.getAttribute('data-nav-tab') || item.getAttribute('data-nav-channel') || item.getAttribute('role') || item.id || item.className),[
      'pazo-brand','overview','separator','sidebarWorkspaceBtn','painel','conversas','whatsapp','instagram','attendance-base',
      'agenda','crm','reports','tracking','workspace-settings','separator','support','sidebarCollapseTrigger',
    ]);
    assert.equal(entries[0].getAttribute('href'),'/u_test/dashboard');
    assert.ok(entries[1].querySelector('.fa-table-cells-large'));
    assert.ok(entries[4].querySelector('.fa-house'));
    const settings = sidebar.querySelector('[data-nav-tab="workspace-settings"]')!;
    assert.equal(window.document.getElementById('verticalMenuDropdown')!.lastElementChild, settings);
    assert.equal(settings.textContent, 'Configurações do negócio');
    assert.ok(settings.querySelector('.fa-gear'));
  } finally { await window.happyDOM.close(); }
});

test('Menu sem negócio usa os mesmos submenus e mantém todas as seções acessíveis', async () => {
  const window = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    window.__PAZO_CONTEXT__ = {userSlug:'u_test',workspaceSlug:''};
    window.currentUser = {canManageWorkspace:false,canManageBilling:false};
    window.currentAccess = {modules:{agenda:false,crm:false,tracking:false,followup:false}};
    window.syncWorkspaceGatingUI();
    const doc=window.document;
    const items=[...doc.querySelectorAll('#verticalMenuContainer [data-nav-tab]')];
    assert.deepEqual(items.map(item=>item.getAttribute('data-nav-tab')),[
      'overview','painel','conversas','whatsapp-parametros','whatsapp-conexao','followup',
      'instagram-parametros','instagram-conexao','attendance-base',
      'agenda','crm','reports','tracking','workspace-settings','support',
    ]);
    for (const channel of ['whatsapp','instagram']) {
      const toggle=doc.getElementById(channel+'MenuToggle')!;
      const submenu=doc.getElementById(channel+'Submenu')!;
      assert.equal(toggle.getAttribute('aria-controls'),submenu.id);
      for (const [expanded,click] of [[false,false],[true,true],[false,true],[true,true]]) {
        if (click) toggle.click();
        assert.equal(toggle.getAttribute('aria-expanded'),String(expanded));
        assert.equal(submenu.hidden,!expanded);
      }
    }
    for (const item of items) {
      assert.equal(Boolean(item.closest('[hidden],.hidden')),item.getAttribute('data-nav-tab')==='followup',item.getAttribute('data-nav-tab')!);
    }
    assert.equal(doc.querySelector('#accountQuickMenu [data-nav-tab="plan"]')?.getAttribute('hidden'),'');
    assert.equal(doc.querySelectorAll('[aria-current="page"]').length,1);
    assert.equal(doc.querySelector('[aria-current="page"]')?.getAttribute('data-nav-tab'),'overview');
  } finally { await window.happyDOM.close(); }
});

test('Agenda sem negócio pede uma escolha e preserva a seção ao navegar pelas duas listas', async () => {
  const window = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    const doc=window.document;
    const destinations:string[]=[];
    const requests:string[]=[];
    window.__PAZO_CONTEXT__ = {userSlug:'u_test',workspaceSlug:''};
    window.history.replaceState(null,'','/u_test/dashboard');
    window.location.assign=(url:string)=>{ destinations.push(url); };
    window.loadAccountWorkspaces=()=>{};
    window.loadAccountInvites=()=>{};
    window.fetch=(async (url:string)=>{
      requests.push(url);
      assert.equal(url,'/api/workspaces');
      return window.Response.json({workspaces:[
        {id:'a',slug:'consultorio',name:'Consultório <b>Centro</b>',is_owner:true},
        {id:'b',slug:'estudio',name:'Estúdio Sul',role:'member'},
      ]});
    }) as any;
    await window.loadSidebarWorkspaces();
    const nav=(tab:string)=>doc.querySelector<HTMLButtonElement>('[data-nav-tab="'+tab+'"]')!;
    const selector=doc.getElementById('sidebarWorkspaceBtn')!;
    const sidebarList=doc.getElementById('sidebarWorkspacesList')!;
    const required=doc.getElementById('viewWorkspaceRequired')!;
    const list=doc.getElementById('workspaceRequiredList')!;
    const search=doc.getElementById('workspaceRequiredSearch') as any;
    assert.equal(doc.getElementById('sidebarWsLabel')!.textContent,'Selecione um negócio');
    selector.click();
    assert.deepEqual([...sidebarList.querySelectorAll('button')].map(button=>button.dataset.workspaceSlug),['consultorio','estudio']);
    assert.doesNotMatch(sidebarList.textContent,/Todos os negócios/);

    nav('agenda').click();
    assert.deepEqual(destinations,[]);
    assert.deepEqual(requests,['/api/workspaces']);
    assert.deepEqual([...doc.querySelectorAll('main:not(.hidden)')].map(view=>view.id),['viewWorkspaceRequired']);
    assert.equal(doc.querySelector('h1')?.textContent,'Escolha um negócio');
    assert.equal(required.querySelector('p')?.textContent,'Para abrir Agenda, selecione o negócio que você quer gerenciar.');
    assert.equal(doc.querySelector('[aria-current="page"]')?.getAttribute('data-nav-tab'),'agenda');
    assert.equal(doc.querySelectorAll('[aria-current="page"]').length,1);
    assert.equal(doc.activeElement?.id,'workspaceRequiredSearch');
    assert.equal(selector.getAttribute('aria-expanded'),'false');
    assert.equal(list.querySelector('b'),null);
    assert.match(list.textContent,/Consultório <b>Centro<\/b>/);
    search.value='ESTÚDIO';
    search.dispatchEvent(new window.Event('input',{bubbles:true}));
    assert.deepEqual([...list.querySelectorAll('button')].map(button=>button.dataset.workspaceSlug),['estudio']);
    list.querySelector('button')!.click();
    selector.click();
    sidebarList.querySelector<HTMLButtonElement>('[data-workspace-slug="consultorio"]')!.click();
    assert.deepEqual(destinations,['/u_test/estudio#agenda','/u_test/consultorio#agenda']);

    doc.getElementById('instagramMenuToggle')!.click();
    nav('instagram-conexao').click();
    assert.equal(window.location.hash,'#instagram-conexao');
    assert.match(required.querySelector('p')?.textContent ?? '',/abrir Conexão do Instagram/);
    assert.equal(doc.querySelector('[aria-current="page"]')?.getAttribute('data-nav-tab'),'instagram-conexao');
    list.querySelector('button')!.click();
    assert.equal(destinations.at(-1),'/u_test/consultorio#instagram-conexao');

    nav('painel').click();
    assert.equal(window.location.pathname+window.location.hash,'/u_test/dashboard#painel');
    assert.match(required.querySelector('p')?.textContent ?? '',/abrir Atendimento IA/);
    list.querySelector('button')!.click();
    assert.equal(destinations.at(-1),'/u_test/consultorio');

    nav('conversas').click();
    assert.equal(window.location.hash,'#conversas');
    assert.match(required.querySelector('p')?.textContent ?? '',/abrir Conversas/);
    list.querySelector('button')!.click();
    assert.equal(destinations.at(-1),'/u_test/consultorio#conversas');

    nav('account').click();
    assert.equal(doc.body.dataset.view,'account');
    assert.ok(required.classList.contains('hidden'));
    selector.click();
    sidebarList.querySelector('button')!.click();
    assert.equal(destinations.at(-1),'/u_test/consultorio');
    nav('agenda').click();
    nav('overview').click();
    assert.equal(window.location.hash,'');
    assert.equal(doc.querySelector('[aria-current="page"]')?.getAttribute('data-nav-tab'),'overview');
    window.selectNavigationTab('plan');
    assert.equal(doc.body.dataset.view,'overview');
    assert.ok(required.classList.contains('hidden'));
  } finally { await window.happyDOM.close(); }
});

test('Visão geral oferece o modal de primeiro negócio após confirmar a lista vazia', async () => {
  const window = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    window.__PAZO_CONTEXT__={userSlug:'u_test',workspaceSlug:''};
    const doc=window.document;
    const empty=doc.getElementById('overviewEmptyState')!;
    window.fetch=(async ()=>new window.Response(null,{status:503})) as any;
    await window.loadSidebarWorkspaces();
    assert.equal(empty.hidden,true);
    window.fetch=(async ()=>window.Response.json({workspaces:[]})) as any;
    await window.loadSidebarWorkspaces();
    assert.equal(empty.hidden,false);
    assert.equal(doc.getElementById('overviewContent')!.hidden,true);
    const create=empty.querySelector('button')!;
    assert.equal(create.textContent,'Criar primeiro negócio');
    create.click();
    assert.ok(!doc.getElementById('modalCreateWorkspace')!.classList.contains('hidden'));
  } finally { await window.happyDOM.close(); }
});


test('Dashboard entry reveal consumes its one-shot marker and respects reduced motion',async()=>{
 const window=await dom(INBOX_HTML,[]);try{
 const timers:{callback:()=>void,delay:number}[]=[];
 window.setTimeout=((callback:()=>void,delay:number)=>{timers.push({callback,delay});return timers.length;}) as any;
 window.requestAnimationFrame=((callback:()=>void)=>{callback();return 1;}) as any;
 window.eval(fs.readFileSync('public/js/inbox/core.js','utf8'));
 window.sessionStorage.setItem('pazo_entry_reveal','1');window.document.documentElement.classList.add('pazo-entry-pending');
 window.revealAccountEntry();assert.ok(window.document.documentElement.classList.contains('pazo-entry-revealing'));
 assert.equal(timers[0].delay,550);timers[0].callback();assert.equal(window.sessionStorage.getItem('pazo_entry_reveal'),null);assert.ok(!window.document.documentElement.classList.contains('pazo-entry-revealing'));
 window.matchMedia=(()=>({matches:true})) as any;window.sessionStorage.setItem('pazo_entry_reveal','1');
 const bootstrap=[...INBOX_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(m=>m[1].includes('pazo_entry_reveal'))![1];window.eval(bootstrap);
 assert.ok(!window.document.documentElement.classList.contains('pazo-entry-pending'));window.revealAccountEntry();assert.equal(window.sessionStorage.getItem('pazo_entry_reveal'),null);
 }finally{await window.happyDOM.close();}
});


test('Structured training loads niche-specific services, weekly hours, durations and quick choices',async()=>{
 const window=await dom(INBOX_HTML,[]);try{
 window.eval(fs.readFileSync('public/js/inbox/core.js','utf8')+'\n'+fs.readFileSync('public/js/inbox/training.js','utf8'));
 window.updateTrainingValidationHighlights=()=>{};window.showToast=()=>{};
 window.eval("currentAccess={modules:{agenda:true,health:true}};currentConfig={clinic_name:'Clínica Quiz',hours:'Segunda a Sexta, das 08:00 às 18:00',initial_consultation:{duration:'35 min'},procedure_items:[{name:'Avaliação',duration:'35 min',category:'odonto',checked:true}]};");
 window.renderProceduresLists([{name:'Avaliação',duration:'35 min',category:'odonto',checked:true}]);
 window.loadStructuredTraining({hours:'Segunda a Sexta, das 08:00 às 18:00',initial_consultation:{duration:'35 min'},doctor_cro:'CRO-SP 102450'});
 const el=(id:string)=>window.document.getElementById(id) as any;
 assert.ok(!el('generalServicesList').parentElement.classList.contains('hidden'));
 assert.equal(el('generalServicesList').querySelector('.proc-name').value,'Avaliação');
 assert.equal(el('generalServicesList').querySelector('.proc-category').value,'Odontologia');
 assert.equal(window.document.querySelectorAll('[data-training-day]').length,7);
 const monday=window.document.querySelector('[data-training-day="1"]')!;
 const saturday=window.document.querySelector('[data-training-day="6"]')!;
 assert.equal(monday.querySelectorAll('select')[0].options.length,24);assert.equal(monday.querySelectorAll('select')[1].options.length,6);
 assert.ok(saturday.classList.contains('is-disabled'));assert.equal((saturday.querySelector('.pazo-day-times') as any).hidden,true);
 assert.ok(el('cfgHours').value.includes('Segunda-feira: 08:00 às 18:00'),JSON.stringify({hours:el('cfgHours').value,days:window.trainingScheduleDays()}));
 (saturday.querySelector('input') as any).checked=true;window.syncTrainingSchedule();assert.ok(el('cfgHours').value.includes('Sábado'));assert.ok(!saturday.classList.contains('is-disabled'));
 (monday.querySelector('[data-part="endHour"]') as any).value='07';window.syncTrainingSchedule();assert.equal(el('cfgHours').value,'');
 (monday.querySelector('[data-part="endHour"]') as any).value='18';window.syncTrainingSchedule();
 const saved=window.trainingScheduleDays();window.renderTrainingSchedule({schedule_days:saved});assert.equal((window.document.querySelector('[data-training-day="6"] input') as any).checked,true);
 assert.equal(el('cfgInitEvalDuration').tagName,'SELECT');assert.equal(el('cfgInitEvalDuration').value,'35 min');
 assert.equal(window.document.querySelector('.proc-duration')!.tagName,'SELECT');assert.equal((window.document.querySelector('.proc-duration') as any).value,'35 min');
 assert.ok([...el('cfgInitEvalDuration').options].some((o:any)=>o.value==='1h 15min'));
 window.currentAccess.modules.health=true;
 window.renderProceduresLists([{name:'Botox',duration:'45 min',category:'estetica',checked:true}]);
 assert.equal(el('generalServicesList').querySelector('.proc-name').value,'Botox');
 assert.equal(el('generalServicesList').querySelector('.proc-category').value,'Estética');
 window.currentAccess.modules.health=false;
 window.currentAccess.modules.agenda=false;
 window.renderProceduresLists([{name:'Projeto',checked:true}]);
 assert.equal(el('generalServicesList').querySelector('.proc-name').value,'Projeto');
 assert.ok(el('generalServicesList').querySelector('.proc-duration').parentElement.classList.contains('hidden'));
 assert.ok(el('cfgDoctorCro'));
 const pix=window.document.querySelector('#trainingPayments input') as any;pix.checked=true;el('trainingPayments').onchange();assert.ok(el('cfgPaymentMethods').value.includes('Pix'));
 assert.ok(el('cfgInsurance'));
 window.loadStructuredTraining({hours:'Terças das 09:15 às 17:45',payment_methods:'Condição antiga',parking:'Entrada lateral',initial_consultation:{duration:'35 min'}});assert.equal(el('cfgHours').value,'Terças das 09:15 às 17:45');assert.equal(el('cfgPaymentMethods').value,'Condição antiga');assert.equal(el('cfgParking').value,'Entrada lateral');
 }finally{await window.happyDOM.close();}
});


test('Salvar dados do negócio preserva os campos retirados da página e oculta o aviso de conclusão',async()=>{
  const window=await dom(INBOX_HTML,['public/js/inbox/core.js','public/js/inbox/training.js']);
  try {
    const savedFields={clinic_name:'Negócio',specialties:['Consultoria'],emergency_contact:'Equipe de apoio',extra:'Informação anterior'};
    const savedConfig={...savedFields,hours:'Terças das 09:15 às 17:45',initial_consultation:{duration:'30 min'},
      procedure_items:[{name:'Consultoria',duration:'30 min',checked:true}]};
    const readiness={training:false};
    window.currentAccess={modules:{agenda:true},readiness};
    window.renderConversationList=()=>{};
    window.loadOnboarding=async()=>{readiness.training=true;return true;};
    window.showToast=()=>{};
    let submitted=false;
    window.fetch=(async (path:string,init?:RequestInit)=>{
      assert.equal(path,'/api/business/config');
      if(init?.method!=='PATCH')return window.Response.json({config:savedConfig});
      submitted=true;
      const patch=JSON.parse(String(init.body));
      for(const key of Object.keys(savedFields))assert.equal(Object.hasOwn(patch,key),false,key);
      assert.equal(Object.hasOwn(patch,'schedule_days'),false);
      assert.equal(patch.hours,savedConfig.hours);
      assert.equal(patch.address,'Novo endereço');
      assert.deepEqual(patch.procedure_items.map(({kind,duration}:any)=>[kind,duration]),
        [['service','30 min'],['physical',undefined]]);
      return window.Response.json({success:true,config:{...savedConfig,...patch}});
    }) as any;
    await window.loadClinicConfig();
    const doc=window.document;
    const banner=doc.getElementById('configCrucialStatusBanner')!;
    assert.equal(banner.hidden,false);
    assert.match(banner.textContent,/Salve os dados do negócio/);
    doc.getElementById('addBusinessOffer')!.click();
    const offer = doc.querySelector('#generalServicesList .proc-row:last-child')!;
    const kind = offer.querySelector<HTMLSelectElement>('.proc-kind')!;
    kind.value = 'physical';
    kind.dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.ok(offer.querySelector('[data-offer-duration]')!.classList.contains('hidden'));
    offer.querySelector<HTMLInputElement>('.proc-name')!.value = 'Álbum impresso';
    offer.querySelector<HTMLTextAreaElement>('.proc-note')!.value = 'Entregue por correio.';
    (doc.getElementById('cfgAddress') as any).value='Novo endereço';
    await window.saveBusinessConfig();
    assert.equal(submitted,true);
    assert.equal(banner.hidden,true);
    assert.equal(banner.textContent,'');
    assert.equal(window.pazoState.currentConfig.clinic_name,savedFields.clinic_name);
  } finally { await window.happyDOM.close(); }
});

test('Automatic status refresh handles transport failures without false save errors and recovers',async()=>{
 const window=await dom(INBOX_HTML,[]);try{
 const toasts:string[]=[];window.showToast=(message:string)=>toasts.push(message);window.console.warn=()=>{};
 window.eval(fs.readFileSync('public/js/inbox/onboarding.js','utf8'));
 window.renderOnboarding=()=>{};let billingCalls=0;window.loadBilling=async()=>{billingCalls++;};
 window.fetch=(async()=>new window.Response('{}',{status:500})) as any;
 assert.equal(await window.loadOnboarding({background:true}),false);assert.deepEqual(toasts,[]);
 window.fetch=(async()=>new window.Response(JSON.stringify({access:{can_read_history:false}}),{status:200})) as any;
 assert.equal(await window.loadOnboarding(),true);billingCalls=0;
 const field=window.document.getElementById('cfgAddress') as any;field.value='Alteração ainda não salva';
 window.fetch=(async()=>{throw new TypeError('Failed to fetch');}) as any;
 assert.equal(await window.loadOnboarding({background:true}),false);assert.deepEqual(toasts,[]);
 assert.ok(window.document.getElementById('onboardingRefreshNotice')!.textContent.includes('temporariamente indisponível'));
 assert.equal(field.value,'Alteração ainda não salva');
 for(const status of [429,503]){window.fetch=(async()=>new window.Response('{}',{status})) as any;await window.loadOnboarding({background:true});assert.equal(toasts.length,0);}
 window.fetch=(async()=>{throw new TypeError('Failed to fetch');}) as any;
 await window.loadOnboarding();assert.equal(toasts.length,1);assert.ok(toasts[0].includes('Verifique sua conexão'));assert.ok(!toasts[0].includes('Failed to fetch'));
 for(const status of [401,403]){window.fetch=(async()=>new window.Response('{}',{status})) as any;await window.loadOnboarding({background:true});assert.equal(toasts.length,status===401?2:3);}
 window.fetch=(async()=>new window.Response(JSON.stringify({access:{can_read_history:false}}),{status:200})) as any;
 assert.equal(await window.loadOnboarding({background:true}),true);assert.ok(window.document.getElementById('onboardingRefreshNotice')!.classList.contains('hidden'));assert.equal(billingCalls,0);
 let resolve!:(response:any)=>void,calls=0;
 window.fetch=(()=>{calls++;return new Promise(r=>resolve=r);}) as any;
 const pending=window.loadOnboarding({background:true});assert.equal(await window.loadOnboarding({background:true}),false);assert.equal(calls,1);
 resolve(new window.Response(JSON.stringify({access:{can_read_history:false}}),{status:200}));assert.equal(await pending,true);
 assert.equal(field.value,'Alteração ainda não salva');
 const timers:(()=>void)[]=[];const originalTimeout=window.setTimeout;
 window.setTimeout=((callback:()=>void)=>{timers.push(callback);return 1;}) as any;
 window.fetch=((_url:any,options:any)=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new window.DOMException('Aborted','AbortError'))))) as any;
 const timed=window.loadOnboarding({background:true});timers[0]();assert.equal(await timed,false);window.setTimeout=originalTimeout;
 assert.equal(toasts.length,3);
 }finally{await window.happyDOM.close();}
});


test('Returning to email requires a new code before setting a password',async()=>{
 const window=await dom(REGISTER_HTML,[]);try{
  for(const script of REGISTER_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g))window.eval(script[1]);
  window.fetch=(async(url:string)=>new window.Response(JSON.stringify(url.endsWith('/verify')?{success:true,verificationToken:'token'}:{success:true}),{status:200})) as any;
  const field=(id:string)=>window.document.getElementById(id) as any;
  field('email').value='pessoa@example.test';await window.nextQuizStep();field('verificationCode').value='123456';await window.nextQuizStep();
  window.previousQuizStep();assert.equal(field('quizStepLabel').textContent,'Etapa 2 de 3');
  window.previousQuizStep();assert.equal(field('quizStepLabel').textContent,'Etapa 1 de 3');
  assert.equal(field('email').value,'pessoa@example.test');
 }finally{await window.happyDOM.close();}
});

test('Account popover opens below the header button and contains the theme control',async()=>{
 const window=await dom(INBOX_HTML,[]);try{
 window.eval(fs.readFileSync('public/js/inbox/core.js','utf8'));
 const menu=window.document.getElementById('accountQuickMenu') as any,trigger=window.document.getElementById('accountMenuTrigger') as any;
 trigger.getBoundingClientRect=()=>new window.DOMRect(window.innerWidth-60,6,48,36);
 window.toggleAccountMenu();assert.equal(menu.style.top,'50px');assert.equal(menu.style.right,'12px');assert.equal(menu.style.maxHeight,(window.innerHeight-58)+'px');
 assert.ok(menu.querySelector('[onclick*="toggleTheme"]'));assert.ok(!window.document.querySelector('.pazo-sidebar-footer [onclick*="toggleTheme"]'));
 window.document.documentElement.classList.remove('dark');window.updateAccountThemeLabel();assert.equal(window.document.getElementById('accountThemeLabel')!.textContent,'Modo escuro');
 window.toggleTheme();window.updateAccountThemeLabel();assert.equal(window.document.getElementById('accountThemeLabel')!.textContent,'Modo claro');
 }finally{await window.happyDOM.close();}
});


test('Plans and payment controls belong to their own page',async()=>{
 const window=await dom(INBOX_HTML,[]);try{
 const home=window.document.getElementById('viewOnboarding')!,plan=window.document.getElementById('viewPlan')!;
 for(const id of ['plano','billingAvailability','billingValidity','checkout-free','checkout-pro','checkout-ultra','billingPortal']){assert.ok(plan.querySelector('#'+id));assert.equal(home.querySelector('#'+id),null);}
 assert.equal(window.document.querySelector('[data-nav-tab="painel"] span')!.textContent,'Atendimento IA');assert.ok(window.document.querySelector('#accountQuickMenu [data-nav-tab="plan"]'));
 }finally{await window.happyDOM.close();}
});


test('Plano pago esconde a própria contratação e o Free, e mantém o Ultra disponível',async()=>{
  const window=await dom(INBOX_HTML,['public/js/inbox/billing.js']);
  try {
    const data={enabled:true,environment:'sandbox',plan:'pro',plans:PLANS,selected:true,has_subscription:true,status:'active',auto_renew:true,renewal_canceled:false,can_open_portal:true,can_select_free:false,ends_at:'2026-12-02T16:30:00Z',pending:null as any};
    window.eval('var currentUser={canManageWorkspace:true,canManageBilling:true}; var showToast=()=>{};');
    window.fetch=(async()=>new Response(JSON.stringify(data))) as any;
    await window.loadBilling();
    const node=(id:string)=>window.document.getElementById(id)!;
    assert.ok(node('checkout-pro').classList.contains('hidden'));
    assert.ok(node('checkout-free').classList.contains('hidden'));
    assert.equal(node('checkout-free').querySelector('button')!.disabled,true);
    assert.ok(!node('checkout-ultra').classList.contains('hidden'));
    const ultraActions=node('checkout-ultra').querySelectorAll('button');
    assert.equal(ultraActions.length,1);
    assert.match(ultraActions[0].getAttribute('onclick') || '',/openPazoCheckout.*dataset.plan/);
    assert.equal(ultraActions[0].disabled,false);
    assert.equal(node('planOffers').dataset.cycle,'yearly');
    const ultraPrice=window.document.querySelector('[data-plan="ultra"] [data-yearly]')!;
    assert.equal(ultraPrice.textContent,'414,17');
    assert.doesNotMatch(node('planOffers').textContent,/1\.188|2\.388|em uma cobrança/);
    let frame:FrameRequestCallback;
    window.requestAnimationFrame=(callback:FrameRequestCallback)=>{frame=callback;return 1;};
    window.cancelAnimationFrame=()=>{};
    window.setPlanCycle('monthly');
    await window.loadBilling();
    assert.equal(node('planOffers').dataset.cycle,'monthly');
    frame!(0);frame!(160);
    assert.ok(Number(ultraPrice.textContent)>414 && Number(ultraPrice.textContent)<497);
    frame!(320);
    assert.equal(ultraPrice.textContent,'497');
    window.setPlanCycle('yearly');
    frame!(400);frame!(720);
    assert.equal(ultraPrice.textContent,'414,17');
    assert.ok(node('billingValidity').textContent.includes('13:30'));
    assert.equal(node('billingNextLabel').textContent,'Próxima renovação do Gestor / Solo');
    assert.equal(node('billingPortal').textContent,'Gerenciar cobrança na Paddle');
    data.pending={plan:'ultra',effective_at:data.ends_at,status:'applied'};
    await window.loadBilling();
    assert.equal(node('billingNextLabel').textContent,'Troca agendada para o Agência');
    assert.ok(node('checkout-ultra').classList.contains('hidden'));assert.equal(node('plan-ultra-badge').textContent,'Troca agendada');
    data.auto_renew=false;data.renewal_canceled=true;data.pending=null;
    await window.loadBilling();
    assert.equal(node('billingNextLabel').textContent,'Renovação desativada');
    assert.match(node('billingNextDetails').textContent,/sem nova cobrança automática/);
    assert.equal(window.document.getElementById('billingRenewalToggle'),null);
    assert.ok(!node('viewPlan').textContent.toLowerCase().includes('assinatura'));
  }finally{await window.happyDOM.close();}
});

test('Cada checkout abre apenas o plano e o ciclo informados no link',async()=>{
  for(const plan of ['pro','ultra'] as const) for(const cycle of ['monthly','yearly'] as const) {
  const window=await dom(checkoutHtml({} as Env),[]);
  try {
    window.history.replaceState(null,'','/checkout?plan='+plan+'&cycle='+cycle);
    const opened:any[]=[],requests:any[]=[];
    window.Paddle={Environment:{set(){}},Initialize(){},Checkout:{open: (settings:any)=>opened.push(settings)}};
    window.fetch=(async(url:string,init?:RequestInit)=>{
      if(url==='/api/billing')return new Response(JSON.stringify({enabled:true,plans:PLANS,plan:'free'}));
      const body=JSON.parse(String(init?.body));requests.push({url,...body});
      if(url==='/api/billing/preview')return new Response(JSON.stringify({cycle,amount:PLANS[plan][cycle],scheduled:false}));
      return new Response(JSON.stringify({transactionId:'txn_test',environment:'sandbox',token:'test_public'}));
    }) as any;
    window.eval(fs.readFileSync('public/js/plan-checkout.js','utf8'));await window.happyDOM.whenAsyncComplete();
    assert.equal(opened.length,1);assert.equal(opened[0].settings.displayMode,'inline');assert.equal(opened[0].transactionId,'txn_test');
    assert.deepEqual(requests,[{url:'/api/billing/preview',plan,cycle},{url:'/api/billing/checkout',plan,cycle}]);
    assert.equal(window.document.querySelector('#planCheckoutChoices select, #planCheckoutChoices input'),null);
    assert.match(window.document.getElementById('checkoutEffective')!.textContent,/renova automaticamente até o cancelamento/);
  }finally{await window.happyDOM.close();}
  }
});

test('Checkout bloqueado por Pix exibe a ação da Paddle e oculta as opções de contratação',async()=>{
  const window=await dom(checkoutHtml({} as Env),[]);
  try {
    window.history.replaceState(null,'','/checkout?plan=ultra&cycle=monthly');
    const managementUrl='https://sandbox-customer-portal.paddle.com/payment-method';
    window.fetch=(async(url:string)=>{
      if(url==='/api/billing')return new Response(JSON.stringify({enabled:true,plans:PLANS,plan:'pro',can_select_free:false}));
      assert.equal(url,'/api/billing/preview');
      return new Response(JSON.stringify({code:'PAYMENT_METHOD_CHANGE_REQUIRED',error:'Atualize o meio de pagamento.',update_payment_method_url:managementUrl}),{status:409});
    }) as any;
    window.eval(fs.readFileSync('public/js/plan-checkout.js','utf8'));await window.happyDOM.whenAsyncComplete();
    assert.ok(window.document.getElementById('planCheckoutChoices')!.classList.contains('hidden'));
    const link=window.document.getElementById('checkoutUpdatePayment')!;
    assert.ok(!link.classList.contains('hidden'));
    assert.equal(link.getAttribute('href'),managementUrl);
  }finally{await window.happyDOM.close();}
});

test('Limite no modal preserva a criação e oferece Plano apenas em negócio próprio', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js']);
  try {
    const own = { id: 'one', slug: 'ws_own', is_owner: true };
    const other = { id: 'two', slug: 'ws_other', is_owner: true };
    const invited = { id: 'member', slug: 'ws_member', is_owner: false };
    let workspaces = [other, own, invited];
    const sent: any[] = [];
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: own.slug };
    window.fetch = (async (_input: unknown, init?: RequestInit) => {
      if (init?.method === 'POST') {
        sent.push(JSON.parse(String(init.body)));
        return new window.Response(JSON.stringify({ code: 'WORKSPACE_LIMIT_REACHED', error: 'O plano Free permite até 1 negócio ativo.' }), { status: 403 });
      }
      return new window.Response(JSON.stringify({ workspaces, userSlug: 'u_test' }));
    }) as any;
    window.openCreateWorkspaceModal();
    const name = window.document.getElementById('newWorkspaceName') as any;
    const agenda = window.document.getElementById('newWorkspaceAgenda') as any;
    const link = window.document.getElementById('createWsPlanLink') as any;
    name.value = 'Segundo negócio';
    agenda.checked = false;
    await window.handleCreateWorkspaceSubmit(null);
    assert.equal(name.value, 'Segundo negócio');
    assert.equal(agenda.checked, false);
    assert.deepEqual(sent[0], { name: 'Segundo negócio', modules: { agenda:false, health: false } });
    assert.match(window.document.getElementById('createWsErrorText')!.textContent, /Free.*1 negócio ativo/);
    assert.equal(link.getAttribute('href'), '/u_test/ws_own#plan');
    assert.equal(link.classList.contains('hidden'), false);

    window.__PAZO_CONTEXT__.workspaceSlug = invited.slug;
    await window.handleCreateWorkspaceSubmit(null);
    assert.equal(link.getAttribute('href'), '/u_test/ws_other#plan');
    workspaces = [invited];
    await window.handleCreateWorkspaceSubmit(null);
    assert.equal(link.classList.contains('hidden'), true);
    assert.equal(window.document.getElementById('modalCreateWorkspace')!.classList.contains('hidden'), false);
  } finally { await window.happyDOM.close(); }
});

test('Estúdio exibe campos compartilhados, configura espera e salva objetivo e voz do canal', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/training.js']);
  try {
    window.currentAccess = { modules: { agenda: false } };
    window.loadOnboarding = async () => true;
    const requests: any[] = [];
    const settings = { objective: 'sell_link', conversion_url: 'https://cliente.example/', response_delay_seconds: 90, voice_replies: true, voice_id: 'voz-do-cliente' };
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        requests.push(patch);
        return new window.Response(JSON.stringify({ success: true, config: patch }));
      }
      const data = url === '/api/business/config'
        ? { config: { clinic_name: 'Negócio', qualification_questions: ['Qual a sua meta?'] } }
        : { config: settings, savedObjective: settings.objective };
      return new window.Response(JSON.stringify(data));
    }) as any;
    await window.loadClinicConfig();
    await window.loadChannelConfig('whatsapp');
    const field = (id: string) => window.document.getElementById(id) as any;
    assert.equal(field('cfgObjective').value, 'sell_link');
    assert.equal(field('cfgObjective').querySelector('option[value=schedule]').disabled, false);
    assert.equal(field('cfgConversionUrl').disabled, false);
    assert.equal(field('cfgVoiceId').value, 'voz-do-cliente');
    assert.equal(field('cfgVoiceReplies').checked, true);
    const questions = window.document.querySelector('[data-playbook-list="qualification_questions"]')!;
    assert.equal((questions.querySelector('textarea') as any).value, 'Qual a sua meta?');
    const addQuestion = window.document.querySelector('[data-playbook-add="qualification_questions"]') as any;
    addQuestion.click();
    assert.equal(questions.children.length, 2);
    (questions.children[1].querySelector('button') as any).click();
    assert.equal(questions.children.length, 1);

    (window.document.querySelector('[data-response-delay="15"]') as any).click();
    assert.equal(field('cfgResponseDelay').value, '15');
    field('cfgObjective').value = 'support_triage';
    field('cfgObjective').dispatchEvent(new window.Event('change'));
    assert.equal(field('cfgConversionUrl').disabled, true);
    field('cfgSplitMessages').checked = true;
    await window.saveClinicConfig();
    assert.equal(requests[0].objective, 'support_triage');
    assert.equal(requests[0].response_delay_seconds, 15);
    assert.equal(requests[0].split_messages, true);
    assert.equal(requests[0].voice_id, 'voz-do-cliente');
  } finally { await window.happyDOM.close(); }
});

test('Modal de criação usa um template e pré-preenche nicho e Agenda', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/settings.js']);
  try {
    const payloads: unknown[] = [];
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/templates') return new window.Response(JSON.stringify({
        templates: [{ id: 'template-1', name: 'Playbook de cursos', modules: { agenda: false, health: true } }],
      }));
      assert.equal(url, '/api/workspaces');
      if (!init?.method) return window.Response.json({workspaces:[]});
      payloads.push(JSON.parse(String(init?.body)));
      return new window.Response(JSON.stringify({ workspace: null }), { status: 201 });
    }) as any;
    window.openCreateWorkspaceModal();
    await window.happyDOM.whenAsyncComplete();
    const template = window.document.getElementById('createWorkspaceTemplate') as any;
    assert.equal(template.disabled, false);
    template.value = 'template-1';
    template.dispatchEvent(new window.Event('change'));
    assert.equal((window.document.getElementById('newWorkspaceHealth') as any).checked, true);
    assert.equal((window.document.getElementById('newWorkspaceAgenda') as any).checked, false);
    (window.document.getElementById('newWorkspaceName') as any).value = 'Negócio novo';
    await window.handleCreateWorkspaceSubmit(null);
    assert.deepEqual(payloads[0], { name: 'Negócio novo', modules: { agenda: false, health: true }, templateId: 'template-1' });
  } finally { await window.happyDOM.close(); }
});

test('Transferência aparece na conversa e no painel lateral e some ao reativar', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    window.currentAccess = { can_operate: true };
    window.pazoState.activeConversationId = 'chat';
    window.pazoState.conversations = [{ id: 'chat', ai_paused: 1, handoff_reason: '<b>Motivo</b>' }];
    window.pazoState.activeAiPaused = true;
    window.updateAiStatusUI();
    for (const id of ['chatHandoffNotice', 'sideHandoffNotice']) {
      const notice = window.document.getElementById(id)!;
      assert.equal(notice.classList.contains('hidden'), false);
      const reason = notice.querySelector('[data-handoff-reason]')!;
      assert.equal(reason.textContent, '<b>Motivo</b>');
      assert.equal(reason.children.length, 0);
    }
    window.pazoState.activeAiPaused = false;
    window.updateAiStatusUI();
    assert.ok(window.document.getElementById('chatHandoffNotice')!.classList.contains('hidden'));
    assert.ok(window.document.getElementById('sideHandoffNotice')!.classList.contains('hidden'));
  } finally { await window.happyDOM.close(); }
});

test('Tráfego respeita a função e o módulo, mostra o Page ID e alerta para dois LeadSubmitted', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/tracking.js']);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'ws_test' };
    const nav = window.document.querySelector('[data-nav-tab="tracking"]')! as any;
    window.currentAccess = { modules: { tracking: true } };
    window.pazoState.currentUser = { canManageWorkspace: false };
    window.selectNavigationTab('tracking');
    assert.equal(window.document.body.dataset.view, 'chat');
    assert.equal(nav.hidden, true);

    window.pazoState.currentUser = { canManageWorkspace: true };
    window.fetch = (async () => window.Response.json({
      meta_capi_enabled: true, meta_dataset_id: '150', meta_page_id: '400', has_meta_token: true,
      capi_events: { lead_on_ad_message: true, qualified_on_handoff: true, schedule_on_appointment: false, purchase_manual: true },
      text_rules: [], webhooks: [], deliveries: [],
    })) as any;
    window.selectNavigationTab('tracking');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'tracking');
    assert.equal(nav.hidden, false);
    const field = (name: string) => window.document.querySelector('#trackingMetaForm [name="' + name + '"]') as any;
    assert.equal(field('meta_page_id').value, '400');
    assert.equal(field('meta_access_token').value, '');
    const warning = window.document.getElementById('trackingDoubleCount')!;
    assert.equal(warning.hidden, true);
    field('schedule_on_appointment').checked = true;
    field('schedule_on_appointment').dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(warning.hidden, false);

    window.currentAccess.modules.tracking = false;
    window.syncWorkspaceGatingUI();
    assert.equal(window.document.body.dataset.view, 'chat');
    assert.equal(nav.hidden, true);
  } finally { await window.happyDOM.close(); }
});

test('Chat mostra o histórico da venda, reutiliza a chave em retry e passa o ID no agendamento', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    window.currentAccess = { modules: { agenda: true, tracking: true } };
    window.pazoState.activeConversationId = 'conversation-id';
    window.pazoState.activePhone = '5511999990000';
    window.pazoState.conversations = [{ id: 'conversation-id', contact_name: 'Contato', contact_wa_id: '5511999990000' }];
    let appointmentArgs: unknown[] = [];
    window.openAppointmentModal = (...args: unknown[]) => { appointmentArgs = args; };
    window.openAppointmentModalForCurrentPatient();
    assert.equal(appointmentArgs[3], 'conversation-id');

    const sent: { body: object; key: string | null }[] = [];
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/conversion')) {
        sent.push({ body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get('idempotency-key') });
        if (sent.length === 1) throw new Error('Rede indisponível');
        return window.Response.json({ conversion: { id: 'sale-id' } }, { status: 201 });
      }
      const sold = sent.length > 1;
      return window.Response.json({
        messages: [], conversation: { ai_paused: 1 },
        attribution: { source: 'meta_ctwa', ad_headline: '<script>Anúncio</script>', has_ctwa_clid: true },
        conversions: { count: sold ? 1 : 0, total_cents: sold ? 12500 : 0,
          recent: sold ? [{ value_cents: 12500, created_at: '2026-11-19 15:00:00', actor_name: 'Equipe', notes: 'Venda pelo chat' }] : [] },
      });
    }) as any;
    await window.loadActiveMessages();
    assert.equal(window.document.getElementById('chatTrackingCard')!.hidden, false);
    assert.match(window.document.getElementById('chatAttributionDetails')!.textContent, /<script>Anúncio<\/script>/);
    assert.equal(window.document.querySelector('#chatAttributionDetails script'), null);
    window.document.getElementById('toggleChatConversion')!.click();
    await window.happyDOM.whenAsyncComplete();
    const form = window.document.getElementById('chatConversionForm') as any;
    form.querySelector('[name="value"]').value = '125.00';
    form.querySelector('[name="notes"]').value = 'Venda pelo chat';
    const submit = () => form.dispatchEvent(new window.SubmitEvent('submit', { cancelable: true, submitter: form.querySelector('button') }));
    submit();
    await window.happyDOM.whenAsyncComplete();
    submit();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(sent.length, 2);
    assert.ok(sent[0].key);
    assert.deepEqual(sent[0], sent[1]);
    assert.match(window.document.getElementById('chatConversionTotal')!.textContent, /125,00/);
    assert.match(window.document.getElementById('chatConversionList')!.textContent, /Venda pelo chat/);
  } finally { await window.happyDOM.close(); }
});

test('Funil fica acessível a member e Follow-up depende de módulo e administração', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js','public/js/inbox/crm.js','public/js/inbox/followup.js']);
  try {
    window.__PAZO_CONTEXT__ = {userSlug:'u_test',workspaceSlug:'ws_test'};
    window.currentAccess={modules:{crm:true,followup:true}};
    window.pazoState.currentUser={canManageWorkspace:false};
    window.fetch=(async (raw:string)=>{
      if (raw.includes('/pipeline')) return window.Response.json({
        stages:[{id:'open',name:'Novo',color:'#64748b',kind:'open'}],revision:'',lost_reasons:['Preço'],cards:[],tags:[],totals:[],page_size:50,
      });
      return window.Response.json(raw.endsWith('/jobs')?{upcoming:[],recent:[]}:{steps:[],stages:[]});
    }) as any;
    const nav=(tab:string)=>window.document.querySelector('[data-nav-tab="'+tab+'"]') as any;
    window.selectNavigationTab('crm');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view,'crm');
    assert.match(window.document.getElementById('crmBoard')!.textContent,/Novo/);
    assert.equal(nav('crm').hidden,false);
    assert.equal(nav('followup').hidden,true);
    assert.ok(window.document.getElementById('crmManageStages')!.classList.contains('hidden'));
    window.selectNavigationTab('followup');
    assert.equal(window.document.body.dataset.view,'chat');
    window.pazoState.currentUser={canManageWorkspace:true};
    window.selectNavigationTab('followup');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view,'followup');
    assert.equal(nav('followup').hidden,false);
    window.document.getElementById('followupAddStep')!.click();
    assert.match(window.document.getElementById('followupSteps')!.textContent,/Passo 1/);
    window.currentAccess.modules.followup=false;
    window.syncWorkspaceGatingUI();
    assert.equal(window.document.body.dataset.view,'chat');
    assert.equal(nav('followup').hidden,true);
  } finally {await window.happyDOM.close();}
});

test('Visão geral oferece Follow-up apenas para negócios elegíveis nos dois seletores', async () => {
  const window = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    const doc = window.document;
    window.__PAZO_CONTEXT__ = {userSlug:'u_test',workspaceSlug:''};
    window.currentUser = {slug:'u_test'};
    const destinations:string[] = [];
    window.location.assign = (url:string) => { destinations.push(url); };
    const workspaces = [
      {slug:'desativado',name:'Desativado',role:'owner',modules:{followup:false}},
      {slug:'compartilhado',name:'Compartilhado',role:'member',modules:{followup:true}},
    ];
    window.fetch = (async (url:string) => {
      assert.equal(url,'/api/workspaces');
      return window.Response.json({workspaces});
    }) as any;
    await window.loadSidebarWorkspaces();
    const followup = doc.querySelector<HTMLButtonElement>('[data-nav-tab="followup"]')!;
    doc.getElementById('whatsappMenuToggle')!.click();
    assert.equal(followup.hidden,true);
    window.history.replaceState(null,'','/u_test/dashboard#followup');
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    assert.equal(doc.body.dataset.view,'overview');
    assert.equal(window.location.hash,'');

    workspaces.push(
      {slug:'titular',name:'Titular com Follow-up',role:'owner',modules:{followup:true}},
      {slug:'administrado',name:'Administrado com Follow-up',role:'admin',modules:{followup:true}},
    );
    await window.loadSidebarWorkspaces();
    assert.equal(followup.hidden,false);
    followup.click();
    assert.equal(doc.body.dataset.view,'workspace-required');
    assert.equal(window.location.hash,'#followup');

    const slugs = (id:string) => [...doc.querySelectorAll<HTMLButtonElement>('#'+id+' [data-workspace-slug]')]
      .map(item => item.dataset.workspaceSlug);
    assert.deepEqual(slugs('workspaceRequiredList'),['titular','administrado']);
    assert.deepEqual(slugs('sidebarWorkspacesList'),['titular','administrado']);
    doc.querySelector<HTMLButtonElement>('#workspaceRequiredList [data-workspace-slug="titular"]')!.click();
    doc.getElementById('sidebarWorkspaceBtn')!.click();
    doc.querySelector<HTMLButtonElement>('#sidebarWorkspacesList [data-workspace-slug="administrado"]')!.click();
    assert.deepEqual(destinations,['/u_test/titular#followup','/u_test/administrado#followup']);

    workspaces.splice(2);
    await window.loadSidebarWorkspaces();
    assert.equal(followup.hidden,true);
    assert.equal(doc.body.dataset.view,'overview');
    assert.equal(window.location.hash,'');
    assert.deepEqual(slugs('sidebarWorkspacesList'),['desativado','compartilhado']);
  } finally { await window.happyDOM.close(); }
});

test('Visão geral abre na conta e preserva permissões de teto e relatórios', async () => {
  const window = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.__PAZO_CONTEXT__ = {userSlug:'u_test',workspaceSlug:''};
    window.history.replaceState(null,'','/u_test/dashboard');
    window.eval(fs.readFileSync('public/js/inbox/agency.js','utf8'));
    const requests: string[] = [];
    window.fetch = (async (url:string, options?:RequestInit) => {
      requests.push(url);
      if (url === '/api/auth/me') {
        assert.equal(new window.Headers(options?.headers as any).get('X-Workspace-Slug'),'');
        return window.Response.json({user:{slug:'u_test',tenantId:'',canManageWorkspace:false},access:null});
      }
      if (url === '/api/time') return window.Response.json({});
      if (url === '/api/workspaces') return window.Response.json({workspaces:[{slug:'ws_client',name:'Cliente A',role:'admin'}]});
      assert.equal(url,'/api/agency/overview?period=30d');
      return window.Response.json({
        totals:{leads:4,paid:2,organic:1,appointments:3,confirmed:2,sales:1,revenue_cents:24000},pool:null,
        workspaces:[{slug:'ws_client',name:'Cliente A',owns:false,whatsapp:'disconnected',ai_paused:false,
          metrics:{leads:4,paid:2,appointments:3,confirmed:2,sales:1,revenue_cents:24000},quota:{used:1,limit:2,state:'ok'}}],
        alerts:[{slug:'ws_client',kind:'disconnected'}],
      });
    }) as any;
    await window.init();
    await window.happyDOM.whenAsyncComplete();
    const doc=window.document;
    assert.equal(doc.body.dataset.view,'overview');
    doc.getElementById('connectionStatusTrigger')!.click();
    assert.equal(doc.getElementById('connectionStatusNeutral')!.hidden,false);
    assert.equal(doc.getElementById('connectionStatusChannels')!.hidden,true);
    assert.match(doc.getElementById('connectionStatusMessage')!.textContent,/Selecione um negócio/);
    doc.body.click();
    assert.equal(doc.getElementById('connectionStatusPopover')!.hidden,true);
    assert.equal(doc.title,'Visão geral | Pazo');
    assert.equal(doc.querySelector('h1')?.textContent,'Visão geral');
    assert.equal(doc.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),'overview');
    assert.equal(window.location.hash,'');
    assert.match(doc.getElementById('agencyAlerts')!.textContent,/Cliente A.*Desconectado/s);
    assert.equal(doc.querySelector('[data-agency-quota]'),null);
    assert.equal(doc.querySelector('#agencyRows th a')?.getAttribute('href'),'/u_test/ws_client');
    assert.equal(doc.querySelector('#agencyRows a[href$="#reports"]')?.getAttribute('href'),'/u_test/ws_client#reports');
    assert.equal(requests.filter(url=>url.startsWith('/api/agency/')).length,1);
    doc.querySelector('[data-nav-tab="reports"]')!.click();
    assert.equal(doc.body.dataset.view,'workspace-required');
    assert.match(doc.getElementById('workspaceRequiredDescription')!.textContent,/Relatórios/);
    assert.ok(!requests.includes('/api/workspace/reports'));

    window.__PAZO_CONTEXT__.workspaceSlug='ws_client';
    window.pazoState.currentUser={canManageWorkspace:true};
    window.fetch = (async (url:string) => {
      assert.equal(url,'/api/workspace/reports');
      return window.Response.json({reports:[],modules:{agenda:true,crm:false,tracking:true}});
    }) as any;
    window.selectNavigationTab('reports');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.body.dataset.view,'reports');
    assert.equal(doc.querySelector('[data-report-module="crm"]')?.getAttribute('hidden'),'');
    assert.match(doc.getElementById('workspaceReportLinks')!.textContent,/Nenhum link criado/);
  } finally { await window.happyDOM.close(); }
});

test('Conversas alterna entre canais pelo seletor e descarta polling do canal anterior', async () => {
  const window = await dom(INBOX_HTML,[source,'public/js/inbox/core.js','public/js/inbox/chat.js']);
  try {
    window.currentAccess = { can_read_history:true,can_operate:true,modules:{ agenda:true },
      channels:{ whatsapp:{ can_operate:true }, instagram:{ can_operate:true } } };
    window.applyCommercialLocks = () => {};
    window.isCrucialTrainingComplete = () => true;
    const requests:string[] = [];
    let completeOldPoll!: (response: unknown) => void;
    window.fetch = (async (url:string, init?:RequestInit) => {
      requests.push(url);
      if (url.includes('/whatsapp/conversations/sync')) return new Promise(resolve=>{ completeOldPoll=resolve; });
      if (url.includes('/instagram/conversations/sync')) {
        return window.Response.json({ active_can_send:false,active_ai_paused:false });
      }
      if (url.endsWith('/whatsapp/conversations')) {
        return window.Response.json({ conversations:[{
          id:'wa-convo',external_contact_id:'5511999990000',contact_name:'Nome WhatsApp',ai_paused:0,
        }] });
      }
      if (url.endsWith('/wa-convo/messages')) {
        return window.Response.json({ conversation:{ ai_paused:0 },messages:[] });
      }
      if (url.endsWith('/instagram/conversations')) {
        return window.Response.json({ conversations:[{
          id:'ig-convo',external_contact_id:'900',contact_name:'Nome Instagram',contact_username:'pazo.ig',ai_paused:0,can_send:1,
        }] });
      }
      if (url.endsWith('/ig-convo/messages')) {
        return window.Response.json({ conversation:{ ai_paused:0 },messages:[{
          id:8,channel:'instagram',direction:'in',body:'Minha foto',created_at:'2026-11-19 15:00:00',
          media_type:'image',media_key:'private',attachments:[{ position:1,media_type:'audio' }],
        }] });
      }
      if (url.endsWith('/ig-convo/send')) {
        assert.equal(init?.method,'POST');
        assert.equal(JSON.parse(String(init?.body)).text,'Olá pelo Insta');
        return window.Response.json({ success:true,ai_paused:true,sent_parts:1 });
      }
      throw new Error('Unexpected request: '+url);
    }) as any;
    const doc = window.document;
    window.pazoState.currentUser = {tenantId:'test',canManageWorkspace:true};
    const conversations = doc.querySelector<HTMLButtonElement>('[data-nav-tab="conversas"]')!;
    const selector = doc.querySelector<HTMLSelectElement>('#conversationChannel')!;
    conversations.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.querySelector('h1')?.textContent,'Conversas');
    assert.equal(window.location.hash,'#conversas');
    assert.equal(selector.value,'whatsapp');
    assert.equal(window.pazoState.activeConversationId,'wa-convo');
    doc.querySelector<HTMLInputElement>('#searchInput')!.value = 'Nome WhatsApp';

    const poll = window.checkSync();
    assert.ok(completeOldPoll);
    const chooseChannel = (label:string) => {
      trigger(window,'conversationChannel').click();
      [...doc.querySelectorAll<HTMLButtonElement>('[role="option"]')]
        .find(option=>option.firstElementChild?.textContent === label)!.click();
    };
    chooseChannel('Instagram');
    assert.equal(window.location.hash,'#conversas/instagram');
    assert.equal(doc.querySelector('[aria-current="page"]'),conversations);
    assert.equal(doc.querySelector<HTMLInputElement>('#searchInput')!.value,'');
    assert.equal(doc.activeElement,trigger(window,'conversationChannel'));
    await window.happyDOM.whenAsyncComplete();
    completeOldPoll(window.Response.json({ has_new_global:true,latest_id:999,active_ai_paused:true }));
    await poll;
    assert.equal(window.pazoState.activeChannel,'instagram');
    assert.equal(window.pazoState.activeConversationId,'ig-convo');
    assert.notEqual(window.pazoState.highestKnownMsgId,999);
    assert.equal(window.document.getElementById('activeContactPhone')!.innerText,'@pazo.ig');
    assert.equal(window.document.getElementById('chatAttachButton')!.hidden,false);
    assert.ok(window.document.querySelector('#messagesArea audio[src*="attachment=1"]'));

    const input = window.document.getElementById('messageInput') as any;
    input.value = 'Olá pelo Insta';
    await window.handleSendMessage(new window.Event('submit',{ cancelable:true }));
    assert.ok(requests.includes('/api/channels/instagram/conversations/ig-convo/send'));
    await window.checkSync();
    assert.equal(input.disabled,true);

    chooseChannel('WhatsApp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash,'#conversas');
    assert.equal(window.pazoState.activeChannel,'whatsapp');
    assert.equal(window.pazoState.activeConversationId,'wa-convo');
    assert.equal(doc.getElementById('chatAttachButton')!.hidden,true);

    for (const hash of ['#instagram-conversas','#whatsapp-conversas']) {
      window.history.replaceState(null,'',hash);
      window.dispatchEvent(new window.HashChangeEvent('hashchange'));
      await window.happyDOM.whenAsyncComplete();
      const instagram = hash.startsWith('#instagram');
      assert.equal(window.location.hash,instagram ? '#conversas/instagram' : '#conversas');
      assert.equal(selector.value,instagram ? 'instagram' : 'whatsapp');
      assert.equal(doc.querySelector('[aria-current="page"]'),conversations);
    }
  } finally { await window.happyDOM.close(); }
});

test('Estúdio salva o Instagram no canal selecionado sem recarregar os dados editados do negócio', async () => {
  const window = await dom(INBOX_HTML,['public/js/inbox/core.js','public/js/inbox/training.js']);
  try {
    window.currentAccess = { modules:{ agenda:false } };
    window.loadOnboarding = async () => true;
    const calls:string[] = [];
    window.fetch = (async (url:string,init?:RequestInit) => {
      calls.push(url);
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        assert.equal(url,'/api/channels/instagram/config');
        assert.equal(patch.tone,'clinico');
        assert.equal(patch.response_delay_seconds,15);
        assert.equal('voice_replies' in patch,false);
        assert.equal('voice_id' in patch,false);
        return window.Response.json({ config:patch });
      }
      if (url === '/api/business/config') return window.Response.json({ config:{ clinic_name:'Negócio' } });
      return window.Response.json({ config:url.includes('/instagram/') ? { tone:'clinico',response_delay_seconds:15 }
        : { tone:'acolhedor',voice_replies:true,voice_id:'voz-test' } });
    }) as any;
    await window.loadClinicConfig();
    const field = (id:string) => window.document.getElementById(id) as any;
    field('cfgAddress').value='Edição em andamento';
    window.pazoState.currentUser = {tenantId:'test',canManageWorkspace:true};
    window.selectNavigationTab('instagram-parametros');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash,'#instagram-parametros');
    assert.equal(window.document.getElementById('studioChannel'),null);
    assert.equal(field('cfgAddress').value,'Edição em andamento');
    assert.equal(field('studioVoiceOptions').hidden,true);
    assert.equal(field('cfgTone').value,'clinico');
    await window.saveClinicConfig();
    assert.equal(calls.filter(url=>url==='/api/business/config').length,1);
    assert.equal(calls.filter(url=>url==='/api/channels/instagram/config').length,2);
  } finally { await window.happyDOM.close(); }
});

test('Visão geral agrega negócios e mantém filtros, alertas, teto e marca', async () => {
  const window = await dom(inboxHtml(undefined,'u_test',''),['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.__PAZO_CONTEXT__ = {userSlug:'u_test',workspaceSlug:''};
    window.history.replaceState(null,'','/u_test/dashboard');
    window.eval(fs.readFileSync('public/js/inbox/agency.js','utf8'));
    const requests:string[] = [];
    const totals = {leads:5,paid:1,organic:0,appointments:0,confirmed:0,sales:0,revenue_cents:0};
    let onlyMember = false;
    window.fetch = (async (url: string) => {
      requests.push(url);
      if (onlyMember) {
        if (url==='/api/workspaces') return window.Response.json({workspaces:[{slug:'ws_c',name:'Negócio C',role:'member'}]});
        assert.equal(url,'/api/agency/overview?period=7d');
        return window.Response.json({totals:{...totals,leads:0,paid:0},pool:null,alerts:[],workspaces:[]});
      }
      if (url==='/api/workspaces') return window.Response.json({workspaces:[
        {slug:'ws_a',name:'Negócio A',role:'admin'}, {slug:'ws_b',name:'Negócio B',role:'owner'},
        {slug:'ws_c',name:'Negócio C',role:'member'},
      ]});
      if (url==='/api/agency/branding') return window.Response.json({agency_name:'Minha agência'});
      assert.match(url,/^\/api\/agency\/overview\?period=(30d|7d)$/);
      return window.Response.json({totals,pool:{used:2,limit:10,allocated:10},alerts:[{slug:'ws_a',kind:'error',channel:'instagram'}],
        workspaces:[
          {slug:'ws_a',name:'Negócio A',owns:false,whatsapp:'connected',instagram:'error',metrics:totals,quota:{limit:null,used:2,state:'ok'}},
          {slug:'ws_b',name:'Negócio B',owns:true,whatsapp:'disconnected',instagram:'unconfigured',metrics:totals,quota:{limit:10,used:0,state:'ok'}},
        ]});
    }) as any;
    await window.loadSidebarWorkspaces();
    window.selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    const rowLinks = () => [...doc.querySelectorAll('#agencyRows th a')].map(link => link.getAttribute('href'));
    assert.deepEqual(rowLinks(),['/u_test/ws_a','/u_test/ws_b']);
    assert.match(doc.getElementById('agencyRows')!.textContent,/Instagram · Falha na conexão/);
    assert.equal(doc.querySelector('#agencyAlerts a')?.getAttribute('href'),'/u_test/ws_a#instagram-conexao');
    assert.equal(doc.querySelector('#agencyRows [data-agency-quota]')?.getAttribute('data-agency-quota'),'ws_b');
    assert.equal(doc.getElementById('agencyPoolPanel')!.hidden,false);
    assert.equal(doc.getElementById('agencyBrandPanel')!.hidden,false);
    assert.match(doc.getElementById('sidebarWorkspacesList')!.textContent,/Negócio C/);

    const search=doc.getElementById('agencySearch') as any;
    search.value='negócio b';
    search.dispatchEvent(new window.Event('input'));
    assert.deepEqual(rowLinks(),['/u_test/ws_b']);
    search.value='';
    const status=doc.getElementById('agencyFilter') as any;
    status.value='alerts';
    status.dispatchEvent(new window.Event('change'));
    assert.deepEqual(rowLinks(),['/u_test/ws_a']);
    const period=doc.getElementById('agencyPeriod') as any;
    period.value='7d';
    period.dispatchEvent(new window.Event('change'));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(requests.filter(url=>url.startsWith('/api/agency/')),[
      '/api/agency/overview?period=30d','/api/agency/branding','/api/agency/overview?period=7d',
    ]);
    assert.equal(window.location.href,'https://unit.invalid/u_test/dashboard');

    onlyMember = true;
    await window.loadSidebarWorkspaces();
    await window.loadOverviewView();
    assert.equal(doc.getElementById('overviewEmptyState')!.hidden,true);
    assert.match(doc.getElementById('agencyStatus')!.textContent,/Você ainda não gerencia nenhum negócio/);
    assert.deepEqual(rowLinks(),[]);
    assert.match(doc.getElementById('sidebarWorkspacesList')!.textContent,/Negócio C/);
  } finally { await window.happyDOM.close(); }
});

test('linhas de status de conexão abrem somente a página e o endpoint do canal clicado', async () => {
  const window = await dom(INBOX_HTML,['public/js/inbox/core.js','public/js/inbox/settings.js']);
  try {
    window.__PAZO_CONTEXT__ = {userSlug:'u_test',workspaceSlug:'ws_a'};
    window.pazoState.currentUser = {tenantId:'ws_a',canManageWorkspace:true};
    window.currentAccess = {channels:{whatsapp:{connected:false},instagram:{connected:true}}};
    window.syncWorkspaceGatingUI();
    const doc = window.document;
    const clickChannel = (channel: string) => {
      doc.getElementById('connectionStatusTrigger')!.click();
      doc.querySelector<HTMLButtonElement>(`[data-connection-channel="${channel}"]`)!.click();
      assert.equal(doc.getElementById('connectionStatusPopover')!.hidden,true);
    };
    const requests:string[] = [];
    window.fetch = (async (path: string) => {
      requests.push(path);
      if (path==='/api/channels/instagram/status') return window.Response.json({
        instagram:{configured:true,status:'connected',username:'conta',display_name:'Conta'},
      });
      assert.equal(path,'/api/clinic/whatsapp/status');
      return window.Response.json({whatsapp:{configured:false},canManageWorkspace:true});
    }) as any;
    clickChannel('instagram');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash,'#instagram-conexao');
    assert.ok(!window.document.getElementById('viewInstagramSettings')!.classList.contains('hidden'));
    assert.ok(window.document.getElementById('viewSettings')!.classList.contains('hidden'));
    assert.deepEqual(requests,['/api/channels/instagram/status']);
    clickChannel('whatsapp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash,'#whatsapp-conexao');
    assert.ok(window.document.getElementById('viewInstagramSettings')!.classList.contains('hidden'));
    assert.ok(!window.document.getElementById('viewSettings')!.classList.contains('hidden'));
    assert.deepEqual(requests,['/api/channels/instagram/status','/api/clinic/whatsapp/status']);
  } finally { await window.happyDOM.close(); }
});
