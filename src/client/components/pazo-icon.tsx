import { h } from 'preact';
import { brandPaths, isBrandIcon, lineIcons, type IconName } from '../../shared/icons';

export function PazoIcon({ name, class: className }: { name: IconName; class?: string }) {
  if (isBrandIcon(name)) {
    const { viewBox, paths } = brandPaths[name];
    return (
      <svg
        class={className}
        data-icon={name}
        viewBox={viewBox}
        fill="currentColor"
        aria-hidden="true"
      >
        {paths.map((path) => (
          <path key={path} d={path} />
        ))}
      </svg>
    );
  }
  return (
    <svg
      class={className}
      data-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {lineIcons[name].map(({ tag, attrs }, index) => h(tag, { ...attrs, key: index }))}
    </svg>
  );
}
