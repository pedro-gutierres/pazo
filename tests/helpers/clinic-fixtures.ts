import assert from 'node:assert/strict';
import worker from '../../src/index';
import { hashPassword } from '../../src/account/auth';
import type { Env } from '../../src/shared/types';
import type { MockD1Database } from './d1-mock';

export async function seedWorkspacesAndUsers(db: MockD1Database) {
  const adminHash = await hashPassword('secret123');
  const staffHash = await hashPassword('staff123');
  const otherHash = await hashPassword('other123');

  db.sqlite.exec(
    `INSERT INTO tenants (id, name, business_profile, active)
     VALUES
     ('clinica-a', 'Clínica Alpha', '{"business_name":"Clínica Alpha"}', 1),
     ('clinica-b', 'Clínica Beta', '{"business_name":"Clínica Beta"}', 1),
     ('lab', 'Clínica Teste', '{"business_name":"Clínica Teste"}', 1);
     INSERT INTO channel_accounts (tenant_id, channel, external_account_id, status)
     VALUES ('clinica-b', 'whatsapp', '999888777666', 'connected'),
     ('lab', 'whatsapp', '1459702903890342', 'connected');`,
  );

  await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role, active)
       VALUES
       ('clinica-a', 'admin@alpha.com', ?1, 'Dra. Alpha', 'user', 1),
       ('clinica-a', 'recepcao@alpha.com', ?2, 'Recepção Alpha', 'user', 1),
       ('clinica-b', 'admin@beta.com', ?3, 'Dr. Beta', 'user', 1)`,
    )
    .bind(adminHash, staffHash, otherHash)
    .run();
  db.sqlite.exec(`
    UPDATE tenants SET slug=id WHERE id IN ('clinica-a','clinica-b');
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='admin@alpha.com') WHERE id='clinica-a';
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='admin@beta.com') WHERE id='clinica-b';
    UPDATE users SET account_kind='team_only' WHERE email='recepcao@alpha.com';
    INSERT INTO account_teams(id,owner_user_id,name,slug)
    SELECT 'team-alpha',id,'Clínica Alpha','alpha' FROM users WHERE email='admin@alpha.com';
    INSERT INTO team_members(id,team_id,user_id,role,all_workspaces)
    SELECT 'tm-recepcao','team-alpha',id,'member',0 FROM users WHERE email='recepcao@alpha.com';
    INSERT INTO team_member_workspaces(team_member_id,workspace_id) VALUES ('tm-recepcao','clinica-a');
    INSERT INTO business_people(tenant_id,name) VALUES ('clinica-a','Equipe');
    INSERT INTO agenda_schedules(person_id,tenant_id,working_days,start_hour,end_hour)
    SELECT id,'clinica-a','[0,1,2,3,4,5,6]','08:00','18:00' FROM business_people WHERE tenant_id='clinica-a';
  `);
}

export async function loginAndGetCookie(
  env: Env,
  email: string,
  password: string,
  origin = 'https://pazo.test',
): Promise<string> {
  const res = await worker.fetch(
    new Request(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
    env,
  );
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie') || '';
  const match = setCookie.match(/auth_session=([^;]+)/);
  assert.ok(match, 'Expected auth_session cookie');
  const cookie = `auth_session=${match[1]}`;
  const data = (await res.json()) as any;
  const list = await worker.fetch(
    new Request(`${origin}/api/workspaces`, { headers: { 'X-Requested-With': 'Pazo', cookie } }),
    env,
  );
  const { workspaces } = (await list.json()) as any;
  if (!workspaces?.length) return cookie;
  const page = await worker.fetch(
    new Request(`${origin}/${data.user.slug}/${workspaces[0].slug}`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  return page.headers.get('set-cookie')?.split(';')[0] || cookie;
}
