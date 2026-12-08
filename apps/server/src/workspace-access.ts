/**
 * Raised when the embedded host rejects access to the workspace directory.
 *
 * The most common cause on macOS is TCC: the packaged app (or its bundled
 * runtime) has not been granted access to `~/Documents`. The HTTP edge maps
 * this to a 403 with an actionable message instead of a generic 500.
 */
export class WorkspaceAccessDeniedError extends Error {
  readonly directory: string | undefined

  constructor(directory: string | undefined) {
    super("Workspace access denied")
    this.name = "WorkspaceAccessDeniedError"
    this.directory = directory
  }
}

export const isWorkspaceAccessDeniedError = (value: unknown): value is WorkspaceAccessDeniedError =>
  value instanceof WorkspaceAccessDeniedError
