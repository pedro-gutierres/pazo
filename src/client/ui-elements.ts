export const node = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};

export const button = (
  text: string | number,
  className?: string,
  action?: (event: MouseEvent) => void,
): HTMLButtonElement => {
  const element = node('button', className, String(text));
  element.type = 'button';
  if (action) element.addEventListener('click', action);
  return element;
};
