/** Junta classes CSS, ignorando valores vazios. */
export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}
