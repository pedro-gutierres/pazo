import * as v from 'valibot';
import type { defaultWorkspaceModules } from './workspace-modules';

// Corpos de criação e edição de negócio. Roda no painel e no Worker: não importe nada que
// dependa do Worker.

const moduleToggle = v.optional(v.boolean());

/** Corpo de POST /api/workspaces e PATCH /api/workspace/settings. */
export const workspaceBody = v.object({
  name: v.optional(v.string()),
  modules: v.optional(
    v.strictObject({
      agenda: moduleToggle,
      crm: moduleToggle,
      followup: moduleToggle,
      tracking: moduleToggle,
      health: moduleToggle,
    } satisfies Record<keyof typeof defaultWorkspaceModules, v.GenericSchema>),
  ),
});
export type WorkspaceInput = v.InferOutput<typeof workspaceBody>;
