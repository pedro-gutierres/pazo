import fs from 'node:fs';
import path from 'node:path';

// A parte comum dos canais (src/channels/core/) só conhece o contrato de `channel-adapter.ts`.
// Aqui se segue cada import, símbolo por símbolo através dos index.ts, para achar também o
// caminho indireto: core → outro domínio → index de channels → arquivo de um canal.

const isCore = (file: string) => file.startsWith('src/channels/core/');
const isChannel = (file: string) => /^src\/channels\/(whatsapp|instagram)\//.test(file);

// A Agenda manda confirmações e retornos pelos modelos de mensagem do WhatsApp (decisão de
// produto), e a IA usa as ferramentas dela em qualquer canal. O caminho para na Agenda.
const isProductException = (file: string) => file.startsWith('src/agenda/');

const IMPORT =
  /\b(?:import|export)\s+(?:type\s+)?([\w*{}\s,$]+?)\s+from\s*['"](\.[^'"]*)['"]|\bimport\s*\(?\s*['"](\.[^'"]*)['"]/g;

interface Dependency {
  target: string;
  /** Nomes pedidos; `null` quando o arquivo inteiro entra (`* as`, `import()`). */
  names: string[] | null;
}

function resolveFile(from: string, spec: string) {
  const base = path.resolve(path.dirname(from), spec);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')])
    if (fs.existsSync(candidate)) return path.relative('.', candidate).replaceAll('\\', '/');
  return null;
}

function parseNames(clause: string | undefined) {
  if (!clause || clause.includes('*')) return null;
  return clause
    .replace(/[{}]/g, ' ')
    .split(',')
    .map((part) => part.trim().replace(/^type\s+/, ''))
    .filter(Boolean);
}

/** Cada caminho que sai de core e chega a um canal, na forma `a > b > c`. */
export function channelBoundaryLeaks(
  files: readonly string[],
  read: (file: string) => string = (file) => fs.readFileSync(file, 'utf8'),
): string[] {
  const cache = new Map<string, Dependency[]>();
  const dependencies = (file: string) => {
    let found = cache.get(file);
    if (!found) {
      const source = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/[^\n]*/g, '$1');
      found = [...source.matchAll(IMPORT)].flatMap(([, clause, from, whole]) => {
        const target = resolveFile(file, (from ?? whole)!);
        return target ? [{ target, names: parseNames(clause) }] : [];
      });
      cache.set(file, found);
    }
    return found;
  };
  /** Arquivo que define o nome; um index.ts só repassa. */
  const origins = ({ target, names }: Dependency, depth = 0): string[] => {
    if (!target.endsWith('/index.ts') || !names || depth > 5) return [target];
    return names.flatMap((raw) => {
      const name = raw.split(/\s+as\s+/)[0]!;
      for (const passed of dependencies(target)) {
        const original = passed.names?.find((item) => item.split(/\s+as\s+/).at(-1) === name);
        if (original) return origins({ target: passed.target, names: [original] }, depth + 1);
      }
      return [target];
    });
  };

  const leaks: string[] = [];
  for (const start of files.filter(isCore)) {
    const previous = new Map<string, string | null>([[start, null]]);
    const queue = [start];
    for (let file = queue.shift(); file; file = queue.shift()) {
      for (const next of new Set(dependencies(file).flatMap((item) => origins(item)))) {
        if (previous.has(next) || isProductException(next)) continue;
        previous.set(next, file);
        if (!isChannel(next)) {
          queue.push(next);
          continue;
        }
        const trail = [next];
        for (let step = previous.get(next); step; step = previous.get(step)) trail.unshift(step);
        leaks.push(trail.join(' > '));
      }
    }
  }
  return leaks;
}
