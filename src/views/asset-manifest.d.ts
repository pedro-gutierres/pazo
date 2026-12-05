// A compilação do frontend gera o manifesto antes de empacotar o Worker.
declare module '*asset-manifest.json' {
  const assets: Readonly<Record<string, string>>;
  export default assets;
}
