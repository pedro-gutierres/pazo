/**
 * Página avulsa de aviso (endereço errado, acesso negado, instabilidade). Não depende dos
 * arquivos do site e segue o claro ou escuro do aparelho. `title` e `text` já vêm escapados.
 */
export function noticePage({
  title,
  text,
  link,
}: {
  title: string;
  text?: string;
  link?: { href: string; label: string };
}) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} | Pazo</title>
  <style>
    :root { color-scheme: light dark; --bg: #f4f4f5; --ink: #0b0b0f; --muted: #5b5b63; --on-ink: #ffffff; }
    @media (prefers-color-scheme: dark) { :root { --bg: #0a0a0b; --ink: #f4f4f5; --muted: #a1a1aa; --on-ink: #0b0b0f; } }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; background: var(--bg); color: var(--ink); display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1.5rem; box-sizing: border-box; text-align: center; }
    main { max-width: 28rem; }
    h1 { font-size: 1.25rem; font-weight: 600; margin: 0; }
    p { font-size: 0.875rem; line-height: 1.5; color: var(--muted); margin: 0.75rem 0 0; }
    a { display: inline-block; margin-top: 1.5rem; padding: 0.625rem 1.25rem; border-radius: 0.5rem; background: var(--ink); color: var(--on-ink); font-size: 0.875rem; font-weight: 600; text-decoration: none; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>${text ? `\n    <p>${text}</p>` : ''}${link ? `\n    <a href="${link.href}">${link.label}</a>` : ''}
  </main>
</body>
</html>`;
}
