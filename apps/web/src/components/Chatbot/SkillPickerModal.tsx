import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import type { SkillInfo } from "@opencode/client"
import "./SkillPickerModal.css"

interface SkillPickerModalProps {
  readonly skills: readonly SkillInfo[]
  readonly onPick: (skillID: string) => void
  readonly onClose: () => void
}

/** 内置 skill://；应用配置在运行时配置根的 skills/；其余视为项目技能。 */
type SkillScope = "bundled" | "app" | "project"
const skillScope = (skill: SkillInfo): SkillScope => {
  if (skill.path.startsWith("skill://")) return "bundled"
  if (skill.path.includes("/config/skills/")) return "app"
  return "project"
}
const SCOPE_LABEL: Record<SkillScope, string> = {
  bundled: "内置",
  app: "应用",
  project: "项目",
}
const SCOPE_ORDER: Record<SkillScope, number> = { bundled: 2, app: 1, project: 0 }

const closeIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6.5 6.5 11 11m0-11-11 11" />
  </svg>
)

const searchIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="11" cy="11" r="6.4" />
    <path d="m16 16 4.2 4.2" />
  </svg>
)

export const SkillPickerModal = (props: SkillPickerModalProps) => {
  const [query, setQuery] = createSignal("")
  let searchInput: HTMLInputElement | undefined

  const filtered = createMemo(() => {
    const needle = query().trim().toLowerCase()
    const list = needle.length === 0
      ? [...props.skills]
      : props.skills.filter((skill) =>
          `${skill.id} ${skill.name} ${skill.description ?? ""}`.toLowerCase().includes(needle),
        )
    // 项目/应用技能优先，内置 skill:// 次之；同类按 name 排。
    return list.sort((a, b) => {
      const byScope = SCOPE_ORDER[skillScope(a)] - SCOPE_ORDER[skillScope(b)]
      if (byScope !== 0) return byScope
      return a.name.localeCompare(b.name)
    })
  })

  const pick = (skill: SkillInfo) => {
    props.onPick(skill.id)
    props.onClose()
  }

  onMount(() => {
    searchInput?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose()
    }
    window.addEventListener("keydown", onKey)
    onCleanup(() => window.removeEventListener("keydown", onKey))
  })

  return (
    <div class="modal-layer" role="presentation" onPointerDown={props.onClose}>
      <section
        class="model-modal skill-picker"
        role="dialog"
        aria-modal="true"
        aria-label="选择技能"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header class="model-modal__head">
          <strong>选择技能</strong>
          <span class="grow" />
          <button class="icon-button" aria-label="关闭" onClick={props.onClose}>
            {closeIcon}
          </button>
        </header>

        <div class="skill-picker__search">
          {searchIcon}
          <input
            ref={searchInput}
            placeholder="搜索技能…"
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </div>

        <div class="model-modal__body skill-picker__body">
          <div class="skill-picker__hint">点击即可把 @技能 填入输入框</div>
          <Show
            when={filtered().length > 0}
            fallback={<div class="skill-picker__empty">没有匹配的技能</div>}
          >
            <For each={filtered()}>
              {(skill) => (
                <button class="skill-pick" onClick={() => pick(skill)}>
                  <span class="skill-pick__top">
                    <strong>{skill.name}</strong>
                    <code>@{skill.id}</code>
                    <Show when={skillScope(skill) !== "bundled"}>
                      <span class="skill-pick__scope">{SCOPE_LABEL[skillScope(skill)]}</span>
                    </Show>
                    <Show when={skill.autoinvoke}>
                      <span class="skill-pick__auto">自动</span>
                    </Show>
                  </span>
                  <Show when={skill.description}>
                    <span class="skill-pick__desc">{skill.description}</span>
                  </Show>
                </button>
              )}
            </For>
          </Show>
        </div>
      </section>
    </div>
  )
}
