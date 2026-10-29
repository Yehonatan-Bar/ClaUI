/** PNGs imported by webview code are inlined by webpack (asset/inline) as a data: URI string. */
declare module '*.png' {
  const dataUri: string;
  export default dataUri;
}
