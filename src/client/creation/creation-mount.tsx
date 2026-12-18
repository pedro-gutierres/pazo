import { effect } from '@preact/signals';
import { mountScreen } from '../components/mount';
import { dashboardMounts } from '../dashboard/mounts';
import {
  changeCreationName,
  chooseCreationNiche,
  closeBusinessCreation,
  createBusiness,
  creationLimit,
  creationState,
  leaveCreationForPlan,
} from './creation-flow';
import { CreationScreen } from './creation-screen';

const actions = {
  close: closeBusinessCreation,
  chooseNiche: chooseCreationNiche,
  changeName: changeCreationName,
  openPlan: leaveCreationForPlan,
  create: () => {
    void createBusiness();
  },
};

/** Monta a criação do negócio no ponto fixo da moldura do painel. */
export function mountBusinessCreation() {
  const root = dashboardMounts.workspaceDialogRoot;
  if (!root) return;
  effect(() => {
    mountScreen(
      root,
      <CreationScreen state={creationState.value} limit={creationLimit()} actions={actions} />,
    );
  });
}
