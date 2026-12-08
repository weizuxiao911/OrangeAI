export type AutomationStatus = "active" | "paused" | "done"
export type AutomationOutcome = "fired" | "late" | "skipped" | "disabled" | "failed" | "expired"

export interface AutomationTriggerAt {
  readonly type: "at"
  readonly at: string
  readonly tz?: string
}

export interface AutomationTriggerEvery {
  readonly type: "every"
  readonly every: string
  readonly tz?: string
}

export interface AutomationTriggerCron {
  readonly type: "cron"
  readonly cron: string
  readonly tz?: string
}

export interface AutomationTriggerEvent {
  readonly type: "event"
  readonly server: string
  readonly event: string
  readonly args?: Record<string, unknown>
}

export type AutomationTrigger =
  | AutomationTriggerAt
  | AutomationTriggerEvery
  | AutomationTriggerCron
  | AutomationTriggerEvent

export interface AutomationAction {
  readonly type: "prompt" | "shell" | "code"
  readonly prompt?: string
  readonly command?: string
  readonly code?: string
  readonly to?: {
    readonly session?: string
    readonly subagent?: string
  }
}

export interface AutomationInfo {
  readonly id: string
  readonly name: string
  readonly projectID: string
  readonly sessionID?: string
  readonly directory: string
  readonly trigger: AutomationTrigger
  readonly tz: string
  readonly action: AutomationAction
  readonly status: AutomationStatus
  readonly nextDueAt?: number
  readonly runCount: number
  readonly lastRunAt?: number
  readonly lastOutcome?: AutomationOutcome
  readonly lastOutput?: string
  readonly expires?: number
  readonly time: {
    readonly created: number
    readonly updated: number
  }
}

const pad = (value: number): string => String(value).padStart(2, "0")

const timeParts = (value: number, timeZone?: string): string => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  try {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      ...(timeZone ? { timeZone } : {}),
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date)
    const pick = (type: Intl.DateTimeFormatPartTypes): string =>
      parts.find((part) => part.type === type)?.value ?? ""
    const nowYear = new Intl.DateTimeFormat("en-US", {
      ...(timeZone ? { timeZone } : {}),
      year: "numeric",
    }).format(new Date())
    const year = pick("year")
    const prefix = year === nowYear ? "" : `${year}年`
    return `${prefix}${pick("month")}月${pick("day")}日 ${pick("hour")}:${pick("minute")}`
  } catch {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
}

export const formatAutomationTime = (
  value: number | undefined,
  timeZone?: string,
): string => {
  if (value === undefined) return "—"
  return timeParts(value, timeZone)
}

const DURATION_UNITS: Readonly<Record<string, string>> = {
  second: "秒",
  seconds: "秒",
  minute: "分钟",
  minutes: "分钟",
  hour: "小时",
  hours: "小时",
  day: "天",
  days: "天",
  week: "周",
  weeks: "周",
}

export const humanDuration = (value: string): string => {
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)$/)
  if (!match) return value
  const amount = Number(match[1])
  if (!Number.isFinite(amount)) return value
  const unit = DURATION_UNITS[(match[2] ?? "").toLowerCase()]
  if (unit === undefined) return value
  return `${Number.isInteger(amount) ? amount : amount.toFixed(1)} ${unit}`
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]

const clockLabel = (hour: string, minute: string): string | null => {
  if (!/^\d{1,2}$/.test(hour) || !/^\d{1,2}$/.test(minute)) return null
  const h = Number(hour)
  const m = Number(minute)
  if (h > 23 || m > 59) return null
  return `${pad(h)}:${pad(m)}`
}

/** Human-readable schedule; never expose raw cron syntax in the task UI. */
const cronLabel = (cron: string): string => {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return "自定义时间计划"
  const [minute, hour, day, month, weekday] = parts as [string, string, string, string, string]
  const clock = clockLabel(hour, minute)
  if (day === "*" && month === "*" && clock !== null) {
    if (weekday === "*") return `每天 ${clock}`
    if (weekday === "1-5") return `工作日 ${clock}`
    if (weekday === "0,6" || weekday === "6,0") return `周末 ${clock}`
    if (/^[0-6]$/.test(weekday)) return `每${WEEKDAYS[Number(weekday)]} ${clock}`
    if (/^[0-6](,[0-6])+$/.test(weekday)) {
      const days = weekday.split(",").map((value) => WEEKDAYS[Number(value)])
      return `每${days.join("、")} ${clock}`
    }
  }
  if (
    hour === "*" &&
    day === "*" &&
    month === "*" &&
    weekday === "*" &&
    minute.startsWith("*/")
  ) {
    const step = Number(minute.slice(2))
    if (Number.isFinite(step) && step > 0) return `每 ${step} 分钟`
  }
  return "自定义时间计划"
}

/** Human-readable trigger label used by the task cards and detail views. */
export const triggerLabel = (trigger: AutomationTrigger, timeZone?: string): string => {
  if (trigger.type === "at") {
    const parsed = Date.parse(trigger.at)
    if (Number.isFinite(parsed)) return `一次 · ${timeParts(parsed, trigger.tz ?? timeZone)}`
    return `一次 · ${trigger.at}`
  }
  if (trigger.type === "every") return `每 ${humanDuration(trigger.every)}`
  if (trigger.type === "cron") return cronLabel(trigger.cron)
  return "由连接器事件触发"
}

export const outcomeLabel = (outcome: AutomationOutcome | undefined): string => {
  if (outcome === undefined) return "尚未运行"
  switch (outcome) {
    case "fired":
      return "已执行"
    case "late":
      return "延迟执行"
    case "skipped":
      return "已跳过"
    case "disabled":
      return "已禁用"
    case "failed":
      return "执行失败"
    case "expired":
      return "已过期"
  }
}

export const statusLabel = (status: AutomationStatus): string => {
  if (status === "active") return "运行中"
  if (status === "paused") return "已暂停"
  return "已完成"
}
