import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import worker from '../src/index';
import { createSessionToken } from '../src/auth';
import { getTenantById } from '../src/db';
import { finishPlanUsage, reservePlanUsage } from '../src/plans';
import { aggregateMetrics, periodRange } from '../src/repositories/agency';
import { disconnectTenantWhatsApp } from '../src/repositories/business';
import { flushWhatsAppAlerts, observeWhatsAppSend, recordWhatsAppHealth } from '../src/whatsapp-health';
import { sendText } from '../src/whatsapp';
import type { Env } from '../src/types';
import { MockD1Database } from './d1-mock';

function setup(beforeStage5 = false) {
  const db = new MockD1Database();
  for (const migration of fs.readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) {
    if (!beforeStage5 || !migration.startsWith('0033')) db.sqlite.exec(fs.readFileSync('migrations/'+migration,'utf8'));
  }
  const logoObjects = new Map<string, { bytes: Uint8Array; mime: string }>();
  const env: Env = {
    DB:db, INBOX:{} as Queue, AUTH_SECRET:'agency-test-secret', GRAPH_VERSION:'v26.0',
    META_APP_SECRETS:'secret', WA_VERIFY_TOKEN:'token', ANTHROPIC_API_KEY:'test', CLAUDE_MODEL:'test', CLAUDE_EFFORT:'low',
    MEDIA_BUCKET:{
      async put(key: string, bytes: Uint8Array, options: R2PutOptions) {
        logoObjects.set(key,{bytes,mime:options.httpMetadata!['contentType']});
      },
      async get(key: string) {
        const logo = logoObjects.get(key);
        return logo ? {body:logo.bytes,httpMetadata:{contentType:logo.mime}} : null;
      },
      async delete(key: string) { logoObjects.delete(key); },
    } as unknown as R2Bucket,
  } as Env;
  const addUser = (id: number) => db.sqlite.prepare('INSERT INTO users(id,tenant_id,email,password_hash,name,slug) VALUES(?,?,?,?,?,?)')
    .run(id,'',`user${id}@example.test`,'hash','Conta '+id,'u_account'+id);
  const addWorkspace = (id: string, userId: number) => db.sqlite.prepare(
    'INSERT INTO tenants(id,slug,name,phone_number_id,owner_user_id) VALUES(?,?,?,?,?)',
  ).run(id,id,'Negócio '+id,'unconfigured:'+id,userId);
  addUser(1); addUser(2); addUser(3);
  addWorkspace('clienta',1); addWorkspace('clientb',1); addWorkspace('other',3);
  db.sqlite.exec("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES('clienta',2,'admin'),('clientb',2,'member')");
  return {db,env,logoObjects,addWorkspace};
}

async function cookie(env: Env, userId: number) {
  return 'auth_session='+await createSessionToken({userId,tenantId:'',name:'Conta',email:`user${userId}@example.test`,role:'user'},env.AUTH_SECRET);
}

async function api(env: Env, path: string, headers?: HeadersInit, method = 'GET', body?: BodyInit) {
  return worker.fetch(new Request('https://pazo.test'+path,{headers,method,body}),env);
}
const json = (body: unknown) => JSON.stringify(body);
const quotaUrl = (workspace: string) => '/api/agency/workspaces/'+workspace+'/quota';
const reportPath = '/api/workspace/reports';

test('0033 backfills configured connections without opening incidents or setting a quota', () => {
  const {db} = setup(true);
  db.sqlite.exec("UPDATE tenants SET wa_connected_at='2026-01-01 00:00:00',access_token_enc='test' WHERE id='clienta'");
  db.sqlite.exec(fs.readFileSync('migrations/0033_agency_control_tower_and_reports.sql','utf8'));
  const read = db.sqlite.prepare('SELECT wa_health_status,monthly_responses_limit FROM tenants WHERE id=?');
  assert.deepEqual({...read.get('clienta')},{wa_health_status:'connected',monthly_responses_limit:null});
  assert.equal(read.get('clientb')?.wa_health_status,'disconnected');
  assert.equal(db.sqlite.prepare('SELECT count(*) AS size FROM whatsapp_health_alerts').get()?.size,0);
});

test('quota guards reserve atomically with scoped limits, releases, and account precedence', async () => {
  const {db,env} = setup();
  const a = (await getTenantById(env.DB,'clienta'))!;
  const b = (await getTenantById(env.DB,'clientb'))!;
  db.sqlite.exec("UPDATE tenants SET monthly_responses_limit=1 WHERE id='clienta'");
  const burst = await Promise.all(Array.from({length:8},(_,index) => reservePlanUsage(env,a,'responses','r'+index)));
  assert.equal(burst.filter(value => value==='reserved').length,1);
  assert.equal(burst.filter(value => value==='workspace_limit').length,7);
  await finishPlanUsage(env,a.id,'responses','r'+burst.indexOf('reserved'),true);
  assert.equal(await reservePlanUsage(env,a,'responses','capacity'), 'reserved');
  assert.equal(await reservePlanUsage(env,b,'responses','bulk',49),'reserved');
  assert.equal(await reservePlanUsage(env,a,'responses','account-full'),'limit');
  db.sqlite.exec("UPDATE tenants SET monthly_responses_limit=0 WHERE id='other'");
  const other = (await getTenantById(env.DB,'other'))!;
  assert.equal(await reservePlanUsage(env,other,'responses','zero'),'workspace_limit');
  assert.equal(await reservePlanUsage(env,other,'transcription','voice-input'),'reserved');
  db.sqlite.exec("UPDATE plan_usage SET month='2000-01', reserved_at='2000-01-01T03:00:00.000Z'");
  assert.equal(await reservePlanUsage(env,a,'responses','next-window'),'reserved');
});

test('overview is account-scoped, uses a constant number of queries, and separates invited admins', async () => {
  const {db,env,addWorkspace} = setup();
  const owner = {cookie:await cookie(env,1)};
  const admin = {cookie:await cookie(env,2),'X-Workspace-Slug':'clienta'};
  const member = {...admin,'X-Workspace-Slug':'clientb'};
  const response = await api(env,quotaUrl('clienta'),owner,'PATCH',json({monthly_responses_limit:2}));
  assert.equal(response.status,200);
  const tenant = (await getTenantById(env.DB,'clienta'))!;
  assert.equal(await reservePlanUsage(env,tenant,'responses','dashboard',2),'reserved');
  const denied = await api(env,quotaUrl('clienta'),admin,'PATCH',json({monthly_responses_limit:0}));
  assert.equal(denied.status,403);
  assert.equal((await api(env,'/api/agency/branding',admin,'PATCH',json({agency_name:'Outra'}))).status,403);
  assert.equal((await api(env,reportPath,member,'POST',json({period_type:'rolling_30d'}))).status,403);
  const guest = await (await api(env,'/api/agency/overview',admin)).json() as any;
  assert.deepEqual(guest.workspaces.map((row:any) => row.slug),['clienta']);
  assert.equal(guest.pool,null);
  assert.deepEqual(guest.alerts,[{slug:'clienta',kind:'exhausted'}]);
  const original = db.prepare.bind(db);
  let queries = 0;
  db.prepare = (sql: string) => { queries++; return original(sql); };
  for (const size of [5,25,52]) {
    const current = db.sqlite.prepare('SELECT count(*) AS total FROM tenants WHERE owner_user_id=1').get()?.total as number;
    for (let i=current;i<size;i++) addWorkspace('extra'+i,1);
    queries = 0;
    const payload = await (await api(env,'/api/agency/overview',owner)).json() as any;
    assert.equal(queries,5);
    assert.equal(payload.workspaces.length,size);
    assert.equal(payload.pool.allocated,2);
    assert.equal(payload.pool.used,2);
  }
});

test('public report shares aggregates, safe labels and logo, and expires or revokes both routes', async () => {
  const {db,env,logoObjects} = setup();
  const owner = {cookie:await cookie(env,1),'X-Workspace-Slug':'clienta'};
  const admin = {cookie:await cookie(env,2),'X-Workspace-Slug':'clienta'};
  const brand = '/api/agency/branding';
  assert.equal((await api(env,brand,owner,'PATCH',json({agency_name:'Agência & Marca',accent_color:'#992255'}))).status,200);
  const logo = '/api/agency/branding/logo';
  assert.equal((await api(env,logo,{...owner,'Content-Type':'image/svg+xml'},'POST','<svg/>')).status,415);
  assert.equal((await api(env,logo,{...owner,'Content-Type':'image/png'},'POST',new Uint8Array(512*1024+1))).status,415);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jE2sAAAAASUVORK5CYII=','base64');
  assert.equal((await api(env,logo,{...owner,'Content-Type':'image/png'},'POST',png)).status,200);
  assert.equal(logoObjects.size,1);
  db.sqlite.exec(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id) VALUES('clienta','whatsapp','account');
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_name,crm_entered_at,lost_reason)
    SELECT 'private-conversation','clienta','whatsapp',id,'5511999998888','Nome Confidencial','2026-03-01T03:00:00.000Z','Texto privado'
    FROM channel_accounts WHERE tenant_id='clienta';
    INSERT INTO conversation_attributions(id,tenant_id,conversation_id,source_type,source_message_id,ad_source_id,ctwa_clid,occurred_at)
    VALUES('private-attribution','clienta','private-conversation','meta_ctwa','private-message','private-campaign','private-click','2026-03-01T03:00:00.000Z');
    INSERT INTO conversation_conversions(id,tenant_id,conversation_id,actor_name,value_cents,notes,created_at)
    VALUES('private-sale','clienta','private-conversation','Nome Confidencial',12345,'Observação confidencial','2026-03-05 10:00:00'),
      ('private-sale-2','clienta','private-conversation','Nome Confidencial',500,'Observação confidencial','2026-03-05 10:10:00');
    UPDATE conversations SET crm_stage_id=(SELECT id FROM crm_stages WHERE tenant_id='clienta' AND kind='lost')
      WHERE id='private-conversation';
    INSERT INTO appointments(tenant_id,contact_wa_id,patient_name,status,scheduled_at,created_at,confirmed_at)
    VALUES('clienta','5511999998888','Nome Confidencial','cancelado','2026-03-09 18:00:00','2026-03-02 11:00:00','2026-03-03 12:00:00');`);
  const draft = json({period_type:'fixed_month',month:'2026-03'});
  const preview = await api(env,reportPath+'/preview',admin,'POST',draft);
  assert.equal(preview.status,200);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM workspace_reports').get()?.total,0);
  const created = await api(env,reportPath,admin,'POST',draft);
  assert.equal(created.status,201);
  const {id,url} = await created.json() as {id:string;url:string};
  assert.match(url,/^\/r\/[a-zA-Z0-9_-]{32}$/);
  const publicLogo = '/api/public/report-logo/'+url.slice(3);
  const share = await api(env,url);
  assert.equal(share.status,200);
  assert.equal(share.headers.get('cache-control'),'private, no-store');
  assert.equal(share.headers.get('referrer-policy'),'no-referrer');
  assert.equal(share.headers.get('x-robots-tag'),'noindex, nofollow');
  const html = await share.text();
  assert.match(html,/Agência &amp; Marca/);
  assert.match(html,/#992255/);
  assert.match(html,/Campanha 1/);
  assert.match(html,/Outros/);
  assert.match(html,/100%/);
  assert.match(html,/128,45/);
  assert.doesNotMatch(html,/Nome Confidencial|5511999998888|private-|Texto privado|Observação confidencial|user1@example.test/);
  const image = await api(env,publicLogo);
  assert.equal(image.headers.get('Content-Type'),'image/png');
  assert.equal(image.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.equal((await api(env,url,undefined,'HEAD')).status,200);
  assert.equal(db.sqlite.prepare('SELECT view_count FROM workspace_reports').get()?.view_count,1);
  assert.equal((await api(env,reportPath+'/'+id,{...owner,'X-Workspace-Slug':'clientb'},'DELETE')).status,404);
  assert.equal((await api(env,reportPath+'/'+id,admin,'DELETE')).status,200);
  assert.equal((await api(env,url)).status,404);
  assert.equal((await api(env,publicLogo)).status,404);
  const expiring = await (await api(env,reportPath,owner,'POST',draft)).json() as {id:string;url:string};
  db.sqlite.prepare("UPDATE workspace_reports SET expires_at='2001-01-01T00:00:00.000Z' WHERE id=?").run(expiring.id);
  assert.equal((await api(env,expiring.url)).status,404);
  assert.equal((await api(env,'/api/public/report-logo/'+expiring.url.slice(3))).status,404);
  assert.equal((await api(env,logo,owner,'DELETE')).status,200);
  assert.equal(logoObjects.size,0);
  const range = periodRange('today',Date.parse('2026-03-02T02:00:00Z'))!;
  assert.deepEqual(range,{start:'2026-03-01T03:00:00.000Z',end:'2026-03-02T03:00:00.000Z'});
  const metrics = (await aggregateMetrics(env.DB,{workspaceId:'clienta'},range)).get('clienta');
  assert.equal(metrics?.leads,1);
  assert.equal(metrics?.sales,0);
});

test('WhatsApp health handles credential revocation, retries email once per incident and rejects stale connection results', async t => {
  const {db,env} = setup();
  env.RESEND_API_KEY = 'resend-test';
  db.sqlite.exec("UPDATE tenants SET phone_number_id='12345',access_token_enc='a',wa_health_status='connected' WHERE id='clienta'");
  const metaCalls: string[] = [];
  const emailKeys: string[] = [];
  t.mock.method(globalThis,'fetch',async (input: string, init: RequestInit) => {
    if (String(input).includes('resend.com')) {
      emailKeys.push(new Headers(init.headers).get('idempotency-key')!);
      return emailKeys.length===1 ? new Response('temporarily unavailable',{status:503})
        : Response.json({id:'accepted'});
    }
    metaCalls.push(input);
    return Response.json({error:{code:190}},{status:401});
  });
  const connection = (await getTenantById(env.DB,'clienta'))!;
  const attempt = () => observeWhatsAppSend(env,connection,() => sendText(env,'12345','a','100000','teste'));
  await Promise.all([assert.rejects(attempt()),assert.rejects(attempt())]);
  assert.equal(metaCalls.length,2);
  assert.equal(emailKeys.length,1);
  assert.equal((await getTenantById(env.DB,'clienta'))?.wa_health_status,'disconnected');
  await recordWhatsAppHealth(env,connection,'inbound');
  assert.equal((await getTenantById(env.DB,'clienta'))?.wa_health_status,'disconnected');
  db.sqlite.exec('UPDATE whatsapp_health_alerts SET next_attempt_at=0');
  await Promise.all([flushWhatsAppAlerts(env),flushWhatsAppAlerts(env)]);
  assert.equal(emailKeys.length,2);
  assert.equal(emailKeys[0],emailKeys[1]);
  await observeWhatsAppSend(env,connection,async () => 'accepted-message');
  assert.equal((await getTenantById(env.DB,'clienta'))?.wa_health_status,'connected');
  db.sqlite.exec("UPDATE tenants SET access_token_enc='b' WHERE id='clienta'");
  await assert.rejects(attempt());
  assert.equal((await getTenantById(env.DB,'clienta'))?.wa_health_status,'connected');
  await disconnectTenantWhatsApp(env.DB,'clienta');
  await flushWhatsAppAlerts(env);
  assert.equal(emailKeys.length,3);
  assert.notEqual(emailKeys[0],emailKeys[2]);
  assert.equal((await getTenantById(env.DB,'clienta'))?.wa_health_error,'manual_disconnect');
});

test('overview aggregates workspace metrics and channel health independently of the session workspace', async () => {
  const {db,env} = setup();
  db.sqlite.exec(`INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,updated_at)
    VALUES ('clienta','instagram','ig-one','error',datetime('now')),('clientb','instagram','ig-two','connected',datetime('now'));
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,crm_entered_at)
    SELECT 'conversation-'||tenant_id,tenant_id,channel,id,'contact',datetime('now') FROM channel_accounts WHERE channel='instagram';
    UPDATE tenants SET monthly_responses_limit=7 WHERE id='clienta';`);
  const owner = {cookie:await cookie(env,1),'X-Workspace-Slug':'clientb'};
  const admin = {cookie:await cookie(env,2),'X-Workspace-Slug':'clientb'};
  const overviewPath = '/api/agency/overview';
  const global = await (await api(env,overviewPath+'?period=30d',owner)).json() as any;
  assert.equal(global.totals.leads,2);
  assert.deepEqual(global.workspaces.map((row:any)=>row.slug),['clienta','clientb']);
  assert.deepEqual(global.alerts,[{slug:'clienta',channel:'instagram',kind:'error'}]);

  const guest = await api(env,overviewPath+'?period=30d',admin);
  assert.equal(guest.status,200);
  const overview = await guest.json() as any;
  assert.equal(overview.totals.leads,1);
  assert.equal(overview.pool,null);
  assert.deepEqual(overview.workspaces.map((row:any)=>row.slug),['clienta']);
  assert.equal(overview.workspaces[0].quota.limit,7);
  assert.equal(overview.workspaces[0].instagram,'error');
  assert.equal(overview.workspaces[0].whatsapp,'unconfigured');
  assert.equal(global.workspaces.find((row:any)=>row.slug==='clientb').instagram,'connected');
  for (const slug of ['clienta','clientb','other','missing']) {
    for (const headers of [owner,admin]) {
      assert.equal((await api(env,'/api/agency/workspaces/'+slug+'/overview',headers)).status,404);
    }
  }
  assert.equal((await api(env,overviewPath+'?period=bad',owner)).status,400);
});

test('overview is served at the account home and clears the session workspace', async () => {
  const {env} = setup();
  const session = await createSessionToken({userId:1,tenantId:'clientb',activeWorkspaceSlug:'clientb',name:'Conta',
    email:'user1@example.test',role:'user'},env.AUTH_SECRET);
  const headers = {cookie:'auth_session='+session};
  const path = '/u_account1/dashboard';
  const page = await api(env,path,headers);
  assert.equal(page.status,200);
  assert.equal(page.headers.get('cache-control'),'no-store');
  const accountCookie = page.headers.get('set-cookie');
  assert.ok(accountCookie);
  const html = await page.text();
  assert.match(html,/workspaceSlug: ""/);
  assert.match(html,/<title>Visão geral \| Pazo<\/title>/);
  assert.match(html,/<main id="viewOverview" class="flex-1 /);
  const account = await (await api(env,'/api/auth/me',{cookie:accountCookie})).json() as any;
  assert.equal(account.user.tenantId,'');
  assert.equal(account.user.canManageBilling,false);
  assert.equal(account.access,null);
  assert.equal((await (await api(env,'/api/auth/me',headers)).json() as any).user.tenantId,'clientb');
  const wrongUser = await api(env,'/u_account2/dashboard',headers);
  assert.equal(wrongUser.status,302);
  assert.equal(wrongUser.headers.get('location'),'https://pazo.test'+path);
  assert.equal((await api(env,'/u_account1/home',headers)).status,404);
  assert.equal((await api(env,'/u_account1/home/torre-de-controle',headers)).status,404);
  assert.equal((await api(env,path+'/inbox',headers)).status,404);
});
