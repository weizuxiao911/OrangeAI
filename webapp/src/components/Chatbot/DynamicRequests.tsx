import { For, Show, createMemo, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import type { FormField, FormInfo, PermissionRequest } from "@opencode/client"
import { api } from "../../services/api"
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
      props.onToast("已提交")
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

  const handleEnter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.isComposing || submitting()) return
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
                    <input
                      class="text-input"
                      type={field.type === "string" ? (field.format ?? "text") : "text"}
                      placeholder={field.type === "string" ? field.placeholder : ""}
                      value={String(valueOf(field))}
                      onInput={(event) => setAnswers(field.key, event.currentTarget.value)}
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
                      <input
                        class="text-input form-option__custom"
                        placeholder="其他答案…"
                        value={customValue(field)}
                        onInput={(event) => setAnswers(field.key, event.currentTarget.value)}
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
                          class="form-option"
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

export const DynamicRequests = (props: RequestsProps) => (
  <Show when={props.permissions.length > 0 || props.forms.length > 0}>
    <section class="dynamic-requests">
      <For each={props.permissions}>
        {(request) => (
          <div class="request-card request-card--permission">
            <header class="request-card__head">
              <span class="request-badge">权限</span>
              <strong>{request.action}</strong>
            </header>
            <div class="request-resources">
              <For each={request.resources}>{(resource) => <code>{resource}</code>}</For>
            </div>
            <Show when={request.message}>
              <p class="request-message">{request.message}</p>
            </Show>
            <div class="request-card__actions">
              <button
                class="button button--ghost"
                onClick={() => {
                  void api.replyPermission(props.sessionID, request.id, "reject").then(props.onRefresh)
                }}
              >
                拒绝
              </button>
              <button
                class="button button--ghost"
                onClick={() => {
                  void api.replyPermission(props.sessionID, request.id, "always").then(props.onRefresh)
                }}
              >
                总是允许
              </button>
              <button
                class="button button--primary"
                onClick={() => {
                  void api.replyPermission(props.sessionID, request.id, "once").then(props.onRefresh)
                }}
              >
                允许一次
              </button>
            </div>
          </div>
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
