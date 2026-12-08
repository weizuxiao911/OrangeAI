/**
 * Workbench file-change notifications.
 *
 * The chat event stream already carries `metadata.files` for every successful
 * edit/write/apply_patch tool call. Forward those absolute paths to the
 * workbench so it can refresh the open preview and directory listing without a
 * manual click. Pure browser event, no server endpoint.
 */
export const FILES_CHANGED_EVENT = "OrangeAI:files-changed"

export interface FilesChangedDetail {
  readonly paths: readonly string[]
  /** Newly created file to reveal in the workbench, when available. */
  readonly open?: string
}

export const notifyFilesChanged = (paths: readonly string[], open?: string): void => {
  if (paths.length === 0) return
  window.dispatchEvent(
    new CustomEvent<FilesChangedDetail>(FILES_CHANGED_EVENT, {
      detail: { paths, ...(open === undefined ? {} : { open }) },
    }),
  )
}
