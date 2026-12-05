/**
 * Aviso de lista cortada: aparece só quando a tela mostra menos itens do que existem, para
 * nenhuma pendência sumir sem aviso. `rest` diz o que acontece com os demais.
 */
export function PartialListNote({
  shown,
  total,
  rest,
}: {
  shown: number;
  total: number;
  rest: string;
}) {
  if (!(total > shown)) return null;
  return (
    <p class="m-0 text-[13px] text-pz-muted" data-partial-list>
      Mostrando {shown} de {total}. {rest}
    </p>
  );
}
