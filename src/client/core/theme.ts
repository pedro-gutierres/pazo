import { signal } from '@preact/signals';
import {
  type Appearance,
  onSystemAppearanceChange,
  paintAppearance,
  readAppearance,
  saveAppearance,
} from './appearance';

export const appearance = signal<Appearance>(readAppearance());

export function setAppearance(next: Appearance) {
  appearance.value = next;
  saveAppearance(next);
  paintAppearance(next);
}

onSystemAppearanceChange(() => paintAppearance(appearance.value));
