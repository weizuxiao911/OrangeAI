import { For, Show } from "solid-js"
import type { TaskPromptPreset } from "../../services/taskCenter"
import "./TaskWelcome.css"

export interface TaskWelcomeProps {
  readonly prompts: readonly TaskPromptPreset[]
  readonly onPick: (prompt: string) => void
}

export const TaskWelcome = (props: TaskWelcomeProps) => (
  <div class="task-welcome">
    <div class="task-welcome__head">
      <span class="task-welcome__eyebrow">任务管理</span>
      <h2>想让我定时做什么？</h2>
      <p>选一个模板填入输入框，或者直接用自己的话描述时间和任务。</p>
    </div>
    <Show
      when={props.prompts.length > 0}
      fallback={<div class="task-welcome__loading">正在加载任务模板…</div>}
    >
      <div class="task-welcome__grid">
        <For each={props.prompts}>
          {(item) => (
            <button
              type="button"
              class="task-welcome__card"
              title={item.prompt}
              onClick={() => props.onPick(item.prompt)}
            >
              <span class="task-welcome__schedule">{item.schedule}</span>
              <strong>{item.title}</strong>
              <span class="task-welcome__description">{item.description}</span>
            </button>
          )}
        </For>
      </div>
    </Show>
  </div>
)
