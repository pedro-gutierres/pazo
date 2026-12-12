import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// O Cloudflare Workers só aceita `redirect: 'follow'` ou `'manual'`: com `'error'` a chamada
// quebra antes de sair, mas passa nos testes em Node. Use `'manual'` e trate 3xx como falha.
test('nenhuma chamada de saída usa redirect error, que o Workers recusa', () => {
  const root = path.resolve('src');
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) {
        fs.readFileSync(full, 'utf8')
          .split('\n')
          .forEach((line, index) => {
            if (/redirect:\s*['"]error['"]/.test(line))
              found.push(`${path.relative(process.cwd(), full)}:${index + 1}`);
          });
      }
    }
  };
  walk(root);
  assert.deepEqual(found, []);
});
