declare module "mammoth" {
  export const convertToHtml: (input: {
    arrayBuffer: ArrayBuffer
  }) => Promise<{ value: string; messages: readonly unknown[] }>
}
