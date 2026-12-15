import { parseWorkspaceModules, type WorkspaceAccess } from '../../account';
import { setScheduleModeIfAvailable, type AgendaModeInput } from '../../agenda';
import type { loadWorkspaceAttendance } from '../../attendance';
import { instagramAccountForWorkspace, type InstagramAccount } from '../../channels';
import { ruleSummary } from '../../rules';
import { AppError } from '../../shared/errors';
import type { Tenant } from '../../shared/types';
import { getTenantById } from './tenant-repo';
import { loadEffectiveAccountAttendance } from '../attendance/connection-impact';
import { commercialAccess } from './workspace-readiness';

export async function saveOnboardingAgendaMode(
  db: D1Database,
  tenant: Tenant,
  canManage: boolean,
  body: AgendaModeInput,
) {
  if (!canManage) {
    throw new AppError(403, undefined, 'Acesso exclusivo à administração do negócio.');
  }
  if (!parseWorkspaceModules(tenant).agenda) {
    throw new AppError(403, undefined, 'A Agenda está desativada.');
  }
  if (body.mode === undefined || !['pazo', 'dedicated', 'external_manual'].includes(body.mode)) {
    throw new AppError(400, undefined, 'Escolha como a agenda será utilizada.');
  }
  if (
    ['dedicated', 'external_manual'].includes(body.mode) &&
    body.maintenanceAcknowledged !== true
  ) {
    throw new AppError(
      400,
      undefined,
      'Confirme como manterá os horários externos atualizados ou reservados.',
    );
  }
  const updatedScheduleMode = await setScheduleModeIfAvailable(
    db,
    tenant.id,
    body.mode,
    new Date().toISOString(),
  );
  if (!updatedScheduleMode) {
    throw new AppError(
      409,
      undefined,
      'Confira os dias e expedientes dos profissionais ativos na Agenda.',
    );
  }
  const updated = await getTenantById(db, tenant.id);
  return { access: await loadWorkspaceAccess(db, updated ?? tenant) };
}

export function publicWorkspaceAccess(
  tenant: Tenant,
  instagramAccount: InstagramAccount | null,
  rules: Awaited<ReturnType<typeof loadWorkspaceAttendance>>,
): WorkspaceAccess {
  const now = Date.now();
  const whatsapp = commercialAccess(tenant, now, 'whatsapp', null, rules.whatsapp);
  const instagram = commercialAccess(tenant, now, 'instagram', instagramAccount, rules.instagram);
  const channelState = (access: typeof whatsapp, account_label: string | null) => ({
    ready: access.ready,
    enabled: access.enabled,
    can_operate: access.can_operate,
    connected: access.connected,
    account_label,
    rule: access.rule ? ruleSummary(access.rule) : null,
    requires_catalog: access.requires_catalog,
    can_simulate: access.can_simulate,
    requires_agenda: access.requires_agenda,
    blockers: access.blockers,
    issues: access.issues,
    readiness: access.readiness,
  });
  return {
    can_prepare: whatsapp.can_prepare,
    can_read_history: whatsapp.can_read_history,
    can_operate: whatsapp.can_operate || instagram.can_operate,
    readiness: whatsapp.readiness,
    issues: whatsapp.issues,
    preset_id: tenant.preset_id,
    vertical: tenant.vertical,
    niche_template: tenant.niche_template ?? null,
    addons: tenant.addons ?? [],
    modules: whatsapp.modules,
    team_structure: whatsapp.team_structure,
    offerings: whatsapp.offerings,
    settings_missing: whatsapp.settings_missing,
    schedule_mode: whatsapp.schedule_mode,
    setup: whatsapp.setup,
    secondary_readiness: whatsapp.secondary_readiness,
    channels: {
      whatsapp: channelState(
        whatsapp,
        whatsapp.connected
          ? tenant.whatsapp?.display_phone ||
              tenant.whatsapp?.verified_name ||
              'Número ' + tenant.whatsapp?.phone_number_id
          : null,
      ),
      instagram: channelState(
        instagram,
        instagram.connected && instagramAccount
          ? instagramAccount.username
            ? '@' + instagramAccount.username
            : instagramAccount.display_name || 'Conta ' + instagramAccount.external_account_id
          : null,
      ),
    },
  };
}

export async function loadWorkspaceAccess(db: D1Database, tenant: Tenant) {
  const instagram = await instagramAccountForWorkspace(db, tenant.id);
  const wa = tenant.whatsapp;
  const [whatsappProfile, instagramProfile] = await Promise.all([
    loadEffectiveAccountAttendance(db, tenant, 'whatsapp', wa?.account_id),
    loadEffectiveAccountAttendance(db, tenant, 'instagram', instagram?.id),
  ]);
  const access = publicWorkspaceAccess(tenant, instagram, {
    whatsapp: whatsappProfile.rule,
    instagram: instagramProfile.rule,
  });
  function connection(
    channelAccountId: number,
    connectionVersion: number,
    aiVersion: number,
    profile: typeof whatsappProfile,
  ) {
    return {
      channelAccountId,
      connectionVersion,
      aiVersion,
      attendanceId: profile.profileId,
      profileRevision: profile.profileRevision,
      bindingRevision: profile.bindingRevision,
    };
  }
  if (wa && access.channels.whatsapp.connected)
    access.channels.whatsapp.connection = connection(
      wa.account_id,
      wa.generation,
      wa.ai_version,
      whatsappProfile,
    );
  if (instagram && access.channels.instagram.connected)
    access.channels.instagram.connection = connection(
      instagram.id,
      instagram.connection_version,
      instagram.ai_version,
      instagramProfile,
    );
  return access;
}
