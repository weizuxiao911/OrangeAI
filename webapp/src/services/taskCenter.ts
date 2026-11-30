export interface TaskPromptPreset {
  readonly title: string
  readonly schedule: string
  readonly description: string
  readonly prompt: string
}

export interface TaskCenterPreset {
  readonly id: string
  readonly eyebrow: string
  readonly title: string
  readonly description: string
  readonly prompts: readonly TaskPromptPreset[]
}

let cache: Promise<TaskCenterPreset> | undefined

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const parsePreset = (value: unknown): TaskCenterPreset => {
  if (!isRecord(value)) throw new Error("任务预设格式错误")
  if (!Array.isArray(value.prompts)) throw new Error("任务预设缺少 prompts")
  const prompts: TaskPromptPreset[] = []
  for (const item of value.prompts) {
    if (!isRecord(item)) continue
    if (
      typeof item.title !== "string" ||
      typeof item.schedule !== "string" ||
      typeof item.description !== "string" ||
      typeof item.prompt !== "string"
    ) {
      continue
    }
    prompts.push({
      title: item.title,
      schedule: item.schedule,
      description: item.description,
      prompt: item.prompt,
    })
  }
  return {
    id: typeof value.id === "string" ? value.id : "task-center",
    eyebrow: typeof value.eyebrow === "string" ? value.eyebrow : "定时任务",
    title: typeof value.title === "string" ? value.title : "让 AI 按计划执行",
    description:
      typeof value.description === "string"
        ? value.description
        : "告诉任务管理专家你想定期做什么。",
    prompts,
  }
}

/** Runtime-loaded workbench preset; the shell does not hardcode prompt cards. */
export const loadTaskCenterPreset = (): Promise<TaskCenterPreset> => {
  if (cache === undefined) {
    cache = fetch("/presets/workbenches/task-center.json", {
      headers: { accept: "application/json" },
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`任务预设加载失败：${response.status}`)
        return parsePreset(await response.json())
      })
      .catch((cause: unknown) => {
        cache = undefined
        throw cause
      })
  }
  return cache
}
