import { For, Show, createMemo, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import type { FormField, FormInfo, PermissionRequest } from "@opencode/client"
import { api } from "../../services/api"
import { DiffView, type DiffFileInfo } from "./Diff"
import "./DynamicRequests.css"

interface RequestsProps {
  readonly sessionID: string
  readonly permissions: readonly PermissionRequest[]
  readonly forms: readonly FormInfo[]
  readonly onRefresh: () => void
  readonly onToast: (message: string) => void
}

const isHidden = (field: FormField): boolean => "hidden" in field && field.hidden === true
const isRequired = (field: FormField): boolean => "required" in field && field.required === true

const fieldTitle = (field: FormField, index: number): string =>
  field.title ?? (field.type === "external" ? `外部表单 ${index + 1}` : `问题 ${index + 1}`)

const FormRequest = (props: {
  readonly sessionID: string
  readonly form: FormInfo
  readonly onRefresh: () => void
  readonly onToast: (message: string) => void
}) => {
  const [answers, setAnswers] = createStore<Record<string, unknown>>({})
  const [submitting, setSubmitting] = createSignal(false)
  const [active, setActive] = createSignal(0)
  const [error, setError] = createSignal("")

  const fields = createMemo(() => props.form.fields.filter((field) => !isHidden(field)))
  const activeIndex = () => Math.min(active(), Math.max(fields().length - 1, 0))
  const activeField = () => fields()[activeIndex()]
  const last = () => activeIndex() >= fields().length - 1

  const title = () =>
    props.form.metadata?.kind === "question" && props.form.title === "Questions"
      ? "需要你回答"
      : props.form.title

  const answered = (field: FormField): boolean => {
    const value = answers[field.key]
    if (value === undefined) return false
    if (field.type === "string") {
      return (
        typeof value === "string" &&
        (value.trim().length > 0 || (field.options ?? []).some((option) => option.value === value))
      )
    }
    if (field.type === "number" || field.type === "integer") {
      return typeof value === "number" && Number.isFinite(value)
    }
    if (field.type === "boolean") return typeof value === "boolean"
    if (field.type === "multiselect") return Array.isArray(value) && value.length > 0
    return false
  }

  const missingRequired = () =>
    fields().filter((field) => {
      if (!isRequired(field) || field.type === "external") return false
      const value = answers[field.key]
      if (field.type === "string") {
        return typeof value !== "string" || value.trim().length === 0
      }
      if (field.type === "number" || field.type === "integer") {
        return typeof value !== "number" || !Number.isFinite(value)
      }
      if (field.type === "boolean") return typeof value !== "boolean"
      if (field.type === "multiselect") {
        return !Array.isArray(value) || value.length < (field.minItems ?? 1)
      }
      return false
    })

  const setDefault = (field: FormField) => {
    if (field.type === "boolean") return field.default ?? false
    if (field.type === "number" || field.type === "integer") {
      return typeof field.default === "number" ? field.default : ""
    }
    if (field.type === "multiselect") return field.default ?? []
    if (field.type === "string") return field.default ?? ""
    return ""
  }

  const valueOf = (field: FormField): unknown => answers[field.key] ?? setDefault(field)

  const submit = async () => {
    if (submitting()) return
    const missing = missingRequired()
    if (missing.length > 0) {
      const first = missing[0]
      if (first) setActive(fields().indexOf(first))
      setError(`请填写：${missing.map((field) => field.title ?? field.key).join("、")}`)
      return
    }
    const answer: Record<string, unknown> = {}
    for (const field of fields()) {
      if (field.type === "external") continue
      const value = answers[field.key]
      if (value === undefined) continue
      if (typeof value === "string") {
        const trimmed = value.trim()
        if (trimmed.length > 0) answer[field.key] = trimmed
      } else if (typeof value === "number") {
        if (Number.isFinite(value)) answer[field.key] = value
      } else {
        answer[field.key] = value
      }
    }
    setError("")
    setSubmitting(true)
    try {
      await api.replyForm(props.sessionID, props.form.id, answer)
      // 提交后表单会自行消失，不需要 toast 打扰。
      props.onRefresh()
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "提交失败")
    } finally {
      setSubmitting(false)
    }
  }

  const next = () => {
    const field = activeField()
    if (field && isRequired(field) && !answered(field)) {
      setError(`请填写：${field.title ?? field.key}`)
      return
    }
    setError("")
    setActive(activeIndex() + 1)
  }

  /**
   * 与 chatbot 输入框一致：Enter 提交/下一步，Shift·Alt+Enter 在光标处插换行。
   * question 的答案经 replyForm 提交，这里只负责把换行写进 string 字段。
   */
  const handleFieldKeyDown = (event: KeyboardEvent, field: FormField) => {
    if (event.key !== "Enter" || event.isComposing || submitting()) return
    if (event.shiftKey || event.altKey) {
      event.preventDefault()
      const area = event.currentTarget as HTMLTextAreaElement
      const value = area.value
      const start = area.selectionStart ?? value.length
      const end = area.selectionEnd ?? start
      const next = `${value.slice(0, start)}\n${value.slice(end)}`
      setAnswers(field.key, next)
      requestAnimationFrame(() => {
        area.selectionStart = start + 1
        area.selectionEnd = start + 1
      })
      return
    }
    event.preventDefault()
    if (!last()) {
      next()
      return
    }
    void submit()
  }

  const optionValue = (field: FormField, value: unknown): string => {
    const text = String(value ?? "")
    if (field.type === "string" && field.options?.some((option) => option.value === text)) {
      return text
    }
    return ""
  }

  const customValue = (field: FormField): string => {
    if (field.type !== "string" || !field.options || field.options.length === 0) {
      return String(valueOf(field))
    }
    const value = String(valueOf(field))
    return optionValue(field, value) === "" ? value : ""
  }

  /** 多选里不属于任何预设选项的值，视为用户自定义项。 */
  const customMultiValue = (field: FormField): string => {
    if (field.type !== "multiselect") return ""
    const values = (valueOf(field) as string[] | undefined) ?? []
    const optionSet = new Set((field.options ?? []).map((option) => option.value))
    return values.find((value) => !optionSet.has(value)) ?? ""
  }

  /** 改写自定义项：先剔除所有非预设值，再写入新值（空则只剔除）。 */
  const setCustomMultiValue = (field: FormField, text: string): void => {
    if (field.type !== "multiselect") return
    const optionSet = new Set(field.options.map((option) => option.value))
    const preset = ((valueOf(field) as string[] | undefined) ?? []).filter((value) =>
      optionSet.has(value),
    )
    if (text.trim().length > 0) preset.push(text)
    setAnswers(field.key, preset)
  }

  const cancel = async () => {
    setSubmitting(true)
    try {
      await api.cancelForm(
        props.sessionID,
        props.form.id,
        "用户忽略了这个问题，请根据现有信息继续。",
      )
      props.onToast("已忽略")
      props.onRefresh()
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "忽略失败")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      class="request-card request-card--form"
      onSubmit={(event) => {
        event.preventDefault()
        if (!last()) {
          setActive(activeIndex() + 1)
          return
        }
        void submit()
      }}
    >
      <header class="request-card__head">
        <span class="request-badge">需要你回答</span>
        <strong>{props.form.title}</strong>
        <span class="grow" />
        <span class="request-progress">
          {activeIndex() + 1} / {fields().length}
        </span>
        <button
          type="button"
          class="icon-button"
          aria-label="忽略"
          title="忽略"
          onClick={() => void cancel()}
        >
          <svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>

      <Show when={fields().length > 1}>
        <div class="form-tabs" role="tablist">
          <For each={fields()}>
            {(field, index) => (
              <button
                type="button"
                role="tab"
                class="form-tab"
                classList={{ "is-active": activeIndex() === index() }}
                aria-selected={activeIndex() === index()}
                onClick={() => setActive(index())}
              >
                {fieldTitle(field, index())}
              </button>
            )}
          </For>
        </div>
      </Show>

      <div class="form-body">
        <Show
          when={activeField()}
          keyed
          fallback={<div class="model-state">这个表单没有可填写的问题。</div>}
        >
          {(field) => (
            <div class="form-field">
              <Show when={field.type !== "external"}>
                <div class="form-field__title">
                  {field.title ?? field.key}
                  <Show when={isRequired(field)}><span class="required">*</span></Show>
                </div>
              </Show>
              <Show when={field.description}>
                <p class="form-field__description">{field.description}</p>
              </Show>

              <Show when={field.type === "string"}>
                <Show
                  when={field.type === "string" && field.options && field.options.length > 0}
                  fallback={
                    <textarea
                      class="text-input text-input--multiline"
                      rows={2}
                      placeholder={field.type === "string" ? field.placeholder : ""}
                      value={String(valueOf(field))}
                      onInput={(event) => setAnswers(field.key, event.currentTarget.value)}
                      onKeyDown={(event) => handleFieldKeyDown(event, field)}
                    />
                  }
                >
                  <div class="form-options">
                    <For each={field.type === "string" ? field.options ?? [] : []}>
                      {(option) => {
                        const selected = () => String(valueOf(field)) === option.value
                        return (
                          <button
                            type="button"
                            class="form-option"
                            classList={{ "is-selected": selected() }}
                            onClick={() => setAnswers(field.key, option.value)}
                          >
                            <span class="form-option__mark" />
                            <span class="form-option__body">
                              <strong>{option.label ?? option.value}</strong>
                              <Show when={option.description}>
                                <small>{option.description}</small>
                              </Show>
                            </span>
                          </button>
                        )
                      }}
                    </For>
                    <Show when={field.type === "string" && field.custom}>
                      <textarea
                        class="text-input text-input--multiline form-option__custom"
                        rows={2}
                        placeholder="其他答案…"
                        value={customValue(field)}
                        onInput={(event) => setAnswers(field.key, event.currentTarget.value)}
                        onKeyDown={(event) => handleFieldKeyDown(event, field)}
                      />
                    </Show>
                  </div>
                </Show>
              </Show>

              <Show when={field.type === "number" || field.type === "integer"}>
                <input
                  class="text-input"
                  type="number"
                  value={String(valueOf(field))}
                  onInput={(event) => {
                    const value = event.currentTarget.value
                    setAnswers(field.key, value === "" ? "" : Number(value))
                  }}
                />
              </Show>

              <Show when={field.type === "boolean"}>
                <label class="switch-row">
                  <input
                    type="checkbox"
                    checked={Boolean(valueOf(field))}
                    onChange={(event) => setAnswers(field.key, event.currentTarget.checked)}
                  />
                  <span>{field.title ?? field.key}</span>
                </label>
              </Show>

              <Show when={field.type === "multiselect"}>
                <div class="form-options">
                  <For each={field.type === "multiselect" ? field.options : []}>
                    {(option) => {
                      const selected = () =>
                        (valueOf(field) as string[] | undefined)?.includes(option.value) ?? false
                      return (
                        <button
                          type="button"
                          class="form-option form-option--multi"
                          classList={{ "is-selected": selected() }}
                          onClick={() => {
                            const current = new Set((valueOf(field) as string[] | undefined) ?? [])
                            if (selected()) current.delete(option.value)
                            else current.add(option.value)
                            setAnswers(field.key, [...current])
                          }}
                        >
                          <span class="form-option__mark" />
                          <span class="form-option__body">
                            <strong>{option.label ?? option.value}</strong>
                            <Show when={option.description}>
                              <small>{option.description}</small>
                            </Show>
                          </span>
                        </button>
                      )
                    }}
                  </For>
                  <Show when={field.type === "multiselect"}>
                    <textarea
                      class="text-input text-input--multiline form-option__custom form-option--multi-input"
                      rows={2}
                      placeholder="其他答案…"
                      value={customMultiValue(field)}
                      onInput={(event) => setCustomMultiValue(field, event.currentTarget.value)}
                      onKeyDown={(event) => handleFieldKeyDown(event, field)}
                    />
                  </Show>
                </div>
              </Show>

              <Show when={field.type === "external"}>
                <a class="text-button" href={field.type === "external" ? field.url : "#"} target="_blank" rel="noreferrer">
                  {field.title ?? "打开外部表单"}
                </a>
              </Show>
            </div>
          )}
        </Show>
      </div>

      <div class="request-card__actions">
        <button type="button" class="button button--ghost" disabled={submitting()} onClick={() => void cancel()}>
          忽略
        </button>
        <span class="grow" />
        <Show when={activeIndex() > 0}>
          <button
            type="button"
            class="button button--ghost"
            disabled={submitting()}
            onClick={() => setActive(activeIndex() - 1)}
          >
            上一步
          </button>
        </Show>
        <Show
          when={!last()}
          fallback={
            <button type="submit" class="button button--primary" disabled={submitting()}>
              {submitting() ? "提交中…" : "提交"}
            </button>
          }
        >
          <button
            type="button"
            class="button button--primary"
            disabled={submitting()}
            onClick={() => setActive(activeIndex() + 1)}
          >
            下一步
          </button>
        </Show>
      </div>
    </form>
  )
}

const ACTION_LABELS: Record<string, string> = {
  edit: "修改文件",
  write: "写入文件",
  read: "读取文件",
  delete: "删除文件",
  move: "移动文件",
  rename: "重命名文件",
  shell: "执行命令",
  bash: "执行命令",
  webfetch: "访问网络",
  websearch: "搜索网络",
  skill: "使用技能",
  subagent: "启动子任务",
  external_directory: "访问外部目录",
}

const actionLabel = (action: string): string => ACTION_LABELS[action] ?? action

const isShellAction = (action: string): boolean => action === "shell" || action === "bash"

/** 权限请求里 `metadata.files` 与工具卡同构，直接复用 diff 渲染。 */
const permissionFiles = (request: PermissionRequest): DiffFileInfo[] => {
  const result: DiffFileInfo[] = []
  const files = request.metadata?.["files"]
  if (Array.isArray(files)) {
    for (const item of files) {
      if (item === null || typeof item !== "object") continue
      const record = item as Record<string, unknown>
      const file = typeof record["file"] === "string" ? record["file"] : undefined
      const patch = typeof record["patch"] === "string" ? record["patch"] : undefined
      if (!file && !patch) continue
      result.push({
        file: file ?? "(未知文件)",
        ...(patch === undefined ? {} : { patch }),
        ...(typeof record["status"] === "string" ? { status: record["status"] } : {}),
        ...(typeof record["additions"] === "number" ? { additions: record["additions"] } : {}),
        ...(typeof record["deletions"] === "number" ? { deletions: record["deletions"] } : {}),
      })
    }
  }
  if (result.length === 0) {
    const diff = request.metadata?.["diff"]
    if (typeof diff === "string" && diff.trim().length > 0) {
      const filepath = request.metadata?.["filepath"]
      result.push({
        file: typeof filepath === "string" && filepath.length > 0 ? filepath : "改动",
        patch: diff,
      })
    }
  }
  return result
}

/** 权限卡：先看清要改什么，再决定允许/拒绝；拒绝原因选填、回传给模型。 */
const PermissionCard = (props: {
  readonly sessionID: string
  readonly request: PermissionRequest
  readonly onRefresh: () => void
  readonly onToast: (message: string) => void
}) => {
  const [busy, setBusy] = createSignal<"once" | "always" | "reject" | null>(null)
  const [rejecting, setRejecting] = createSignal(false)
  const [reason, setReason] = createSignal("")
  const files = createMemo(() => permissionFiles(props.request))
  const rules = () => props.request.save ?? []
  const additions = () => files().reduce((sum, file) => sum + (file.additions ?? 0), 0)
  const deletions = () => files().reduce((sum, file) => sum + (file.deletions ?? 0), 0)

  const reply = async (decision: "once" | "always" | "reject"): Promise<void> => {
    if (busy() !== null) return
    setBusy(decision)
    try {
      const message = decision === "reject" ? reason().trim() : ""
      await api.replyPermission(
        props.sessionID,
        props.request.id,
        decision,
        message.length > 0 ? message : undefined,
      )
      props.onRefresh()
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : "处理权限请求失败")
    } finally {
      setBusy(null)
    }
  }

  const cancelReject = (): void => {
    setRejecting(false)
    setReason("")
  }

  return (
    <div class="request-card request-card--permission">
      <header class="request-card__head">
        <span class="request-badge">权限</span>
        <strong>{actionLabel(props.request.action)}</strong>
        <Show when={files().length > 0}>
          <span class="request-stat">
            <b class="is-add">+{additions()}</b>
            <b class="is-del">-{deletions()}</b>
          </span>
        </Show>
      </header>

      <Show
        when={!isShellAction(props.request.action) || props.request.resources.length === 0}
        fallback={
          <pre class="request-command">
            <code>{props.request.resources.join("\n")}</code>
          </pre>
        }
      >
        <Show when={files().length === 0}>
          <div class="request-resources">
            <For each={props.request.resources}>{(resource) => <code>{resource}</code>}</For>
          </div>
        </Show>
      </Show>

      <Show when={files().length > 0}>
        <div class="permission-diff">
          <DiffView files={files()} />
        </div>
      </Show>

      <Show when={props.request.message}>
        <p class="request-message">{props.request.message}</p>
      </Show>

      <Show when={rules().length > 0}>
        <p class="request-save" title={rules().join("\n")}>
          「总是允许」会记住 {rules().length} 条规则，可在设置 → 权限里撤销
        </p>
      </Show>

      <Show
        when={rejecting()}
        fallback={
          <div class="request-card__actions">
            <button
              type="button"
              class="button button--ghost"
              disabled={busy() !== null}
              onClick={() => setRejecting(true)}
            >
              拒绝
            </button>
            <Show when={rules().length > 0}>
              <button
                type="button"
                class="button button--ghost"
                disabled={busy() !== null}
                onClick={() => void reply("always")}
              >
                总是允许
              </button>
            </Show>
            <button
              type="button"
              class="button button--primary"
              disabled={busy() !== null}
              onClick={() => void reply("once")}
            >
              {busy() === "once" ? "允许中…" : "允许一次"}
            </button>
          </div>
        }
      >
        <div class="request-reject">
          <input
            class="text-input"
            placeholder="拒绝原因（选填，会告诉 AI 怎么改）"
            value={reason()}
            autofocus
            onInput={(event) => setReason(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                cancelReject()
                return
              }
              if (event.key === "Enter" && !event.isComposing) {
                event.preventDefault()
                void reply("reject")
              }
            }}
          />
          <div class="request-reject__actions">
            <button type="button" class="button button--ghost" onClick={cancelReject}>
              取消
            </button>
            <button
              type="button"
              class="button button--ghost request-reject__confirm"
              disabled={busy() !== null}
              onClick={() => void reply("reject")}
            >
              {busy() === "reject" ? "拒绝中…" : "确认拒绝"}
            </button>
          </div>
        </div>
      </Show>
    </div>
  )
}

export const DynamicRequests = (props: RequestsProps) => (
  <Show when={props.permissions.length > 0 || props.forms.length > 0}>
    <section class="dynamic-requests">
      <For each={props.permissions}>
        {(request) => (
          <PermissionCard
            sessionID={props.sessionID}
            request={request}
            onRefresh={props.onRefresh}
            onToast={props.onToast}
          />
        )}
      </For>
      <For each={props.forms}>
        {(form) => (
          <FormRequest
            sessionID={props.sessionID}
            form={form}
            onRefresh={props.onRefresh}
            onToast={props.onToast}
          />
        )}
      </For>
    </section>
  </Show>
)
