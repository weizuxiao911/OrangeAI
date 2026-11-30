import { Show } from "solid-js"
import { TaskCenter } from "../TaskCenter"
import { FileWorkbench, type FileRequest } from "./FileWorkbench"
import type { AutomationInfo } from "../../services/automation"
import "./Workbench.css"

export interface WorkbenchProps {
  readonly project: string
  readonly session: string
  readonly mode: "default" | "tasks"
  readonly directory?: string | undefined
  readonly onToast: (message: string) => void
  readonly onOpenRun: (task: AutomationInfo) => void
  readonly onSelectProject: () => void
  readonly onClose: () => void
  readonly fileRequest?: FileRequest | undefined
}

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
)

export const Workbench = (props: WorkbenchProps) => (
  <aside class="workbench-panel" aria-label="工作区">
    <header class="workbench-panel__head">
      <div class="workbench-panel__heading">
        <span class="workbench-panel__dot" aria-hidden="true" />
        <strong>{props.mode === "tasks" ? "定时任务" : "工作区"}</strong>
        <span class="workbench-panel__project" title={props.project}>
          {props.project}
        </span>
      </div>
      <span class="workbench-panel__session" title={props.session}>
        {props.session}
      </span>
      <button
        type="button"
        class="workbench-panel__close"
        aria-label="收起工作区"
        title="收起工作区（恢复侧栏）"
        onClick={props.onClose}
      >
        <CloseIcon />
      </button>
    </header>

    <div
      class="workbench-panel__body"
      classList={{ "workbench-panel__body--files": props.mode === "default" }}
    >
      <Show
        when={props.mode === "tasks"}
        fallback={
          <FileWorkbench
            directory={props.directory}
            project={props.project}
            onSelectProject={props.onSelectProject}
            onToast={props.onToast}
            request={props.fileRequest}
          />
        }
      >
        <TaskCenter
          directory={props.directory}
          onToast={props.onToast}
          onOpenRun={props.onOpenRun}
        />
      </Show>
    </div>
  </aside>
)
