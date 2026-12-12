import { dashboardMounts } from '../dashboard/mounts';
import { h } from 'preact';
import { mountScreen } from '../components';
import { selectNavigationTab } from '../core/router';
import { registerScreen } from '../core/screens';
import { createTrackingModel, type TrackingModel } from './tracking-model';
import { TrackingScreen } from './tracking-screen';

const root = dashboardMounts.trackingRoot;
let active: TrackingModel | undefined;
if (root)
  registerScreen('tracking', () => {
    const model = createTrackingModel(
      () => {
        if (active === model) mountScreen(root, h(TrackingScreen, { model }));
      },
      (channel) => void selectNavigationTab('conexoes/' + channel),
    );
    active = model;
    return model.load();
  });
