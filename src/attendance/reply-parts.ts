const replyUrls = /(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>"'`]+/gi;
export const whatsappReplyLimit = 4000;
const instagramLimit = 1000;
const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });
const longLinkNotice = 'Não consegui enviar um dos links por aqui. Peça outro link para continuar.';

export function hasReplyUrl(text: string) {
  return text.search(replyUrls) !== -1;
}

function withinLimit(text: string, limit: number, sizeOf: (value: string) => number) {
  let size = 0;
  let end = 0;
  for (const { segment } of graphemes.segment(text)) {
    const sizeOfSegment = sizeOf(segment);
    if (size + sizeOfSegment > limit) {
      if (end) break;
      // A single grapheme can contain arbitrarily many combining characters.
      for (const char of segment) {
        const sizeOfChar = sizeOf(char);
        if (size + sizeOfChar > limit) break;
        size += sizeOfChar;
        end += char.length;
      }
      break;
    }
    size += sizeOfSegment;
    end += segment.length;
  }
  return end;
}

export function splitReplyText(text: string, instagram: boolean): string[] {
  const limit = instagram ? instagramLimit : whatsappReplyLimit;
  const sizeOf = instagram
    ? (value: string) => encoder.encode(value).length
    : (value: string) => value.length;
  let remaining = text
    .replace(replyUrls, (url) => (sizeOf(url) > limit ? longLinkNotice : url))
    .trim();
  const parts: string[] = [];
  while (sizeOf(remaining) > limit) {
    const urls = [...remaining.matchAll(replyUrls)];
    const splitsUrl = (at: number) =>
      urls.find(({ index, 0: url }) => index < at && at < index + url.length);
    const end = withinLimit(remaining, limit, sizeOf);
    const crossingUrl = splitsUrl(end);
    // A grapheme can extend past a URL's delimiter while the URL itself still fits.
    const safeEnd = crossingUrl ? crossingUrl.index || crossingUrl[0].length : end;
    const breaks = remaining
      .slice(0, safeEnd)
      .matchAll(/(\r?\n(?:[ \t]*\r?\n)+)|([.!?…](?=\s)\s+)|(\s+)/gu);
    let cut = safeEnd;
    let bestRank = 0;
    for (const match of breaks) {
      const boundary = match.index + match[0].length;
      const rank = match[1] ? 3 : match[2] ? 2 : 1;
      if (rank >= bestRank && boundary >= safeEnd / 2 && !splitsUrl(boundary)) {
        cut = boundary;
        bestRank = rank;
      }
    }
    parts.push(remaining.slice(0, cut).trimEnd());
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining) parts.push(remaining);
  return parts;
}
