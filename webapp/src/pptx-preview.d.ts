declare module "pptx-preview" {
  export const init: (
    container: HTMLElement,
    options: { width: number; height: number },
  ) => { preview: (buffer: ArrayBuffer) => Promise<void> }
}
