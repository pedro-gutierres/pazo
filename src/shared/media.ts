export function mimeToExtension(mimeType: string): string {
  const base = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  const map: Record<string, string> = {
    'audio/ogg': 'ogg',
    'audio/opus': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/amr': 'amr',
    'audio/wav': 'wav',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/3gpp': '3gp',
    'text/plain': 'txt',
    'application/pdf': 'pdf',
    'application/msword': 'doc',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  };
  return map[base] || 'bin';
}

/** Sem User-Agent (o fetch do Worker não manda um), a mídia da Meta redireciona para uma página. */
export const metaMediaUserAgent = 'Mozilla/5.0 (compatible; Pazo/1.0; +https://pazo.dev)';

/** Maior arquivo aceito de um canal (recebido ou enviado), em bytes. */
export function channelMediaLimit(type: 'image' | 'audio') {
  return (type === 'image' ? 5 : 10) * 1024 * 1024;
}

// Converte ArrayBuffer para Base64 em blocos para evitar estouro de pilha em arquivos grandes.
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

/** Pasta onde ficam os arquivos de um negócio (fotos, áudios e documentos das conversas). */
export function businessMediaPrefix(tenantId: string) {
  return `tenants/${tenantId}/`;
}

/** Apaga todos os arquivos guardados sob um prefixo, em lotes de mil. */
export async function deleteStoredPrefix(bucket: R2Bucket, prefix: string) {
  let cursor: string | undefined;
  for (let round = 0; round < 500; round++) {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    if (page.objects.length) await bucket.delete(page.objects.map((object) => object.key));
    if (!page.truncated) return;
    cursor = page.cursor;
  }
}
