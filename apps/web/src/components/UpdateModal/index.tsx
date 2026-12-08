import { Show } from "solid-js"
import { Markdown } from "../Markdown"
import type { UpdateInfo } from "../../services/update"
import "./UpdateModal.css"

export interface UpdateModalProps {
  readonly info: UpdateInfo
  readonly onClose: () => void
  readonly onDownload: (url: string) => void
}

export const UpdateModal = (props: UpdateModalProps) => (
  <div class="update-modal" role="dialog" aria-modal="true" aria-label="发现新版本">
    <div class="update-modal__mask" onClick={props.onClose} />
    <section class="update-modal__card">
      <header class="update-modal__head">
        <div class="update-modal__title">
          <span class="update-modal__eyebrow">发现新版本</span>
          <strong>{props.info.tag || `v${props.info.version}`}</strong>
          <Show when={props.info.name && props.info.name !== props.info.tag}>
            <span class="update-modal__name">{props.info.name}</span>
          </Show>
        </div>
        <Show when={props.info.downloadUrl}>
          <button
            type="button"
            class="update-modal__later update-modal__release"
            onClick={() => props.onDownload(props.info.url)}
          >
            查看发布页
          </button>
        </Show>
        <button
          type="button"
          class="update-modal__close"
          aria-label="关闭"
          onClick={props.onClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <div class="update-modal__meta">
        <span>当前 v{props.info.current}</span>
        <span class="update-modal__arrow">→</span>
        <span class="update-modal__latest">v{props.info.version}</span>
        <Show when={props.info.publishedAt.length > 0}>
          <span class="update-modal__date">
            {new Date(props.info.publishedAt).toLocaleDateString("zh-CN")}
          </span>
        </Show>
      </div>

      <div class="update-modal__notes">
        <Show
          when={props.info.notes.trim().length > 0}
          fallback={<p class="update-modal__empty">这个版本没有填写更新说明。</p>}
        >
          <Markdown text={props.info.notes} instant softBreaks={false} />
        </Show>
      </div>

      <footer class="update-modal__foot">
        <div class="update-modal__foot-minor">
          <button type="button" class="update-modal__later" onClick={props.onClose}>
            稍后
          </button>
        </div>
        <button
          type="button"
          class="update-modal__download"
          onClick={() => props.onDownload(props.info.downloadUrl ?? props.info.url)}
        >
          {props.info.downloadUrl ? "下载更新" : "前往下载"}
        </button>
      </footer>
    </section>
  </div>
)
