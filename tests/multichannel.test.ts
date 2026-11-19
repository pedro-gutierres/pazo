import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MockD1Database } from './d1-mock';
import { patchTenantConfig, getTenantConfig, isCrucialConfigComplete, createAppointmentFromConversation } from '../src/db';
import { channelConfig } from '../src/channel-config';
import { ensureConversation, claimChannelInbound, channelMessages, listChannelConversations,
  channelSyncState, setChannelAiPaused, conversationForTenant } from '../src/channel-conversations';
import { buildSystemPromptParts } from '../src/prompt';
import worker from '../src/index';
import { createSessionToken } from '../src/auth';
import type { Env } from '../src/types';

const migrations = path.resolve('migrations');
function setup() { const db=new MockD1Database(); db.applyMigrations(migrations); return db; }

test('migrates legacy WhatsApp data without changing IDs, media, appointments or unknown config',async()=>{
  const db=new MockD1Database();
  for(const file of fs.readdirSync(migrations).filter(f=>f.endsWith('.sql') && f<'0026_').sort())
    db.sqlite.exec(fs.readFileSync(path.join(migrations,file),'utf8'));
  const oldConfig={clinic_name:'Clínica antiga',tone:'clinico',voice_replies:true,
    hours:'Segunda 09h',initial_consultation:{duration:'30 min'},
    procedure_items:[{name:'Consulta',duration:'30 min'}],unknown_field:{keep:1}};
  db.sqlite.prepare('INSERT INTO tenants(id,name,phone_number_id,bot_config) VALUES(?,?,?,?)')
    .run('old','Clínica antiga','phone-old',JSON.stringify(oldConfig));
  db.sqlite.prepare(`INSERT INTO messages(id,tenant_id,contact_wa_id,direction,wa_message_id,body,media_key)
    VALUES(?,?,?,?,?,?,?)`).run(42,'old','5511999','in','wamid-old','Olá','media-old');
  db.sqlite.prepare('INSERT INTO conversation_states(tenant_id,contact_wa_id,ai_paused) VALUES(?,?,?)').run('old','5511999',1);
  db.sqlite.prepare(`INSERT INTO appointments(id,tenant_id,contact_wa_id,patient_name,scheduled_at) VALUES(?,?,?,?,?)`)
    .run(73,'old','5511999','Pessoa','2027-01-01 09:00');
  for(const file of fs.readdirSync(migrations).filter(f=>f.endsWith('.sql') && f>='0026_').sort())
    db.sqlite.exec(fs.readFileSync(path.join(migrations,file),'utf8'));
  const msg=await db.prepare('SELECT * FROM messages WHERE id=42').first<any>();
  const appointment=await db.prepare('SELECT * FROM appointments WHERE id=73').first<any>();
  assert.equal(msg.media_key,'media-old');
  assert.equal(msg.channel,'whatsapp');
  assert.ok(msg.conversation_id);
  assert.equal(appointment.origin_conversation_id,msg.conversation_id);
  assert.equal((await db.prepare('SELECT ai_paused FROM conversations WHERE id=?1').bind(msg.conversation_id).first<any>()).ai_paused,1);
  const cfg=JSON.parse((await db.prepare('SELECT bot_config FROM tenants WHERE id=?1').bind('old').first<any>()).bot_config);
  assert.deepEqual(cfg.unknown_field,{keep:1});
  assert.equal(cfg.channels.whatsapp.tone,'clinico');
  assert.equal(cfg.channels.whatsapp.voice_replies,true);
  assert.equal(cfg.tone,undefined);
  assert.equal(cfg.voice_replies,undefined);
});

test('business and channel saves preserve each other and channel prompt overrides legacy fields',async()=>{
  const db=setup();
  const initial={clinic_name:'Uma clínica',channels:{whatsapp:{tone:'acolhedor'}},hours:'Segunda 09h',
    initial_consultation:{duration:'30 min'},procedure_items:[{name:'Consulta',duration:'30 min'}],future:{keep:true}};
  await db.prepare('INSERT INTO tenants(id,name,phone_number_id,bot_config) VALUES(?1,?2,?3,?4)')
    .bind('a','Uma clínica','phone-a',JSON.stringify(initial)).run();
  await patchTenantConfig(db as any,'a','channel',{tone:'clinico',voice_replies:true});
  const afterBusiness=await patchTenantConfig(db as any,'a','business',{address:'Rua Nova',clinic_name:'Novo nome'});
  assert.equal(channelConfig(afterBusiness,'whatsapp').tone,'clinico');
  assert.equal(afterBusiness.address,'Rua Nova');
  assert.deepEqual((afterBusiness as any).future,{keep:true});
  assert.equal((await db.prepare('SELECT name FROM tenants WHERE id=?1').bind('a').first<any>()).name,'Novo nome');
  assert.equal(isCrucialConfigComplete(afterBusiness),true);
  const prompt=buildSystemPromptParts(afterBusiness,{nowBrasiliaStr:'agora'}).staticPrompt;
  assert.ok(prompt.indexOf('INFORMAÇÕES E POLÍTICAS DO NEGÓCIO') < prompt.indexOf('INSTRUÇÕES DE ATENDIMENTO DO CANAL'));
  assert.ok(prompt.includes('Rua Nova'));
  assert.ok(prompt.includes('Técnico, seguro e objetivo'));
  assert.ok(!prompt.includes('future'));
  assert.equal((await getTenantConfig(db as any,'a'))?.channels?.whatsapp?.voice_replies,true);
});

test('conversation identity isolates businesses, channels and two accounts of one channel',async()=>{
  const db=setup();
  for(const [id,phone] of [['a','phone-a'],['b','phone-b']])
    await db.prepare('INSERT INTO tenants(id,name,phone_number_id,bot_config) VALUES(?1,?2,?3,?4)')
      .bind(id,id,phone,JSON.stringify({clinic_name:id})).run();
  const a1=await ensureConversation(db as any,'a','whatsapp','phone-a','same');
  const a2=await ensureConversation(db as any,'a','whatsapp','phone-a2','same');
  const ig=await ensureConversation(db as any,'a','instagram','ig-a','same');
  const b=await ensureConversation(db as any,'b','whatsapp','phone-b','same');
  assert.equal(new Set([a1.id,a2.id,ig.id,b.id]).size,4);
  assert.equal(await claimChannelInbound(db as any,a1,'wa-1','WhatsApp A1'),'new');
  assert.equal(await claimChannelInbound(db as any,a2,'wa-2','WhatsApp A2'),'new');
  assert.equal(await claimChannelInbound(db as any,ig,'provider-1','Instagram'),'new');
  assert.equal(await claimChannelInbound(db as any,ig,'provider-1','Instagram'),'retry');
  assert.equal(await claimChannelInbound(db as any,b,'wa-3','WhatsApp B'),'new');
  assert.equal((await channelMessages(db as any,'a','whatsapp',a1.id))?.messages.length,1);
  assert.equal((await channelMessages(db as any,'a','whatsapp',a2.id))?.messages.length,1);
  assert.equal((await listChannelConversations(db as any,'a','whatsapp')).length,2);
  assert.equal((await listChannelConversations(db as any,'a','instagram')).length,1);
  assert.equal(await conversationForTenant(db as any,'b','whatsapp',a1.id),null);
  assert.equal(await channelMessages(db as any,'a','whatsapp',ig.id),null);
  assert.equal(await setChannelAiPaused(db as any,'a','whatsapp',a1.id,true),true);
  assert.equal((await conversationForTenant(db as any,'a','whatsapp',a2.id))?.ai_paused,0);
  assert.ok((await channelSyncState(db as any,'a','whatsapp',a1.id))!.active_latest_id>0);
  assert.equal(await channelSyncState(db as any,'a','whatsapp',ig.id),null);
  const professional = await db.prepare(`INSERT INTO professionals(tenant_id,name,working_days,start_hour,end_hour)
    VALUES ('a','Equipe','[0,1,2,3,4,5,6]','08:00','18:00')`).run();
  assert.equal((await createAppointmentFromConversation(db as any,'a',ig.id,'Pessoa','Consulta','2027-01-01 09:00',
    'agendado','','30 min',professional.meta.last_row_id,'Equipe')).success,true);
  const appointment=await db.prepare("SELECT contact_wa_id,origin_channel,origin_conversation_id FROM appointments WHERE tenant_id='a'").first<any>();
  assert.equal(appointment.contact_wa_id,null);
  assert.equal(appointment.origin_channel,'instagram');
  assert.equal(appointment.origin_conversation_id,ig.id);
});

test('separate authenticated save routes preserve business and WhatsApp values',async()=>{
  const db=setup();
  const initial={clinic_name:'Teste',channels:{whatsapp:{tone:'acolhedor'}},unknown:{value:7},hours:'Segunda 09h',
    initial_consultation:{duration:'30 min'},procedure_items:[{name:'Consulta',duration:'30 min'}]};
  await db.prepare('INSERT INTO tenants(id,name,phone_number_id,bot_config) VALUES(?1,?2,?3,?4)')
    .bind('tenant','Teste','phone-tenant',JSON.stringify(initial)).run();
  const inserted=await db.prepare("INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('tenant','admin@test.com','hash','Admin','user')").run();
  const userId=inserted.meta.last_row_id;
  await db.prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='tenant'").bind(userId).run();
  const env={DB:db as any,AUTH_SECRET:'test-secret-long-enough',INBOX:{send:async()=>{}},META_APP_SECRETS:'secret'} as Env;
  const session=await createSessionToken({userId,tenantId:'tenant',email:'admin@test.com',name:'Admin',role:'user'},env.AUTH_SECRET);
  const cookie='auth_session='+session;
  const request=(path:string,method:string,body?:unknown)=>worker.fetch(new Request('https://pazo.test'+path,{
    method,headers:{cookie,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})
  }),env);
  const channel=await request('/api/channels/whatsapp/config','PATCH',{tone:'sofisticado',voice_replies:true});
  assert.equal(channel.status,200);
  const business=await request('/api/business/config','PATCH',{address:'Rua Um',clinic_name:'Teste Novo'});
  assert.equal(business.status,200);
  const config=(await (await request('/api/business/config','GET')).json() as any).config;
  const whatsapp=(await (await request('/api/channels/whatsapp/config','GET')).json() as any).config;
  assert.equal(config.address,'Rua Um');
  assert.equal(whatsapp.tone,'sofisticado');
  assert.equal(config.channels.whatsapp.voice_replies,true);
  assert.deepEqual(config.unknown,{value:7});
  assert.equal((await db.prepare("SELECT name FROM tenants WHERE id='tenant'").first<any>()).name,'Teste Novo');
  assert.equal((await request('/api/channels/whatsapp/config','PATCH',{clinical_rules:'Canal contraditório'})).status,400);
  assert.equal((await request('/api/business/config','PATCH',{tone:'clinico'})).status,400);

});

test('channel conversation API uses IDs and rejects another business or channel',async()=>{
  const db=setup();
  for (const id of ['a','b']) await db.prepare('INSERT INTO tenants(id,name,phone_number_id,bot_config) VALUES(?1,?1,?2,?3)')
    .bind(id,'phone-'+id,JSON.stringify({clinic_name:id})).run();
  const a=await ensureConversation(db as any,'a','whatsapp','phone-a','same');
  const ig=await ensureConversation(db as any,'a','instagram','ig-a','same');
  const other=await ensureConversation(db as any,'b','whatsapp','phone-b','same');
  await claimChannelInbound(db as any,a,'wa-a','Olá');
  await claimChannelInbound(db as any,ig,'ig-a-1','Direct');
  await claimChannelInbound(db as any,other,'wa-b','Privado');
  const inserted=await db.prepare("INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('a','a@test.com','hash','A','user')").run();
  await db.prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='a'").bind(inserted.meta.last_row_id).run();
  const env={DB:db as any,AUTH_SECRET:'test-secret-long-enough',INBOX:{send:async()=>{}},META_APP_SECRETS:'secret'} as Env;
  const token=await createSessionToken({userId:inserted.meta.last_row_id,tenantId:'a',email:'a@test.com',name:'A',role:'user'},env.AUTH_SECRET);
  const call=(path:string,method='GET',body?:unknown)=>worker.fetch(new Request('https://pazo.test'+path,{
    method,headers:{cookie:'auth_session='+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})
  }),env);
  const list=await call('/api/channels/whatsapp/conversations');
  assert.equal(list.status,200);
  assert.deepEqual(((await list.json()) as any).conversations.map((c:any)=>c.id),[a.id]);
  const detail=await call(`/api/channels/whatsapp/conversations/${a.id}/messages`);
  assert.equal(((await detail.json()) as any).messages[0].body,'Olá');
  assert.equal((await call(`/api/channels/whatsapp/conversations/${ig.id}/messages`)).status,404);
  assert.equal((await call(`/api/channels/whatsapp/conversations/${other.id}/messages`)).status,404);
  const sync=await call(`/api/channels/whatsapp/conversations/sync?active_conversation_id=${a.id}&last_id=0`);
  assert.equal(((await sync.json()) as any).has_new_global,true);
  const pause=await call(`/api/channels/whatsapp/conversations/${a.id}/pause`,'POST',{paused:true});
  assert.equal(pause.status,200);
  assert.equal((await conversationForTenant(db as any,'a','whatsapp',a.id))?.ai_paused,1);
});

test('WhatsApp conversation API sends, pauses and clears only the selected account',async()=>{
  const db=setup();
  await db.prepare(`INSERT INTO tenants(id,name,phone_number_id,bot_config,access_token_enc)
    VALUES('a','A','phone-current','{"clinic_name":"A"}','token-test')`).run();
  const current=await ensureConversation(db as any,'a','whatsapp','phone-current','same');
  const previous=await ensureConversation(db as any,'a','whatsapp','phone-previous','same');
  await claimChannelInbound(db as any,current,'in-current','Oi');
  await claimChannelInbound(db as any,previous,'in-previous','Antigo');
  const inserted=await db.prepare("INSERT INTO users(tenant_id,email,password_hash,name,role) VALUES('a','a@test.com','hash','A','user')").run();
  await db.prepare("UPDATE tenants SET owner_user_id=?1 WHERE id='a'").bind(inserted.meta.last_row_id).run();
  const env={DB:db as any,AUTH_SECRET:'test-secret-long-enough',INBOX:{send:async()=>{}},META_APP_SECRETS:'secret',GRAPH_VERSION:'v26.0'} as Env;
  const token=await createSessionToken({userId:inserted.meta.last_row_id,tenantId:'a',email:'a@test.com',name:'A',role:'user'},env.AUTH_SECRET);
  const call=(id:string,action:string,body:unknown)=>worker.fetch(new Request(`https://pazo.test/api/channels/whatsapp/conversations/${id}/${action}`,{
    method:'POST',headers:{cookie:'auth_session='+token,'content-type':'application/json'},body:JSON.stringify(body)
  }),env);
  const original=globalThis.fetch;
  const calls:string[]=[];
  globalThis.fetch=async input=>{calls.push(String(input));return new Response(JSON.stringify({messages:[{id:'out-current'}]}),{status:200});};
  try {
    const sent=await call(current.id,'send',{text:'Olá'});
    assert.equal(sent.status,200);
    assert.equal(((await sent.json()) as any).whatsapp_sent,true);
    assert.equal(calls.length,1);
    assert.ok(calls[0].includes('/phone-current/messages'));
    assert.equal((await conversationForTenant(db as any,'a','whatsapp',current.id))?.ai_paused,1);
    const old=await call(previous.id,'send',{text:'Teste'});
    assert.equal(((await old.json()) as any).whatsapp_sent,false);
    assert.equal(calls.length,1);
    assert.equal((await channelMessages(db as any,'a','whatsapp',previous.id))?.messages.length,2);
    assert.equal((await call(current.id,'clear',{})).status,200);
    assert.equal((await channelMessages(db as any,'a','whatsapp',current.id))?.messages.length,0);
    assert.equal((await channelMessages(db as any,'a','whatsapp',previous.id))?.messages.length,2);
  } finally { globalThis.fetch=original; }
});
