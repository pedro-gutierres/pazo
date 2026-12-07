import { dashboardMounts } from '../dashboard/mounts';
import { effect } from '@preact/signals';
import { mountScreen } from '../components/mount';
import { WorkspaceDialog } from './workspace-dialog-view';
import {
  closeCreateWorkspaceModal,
  createWorkspaceDialog,
  handleCreateWorkspaceSubmit,
  requestWorkspaceSuggestion,
  selectWorkspaceVerticalManual,
  updateWorkspaceDescription,
} from './workspaces';

export function mountWorkspaceDialog() {
  const root = dashboardMounts.workspaceDialogRoot;
  if (!root) return;
  effect(() => {
    mountScreen(
      root,
      <WorkspaceDialog
        state={createWorkspaceDialog.value}
        close={closeCreateWorkspaceModal}
        changeName={(name) => {
          createWorkspaceDialog.value = { ...createWorkspaceDialog.value, name };
        }}
        changeDescription={updateWorkspaceDescription}
        suggest={() => {
          void requestWorkspaceSuggestion();
        }}
        toggleManualPicker={() => {
          createWorkspaceDialog.value = {
            ...createWorkspaceDialog.value,
            pickingManual: !createWorkspaceDialog.value.pickingManual,
          };
        }}
        selectVertical={selectWorkspaceVerticalManual}
        changeTeamChoice={(teamChoice) => {
          createWorkspaceDialog.value = { ...createWorkspaceDialog.value, teamChoice };
        }}
        submit={() => {
          void handleCreateWorkspaceSubmit();
        }}
      />,
    );
  });
}
