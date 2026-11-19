import { authenticateAccount, authorizeWorkspace, requireSession } from '../api-auth';
import { isSuperAdminAuthorized } from '../auth';
import { htmlResponse, jsonResponse, SECURITY_HEADERS } from '../http';
import { agencyOverview, aggregateMetrics, civilDay, emptyMetrics, periodRange, reportBreakdowns } from '../repositories/agency';
import { parseWorkspaceModules } from '../workspace-modules';
import { renderAgencyReport, type ReportBrand, type ReportSections } from '../views/agency-report';
import type { Env } from '../types';
import type { Period } from '../repositories/agency';

const noStore = { 'Cache-Control':'private, no-store' };
const publicHeaders = { ...SECURITY_HEADERS,...noStore,
  'X-Robots-Tag':'noindex, nofollow', 'Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

const reportRoot = '/api/workspace/reports';
const notFound = () => new Response('Relatório indisponível.', {status:404,headers:publicHeaders});
const denied = () => jsonResponse({error:'Acesso não autorizado.'},403);
const invalid = (error: string, status = 400) => jsonResponse({error},status);
const wrongMethod = () => invalid('Método não permitido.',405);
const maxLogo = 512*1024;

function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_');
}

async function readObject(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body==='object' && !Array.isArray(body) ? body as Record<string,unknown> : null;
}

function brand(db: D1Database, userId: number) {
  return db.prepare('SELECT agency_name,accent_color,logo_r2_key FROM agency_branding WHERE user_id=?1').bind(userId).first<ReportBrand>();
}

function logoMime(bytes: Uint8Array) {
  const starts = (signature: number[], offset = 0) => signature.every((value,index) => bytes[index+offset]===value);
  if (starts([137,80,78,71,13,10,26,10]) && starts([73,72,68,82],12) && bytes.length>=33) return 'image/png';
  if (starts([255,216,255]) && starts([255,217],bytes.length-2) && bytes.length>=8) return 'image/jpeg';
  if (starts([82,73,70,70]) && starts([87,69,66,80,86,80,56],8) && bytes.length>=20
    && new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)+8===bytes.length) return 'image/webp';
  return null;
}

async function logoBytes(request: Request) {
  if (!request.body || Number(request.headers.get('Content-Length'))>maxLogo) return null;
  const buffer = new Uint8Array(maxLogo);
  const reader = request.body.getReader();
  let size = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) return buffer.subarray(0,size);
    if (size+value.byteLength>maxLogo) {
      await reader.cancel();
      return null;
    }
    buffer.set(value,size);
    size+=value.byteLength;
  }
}

async function serveLogo(env: Env, key: string | null | undefined, method: string, headers: Record<string,string>) {
  if (!key || !env.MEDIA_BUCKET) return notFound();
  const object = await env.MEDIA_BUCKET.get(key);
  const mime = object?.httpMetadata?.contentType;
  if (!object || !mime || !['image/png','image/jpeg','image/webp'].includes(mime)) return notFound();
  return new Response(method==='HEAD'?null:object.body,{headers:{...headers,'Content-Type':mime}});
}

async function brandingRoutes(request: Request, env: Env, userId: number, logo: boolean) {
  const owns = await env.DB.prepare('SELECT 1 FROM tenants WHERE owner_user_id=?1 AND active=1 LIMIT 1').bind(userId).first();
  if (!owns) return denied();
  const existing = await brand(env.DB,userId);
  if (!logo) {
    if (request.method==='GET') return jsonResponse({
      agency_name:existing?.agency_name ?? null,accent_color:existing?.accent_color ?? null,has_logo:Boolean(existing?.logo_r2_key),
    },200,noStore);
    if (request.method!=='PATCH') return wrongMethod();
    const body = await readObject(request);
    if (!body) return invalid('Dados da marca inválidos.');
    const { agency_name:name,accent_color:accent } = body;
    if (name!=null && (typeof name!=='string' || name.trim().length>100))
      return invalid('Informe um nome com até 100 caracteres.');
    if (accent!=null && (typeof accent!=='string' || !/^#[0-9a-f]{6}$/i.test(accent)))
      return invalid('Informe uma cor no formato #RRGGBB.');
    await env.DB.prepare(`INSERT INTO agency_branding(user_id,agency_name,accent_color) VALUES(?1,?2,?3)
      ON CONFLICT(user_id) DO UPDATE SET
        agency_name=CASE WHEN ?4 THEN excluded.agency_name ELSE agency_branding.agency_name END,
        accent_color=CASE WHEN ?5 THEN excluded.accent_color ELSE agency_branding.accent_color END,
        updated_at=datetime('now')`)
      .bind(userId,typeof name==='string' ? name.trim() || null : null,accent ?? null,
        Number(Object.hasOwn(body,'agency_name')),Number(Object.hasOwn(body,'accent_color'))).run();
    return jsonResponse({success:true});
  }
  if (request.method==='GET' || request.method==='HEAD')
    return serveLogo(env,existing?.logo_r2_key,request.method,{...SECURITY_HEADERS,...noStore});
  if (request.method!=='POST' && request.method!=='DELETE') return wrongMethod();
  const bucket = env.MEDIA_BUCKET;
  if (!bucket) return invalid('Armazenamento de logos indisponível.',503);
  let key: string | null = null;
  if (request.method==='POST') {
    const bytes = await logoBytes(request);
    const mime = bytes && logoMime(bytes);
    if (!bytes || !mime || request.headers.get('Content-Type')!==mime)
      return invalid('Envie um arquivo PNG, JPEG ou WebP de até 512 KB.',415);
    key = 'agency-branding/'+crypto.randomUUID();
    await bucket.put(key,bytes,{httpMetadata:{contentType:mime}});
  }
  try {
    const write = await env.DB.prepare(`INSERT INTO agency_branding(user_id,logo_r2_key) VALUES(?1,?2)
      ON CONFLICT(user_id) DO UPDATE SET logo_r2_key=excluded.logo_r2_key,updated_at=datetime('now')
      WHERE agency_branding.logo_r2_key IS ?3`).bind(userId,key,existing?.logo_r2_key ?? null).run();
    if (!write.meta.changes) {
      if (key) await bucket.delete(key);
      return invalid('O logo mudou. Atualize a página e tente novamente.',409);
    }
  } catch (error) {
    if (key) await bucket.delete(key).catch(() => undefined);
    throw error;
  }
  if (existing?.logo_r2_key) await bucket.delete(existing.logo_r2_key)
    .catch(() => console.error('[AGENCY_BRANDING] Falha na limpeza do logo substituído.'));
  return jsonResponse({success:true});
}

type Report = {
  id: string; tenant_id: string; public_token: string; title: string; period_type: string; options_json: string;
  period_start: string; period_end: string; expires_at: string | null; revoked_at: string | null;
  view_count: number; last_viewed_at: string | null; created_at: string;
};
const defaults: ReportSections = { revenue:true, agenda:true, campaigns:true, funnel:true, branding:true };
const reportTitle = 'Relatório de resultados';
const activeReport = 'revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?2)';

function reportDraft(body: Record<string,unknown>, now: number) {
  const type = body.period_type;
  let period: Period | null = null;
  if (type==='rolling_30d') period = periodRange('30d',now);
  if (type==='fixed_month' && typeof body.month==='string' && /^\d{4}-\d{2}$/.test(body.month)) {
    const start = civilDay(body.month+'-01');
    if (start!==null) {
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth()+1);
      period = {start:new Date(start).toISOString(),end:end.toISOString()};
    }
  }
  if (type==='custom' && typeof body.start==='string' && typeof body.end==='string') {
    const start = civilDay(body.start);
    const end = civilDay(body.end);
    if (start!==null && end!==null && end>=start) period = {
      start:new Date(start).toISOString(),end:new Date(end+86_400_000).toISOString(),
    };
  }
  if (!period || typeof type!=='string') return null;
  let expiresAt: string | null = null;
  if (body.expires_on!==null && body.expires_on!==undefined && body.expires_on!=='') {
    const day = typeof body.expires_on==='string' ? civilDay(body.expires_on) : null;
    if (day===null || day+86_400_000<=now) return null;
    expiresAt = new Date(day+86_400_000).toISOString();
  }
  const sections = {...defaults};
  if (body.sections!==undefined) {
    if (!body.sections || typeof body.sections!=='object' || Array.isArray(body.sections)) return null;
    for (const [key,value] of Object.entries(body.sections)) {
      if (!Object.hasOwn(defaults,key) || typeof value!=='boolean') return null;
      sections[key as keyof ReportSections] = value;
    }
  }
  return { type,period,expiresAt,sections };
}

type ReportWorkspace = { id: string; owner_user_id?: number | null; modules_json?: string | null };
async function reportHtml(env: Env, workspace: ReportWorkspace, period: Period, sections: ReportSections,
  title: string, logoPath: string | null, mayShowBrand = true) {
  const modules = parseWorkspaceModules(workspace);
  const visible = {...sections,agenda:sections.agenda && modules.agenda,
    campaigns:sections.campaigns && modules.tracking,funnel:sections.funnel && modules.crm};
  const [metrics,breakdowns,branding] = await Promise.all([
    aggregateMetrics(env.DB,{workspaceId:workspace.id},period),
    reportBreakdowns(env.DB,workspace.id,period,visible.campaigns,visible.funnel),
    visible.branding && mayShowBrand && workspace.owner_user_id ? brand(env.DB,workspace.owner_user_id) : null,
  ]);
  return renderAgencyReport(title,period,metrics.get(workspace.id) ?? emptyMetrics(),visible,breakdowns,branding,
    branding?.logo_r2_key && logoPath ? logoPath : undefined);
}

async function publicReport(request: Request, env: Env, accessToken: string, logo: boolean) {
  if (!['GET','HEAD'].includes(request.method) || !/^[A-Za-z0-9_-]{32}$/.test(accessToken)) return notFound();
  const now = new Date().toISOString();
  const report = await env.DB.prepare(`SELECT r.*,t.owner_user_id,t.modules_json
    FROM workspace_reports r JOIN tenants t ON t.id=r.tenant_id AND t.active=1
    WHERE r.public_token=?1 AND ${activeReport}`).bind(accessToken,now)
    .first<Report & {owner_user_id:number|null;modules_json:string|null}>();
  if (!report) return notFound();
  const sections: ReportSections = { ...defaults,...JSON.parse(report.options_json) };
  if (logo) {
    if (!sections.branding || !report.owner_user_id) return notFound();
    return serveLogo(env,(await brand(env.DB,report.owner_user_id))?.logo_r2_key,request.method,publicHeaders);
  }
  if (request.method==='HEAD') return new Response(null,{headers:{...publicHeaders,'Content-Type':'text/html; charset=utf-8'}});
  const period = report.period_type==='rolling_30d' ? periodRange('30d')!
    : {start:report.period_start,end:report.period_end};
  const html = await reportHtml(env,{...report,id:report.tenant_id},period,sections,report.title,'/api/public/report-logo/'+accessToken);
  const view = await env.DB.prepare(`UPDATE workspace_reports SET view_count=view_count+1,last_viewed_at=?2
    WHERE id=?1 AND ${activeReport} AND EXISTS(SELECT 1 FROM tenants t WHERE t.id=tenant_id AND t.active=1)`)
    .bind(report.id,new Date().toISOString()).run();
  return view.meta.changes ? htmlResponse(html,200,publicHeaders) : notFound();
}

async function workspaceReports(request: Request, env: Env, suffix: string) {
  const auth = await requireSession(request,env);
  if ('response' in auth) return auth.response;
  if (!auth.canManageWorkspace || isSuperAdminAuthorized(auth.user.email,auth.user.role,env)) return denied();
  const { tenant,user } = auth;
  if (suffix==='' && request.method==='GET') {
    const result = await env.DB.prepare(`SELECT id,public_token,title,period_type,period_start,period_end,options_json,
      expires_at,revoked_at,last_viewed_at,view_count,created_at FROM workspace_reports WHERE tenant_id=?1 ORDER BY created_at DESC,id`)
      .bind(tenant.id).all<Report>();
    return jsonResponse({ reports:result.results.map(({public_token,options_json,...report}) => ({
      ...report,url:'/r/'+public_token,sections:JSON.parse(options_json),
    })),modules:parseWorkspaceModules(tenant) },200,noStore);
  }
  if ((suffix==='' || suffix==='/preview') && request.method==='POST') {
    const now = Date.now();
    const body = await readObject(request);
    const draft = body && reportDraft(body,now);
    if (!draft) return invalid('Confira o período, a expiração e as opções do relatório.');
    if (suffix==='/preview') {
      const logoUrl = tenant.owner_user_id
        ? '/api/workspace/reports/preview-logo?w='+encodeURIComponent(tenant.slug || tenant.id) : null;
      return htmlResponse(await reportHtml(env,tenant,draft.period,draft.sections,reportTitle,logoUrl),200,publicHeaders);
    }
    const id = crypto.randomUUID();
    const accessToken = token();
    await env.DB.prepare(`INSERT INTO workspace_reports(id,tenant_id,created_by_user_id,public_token,title,period_type,
      period_start,period_end,options_json,expires_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)`)
      .bind(id,tenant.id,user.id,accessToken,reportTitle,draft.type,draft.period.start,draft.period.end,
        JSON.stringify(draft.sections),draft.expiresAt).run();
    return jsonResponse({id,url:'/r/'+accessToken},201,noStore);
  }
  if (suffix==='/preview-logo' && request.method==='GET') {
    const branding = tenant.owner_user_id ? await brand(env.DB,tenant.owner_user_id) : null;
    return serveLogo(env,branding?.logo_r2_key,request.method,{...SECURITY_HEADERS,...noStore});
  }
  if (/^\/[a-f0-9-]{36}$/i.test(suffix) && request.method==='DELETE') {
    const result = await env.DB.prepare(`UPDATE workspace_reports SET revoked_at=coalesce(revoked_at,?3)
      WHERE tenant_id=?1 AND id=?2`).bind(tenant.id,suffix.slice(1),new Date().toISOString()).run();
    return result.meta.changes ? jsonResponse({success:true}) : invalid('Relatório indisponível.',404);
  }
  return wrongMethod();
}

export async function handleAgencyRoutes(request: Request, env: Env, url: URL) {
  const path = url.pathname;
  try {
    const publicMatch = /^\/(r|api\/public\/report-logo)\/([^/]+)\/?$/.exec(path);
    if (publicMatch) return await publicReport(request,env,publicMatch[2],publicMatch[1]!=='r');
    if (path===reportRoot || path.startsWith(reportRoot+'/')) return await workspaceReports(request,env,path.slice(reportRoot.length));
    if (!path.startsWith('/api/agency/')) return null;
    const auth = await authenticateAccount(request,env);
    if ('response' in auth) return auth.response;
    const { user } = auth;
    if (isSuperAdminAuthorized(user.email,user.role,env)) return denied();
    const scopedOverview = /^\/api\/agency\/workspaces\/([a-zA-Z0-9_-]+)\/overview$/.exec(path);
    if (path==='/api/agency/overview' || scopedOverview) {
      if (request.method!=='GET') return wrongMethod();
      const now = Date.now();
      const period = periodRange(url.searchParams.get('period') ?? '30d',now);
      if (!period) return invalid('Período inválido.');
      let workspaceId: string | undefined;
      if (scopedOverview) {
        const workspace = await authorizeWorkspace(env.DB,scopedOverview[1],user.id);
        if ('response' in workspace) return workspace.response;
        if (!workspace.canManageWorkspace) return denied();
        workspaceId = workspace.tenant.id;
      }
      const result = await agencyOverview(env.DB,user.id,period,now,workspaceId);
      if (workspaceId && !result.workspaces.length) return denied();
      return jsonResponse(result,200,noStore);
    }
    if (path==='/api/agency/branding' || path==='/api/agency/branding/logo')
      return await brandingRoutes(request,env,user.id,path.endsWith('/logo'));
    const quota = /^\/api\/agency\/workspaces\/([a-zA-Z0-9_-]+)\/quota$/.exec(path);
    if (quota) {
      if (request.method!=='PATCH') return wrongMethod();
      const workspace = await authorizeWorkspace(env.DB,quota[1],user.id);
      if ('response' in workspace) return workspace.response;
      if (workspace.tenant.owner_user_id!==user.id) return denied();
      const limit = (await readObject(request))?.monthly_responses_limit;
      if (limit!==null && (typeof limit!=='number' || !Number.isSafeInteger(limit) || limit<0))
        return invalid('Informe um teto inteiro a partir de zero ou remova o teto.');
      const write = await env.DB.prepare('UPDATE tenants SET monthly_responses_limit=?3 WHERE id=?1 AND owner_user_id=?2 AND active=1')
        .bind(workspace.tenant.id,user.id,limit).run();
      return write.meta.changes ? jsonResponse({monthly_responses_limit:limit}) : denied();
    }
    return invalid('Rota não encontrada.',404);
  } catch (error) {
    console.error('[AGENCY] Falha ao processar solicitação.',error instanceof Error ? error.name : 'UnknownError');
    if (path.startsWith('/r/') || path.startsWith('/api/public/report-logo/')) return notFound();
    return invalid('Não foi possível completar a solicitação.',500);
  }
}
