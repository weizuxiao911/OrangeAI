import { ErrorBoundary, Show, createEffect, createSignal, onCleanup, type Component } from "solid-js"
import { Dynamic } from "solid-js/web"
import { loadJsxPreview } from "../../services/jsxRunner"

export interface JsxPreviewProps {
  readonly source: string
  readonly fileName: string
  readonly directory?: string | undefined
  readonly onError?: ((message: string) => void) | undefined
  readonly onReady?: (() => void) | undefined
}

export const JsxPreview = (props: JsxPreviewProps) => {
  const [component, setComponent] = createSignal<Component | null>(null)
  let version = 0
  let dispose: (() => void) | undefined

  createEffect(() => {
    const source = props.source
    const fileName = props.fileName
    const directory = props.directory
    const current = ++version
    dispose?.()
    dispose = undefined
    setComponent(null)
    if (source.trim().length === 0) {
      props.onError?.("JSX 文件为空")
      return
    }
    if (!directory) {
      props.onError?.("尚未选择工作目录")
      return
    }
    void loadJsxPreview({ source, fileName, directory })
      .then((loaded) => {
        if (current !== version) {
          loaded.dispose()
          return
        }
        dispose = loaded.dispose
        setComponent(() => loaded.component)
        props.onReady?.()
      })
      .catch((cause: unknown) => {
        if (current === version) {
          props.onError?.(cause instanceof Error ? cause.message : String(cause))
        }
      })
  })

  onCleanup(() => {
    version += 1
    dispose?.()
  })

  return (
    <Show
      when={component()}
      fallback={<div class="file-workbench__preview-empty">正在运行 JSX…</div>}
    >
      {(loaded) => (
        <ErrorBoundary
          fallback={(error: unknown) => (
            <div class="file-workbench__preview-empty">
              JSX 运行失败：{error instanceof Error ? error.message : String(error)}
            </div>
          )}
        >
          <Dynamic component={loaded()} />
        </ErrorBoundary>
      )}
    </Show>
  )
}
