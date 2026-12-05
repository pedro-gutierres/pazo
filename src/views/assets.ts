import generatedManifest from '../../public/asset-manifest.json';

const assetManifest: Readonly<Record<string, string>> = generatedManifest;

export function assetPath(name: string) {
  const file = assetManifest[name];
  if (!file) throw new Error(`Arquivo do frontend ausente no manifesto: ${name}`);
  return file;
}
