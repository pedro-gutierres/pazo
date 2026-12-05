import { dashboardMounts } from './dashboard/mounts';
import { h } from 'preact';
import { mountScreen } from './components';
import { registerScreen } from './core/screens';
import { createTrackingModel, type TrackingModel } from './tracking/tracking-model';
import { TrackingScreen } from './tracking/tracking-screen';

const root = dashboardMounts.trackingRoot;
let active: TrackingModel | undefined;
if (root)
  registerScreen('tracking', () => {
    const model = createTrackingModel(() => {
      if (active === model) mountScreen(root, h(TrackingScreen, { model }));
    });
    active = model;
    return model.load();
  });
