/**
 * 视频剪辑覆盖层契约：人工编辑只写 `剪辑/edit.json`，不碰 AI 产出的工程文件。
 *
 * 设计见 docs/视频剪辑工作台设计.md：
 *   - 基座来自 `流水线/build/timeline.json`（场景、台词、字幕）；
 *   - 覆盖层按片段 id 合并，字段级覆盖，未写字段继承基座；
 *   - `剪辑/edits.jsonl` 追加操作日志，供 AI 感知与追溯。
 *
 * 本模块是纯函数（无 DOM），便于在 UI 与测试里复用。
 */

export type VideoTrack = "画面" | "配音" | "字幕" | "音乐"

export const VIDEO_TRACKS: readonly VideoTrack[] = ["画面", "配音", "字幕", "音乐"]

/** 编辑目录：项目根下固定位置，不随构建清理。 */
export const EDIT_DIR = "剪辑"
export const EDIT_FILE = "剪辑/edit.json"
export const EDIT_LOG = "剪辑/edits.jsonl"

/** 基座片段：由 timeline / script 派生，UI 只读。 */
export type BaseClip = {
  readonly id: string
  readonly track: VideoTrack
  readonly name: string
  readonly start: number
  readonly duration: number
  readonly text?: string
}

/** 关键帧：片段内时间 t（秒）上的属性值，渲染时线性插值。 */
export type Keyframe = {
  readonly t: number
  readonly opacity?: number
  readonly scale?: number
  /** 到下一个关键帧之间的插值曲线，默认线性。 */
  readonly easing?: "linear" | "ease-in" | "ease-out" | "ease-in-out"
}

/** 入转场：画面叠加层的进入方式。 */
export type Transition = {
  readonly kind: "fade" | "slide-up" | "slide-left"
  readonly duration: number
}

/** 字幕样式覆盖。 */
export type TextStyle = {
  readonly fontSize?: number
  readonly color?: string
  readonly stroke?: string
}

/** edit.json 里的单条覆盖。 */
export type EditClip = {
  /** 唯一 id；基座片段的第一个覆盖沿用基座 id，拆分出的后续片段用 `<base>~<n>`。 */
  readonly id: string
  /** 归属的基座片段 id（asset 片段没有）。 */
  readonly base?: string
  readonly source: "timeline" | "asset" | "shot"
  readonly track: VideoTrack
  /** 时间轴绝对起点（秒）。 */
  readonly start?: number
  /** 源素材入点（秒）。 */
  readonly in?: number
  /** 源素材出点（秒）。 */
  readonly out?: number
  readonly speed?: number
  /** 字幕文本覆盖。 */
  readonly text?: string
  /** 音频增益（0–1 以上）。 */
  readonly gain?: number
  readonly fadeIn?: number
  readonly fadeOut?: number
  /** asset 片段：相对项目根的素材路径、显示名与类型。 */
  readonly path?: string
  readonly name?: string
  readonly kind?: "video" | "audio" | "image"
  /** source=shot 时：镜头配方 id 与参数。 */
  readonly shot?: string
  readonly params?: Readonly<Record<string, string>>
  readonly keyframes?: readonly Keyframe[]
  readonly transitionIn?: Transition
  readonly style?: TextStyle
}

export type TrackState = {
  readonly locked?: boolean
  readonly muted?: boolean
}

export type EditDoc = {
  readonly version: 1
  readonly updatedAt?: string
  readonly tracks: Readonly<Partial<Record<VideoTrack, TrackState>>>
  readonly clips: Readonly<Record<string, EditClip>>
  /** 被隐藏的基座片段 id。 */
  readonly removed: readonly string[]
}

/** 合并后的可渲染片段：基座 + 覆盖。 */
export type MergedClip = {
  readonly id: string
  readonly baseID: string
  readonly source: "timeline" | "asset" | "shot"
  readonly track: VideoTrack
  readonly name: string
  readonly start: number
  readonly duration: number
  readonly in: number
  readonly out: number
  readonly speed: number
  readonly text?: string
  readonly gain: number
  readonly fadeIn: number
  readonly fadeOut: number
  readonly path?: string
  readonly kind?: "video" | "audio" | "image"
  readonly shot?: string
  readonly params?: Readonly<Record<string, string>>
  readonly keyframes: readonly Keyframe[]
  readonly transitionIn?: Transition
  readonly style: TextStyle
}

const MIN_DURATION = 0.2

const num = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback

const round = (value: number): number => Math.round(value * 1000) / 1000

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

export const emptyEditDoc = (): EditDoc => ({
  version: 1,
  tracks: {},
  clips: {},
  removed: [],
})

/** 宽松解析：坏字段回退默认值，坏条目丢弃；永不抛错。 */
export const parseEditDoc = (raw: unknown): EditDoc => {
  const value = (typeof raw === "string" ? safeJSON(raw) : raw) as Record<string, unknown> | undefined
  if (!value || typeof value !== "object") return emptyEditDoc()
  const clips: Record<string, EditClip> = {}
  const rawClips = value.clips
  if (rawClips && typeof rawClips === "object") {
    for (const [id, entry] of Object.entries(rawClips as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue
      const item = entry as Record<string, unknown>
      const track = VIDEO_TRACKS.find((name) => name === item.track)
      const source = item.source === "asset" ? "asset" : item.source === "shot" ? "shot" : "timeline"
      if (!track) continue
      clips[id] = {
        id,
        source,
        track,
        ...(typeof item.base === "string" ? { base: item.base } : {}),
        ...(typeof item.start === "number" ? { start: num(item.start, 0) } : {}),
        ...(typeof item.in === "number" ? { in: num(item.in, 0) } : {}),
        ...(typeof item.out === "number" ? { out: num(item.out, 0) } : {}),
        ...(typeof item.speed === "number" ? { speed: clamp(num(item.speed, 1), 0.25, 4) } : {}),
        ...(typeof item.text === "string" ? { text: item.text } : {}),
        ...(typeof item.gain === "number" ? { gain: clamp(num(item.gain, 1), 0, 4) } : {}),
        ...(typeof item.fadeIn === "number" ? { fadeIn: Math.max(0, num(item.fadeIn, 0)) } : {}),
        ...(typeof item.fadeOut === "number" ? { fadeOut: Math.max(0, num(item.fadeOut, 0)) } : {}),
        ...(typeof item.path === "string" ? { path: item.path } : {}),
        ...(typeof item.name === "string" ? { name: item.name } : {}),
        ...(item.kind === "video" || item.kind === "audio" || item.kind === "image" ? { kind: item.kind } : {}),
        ...(typeof item.shot === "string" ? { shot: item.shot } : {}),
        ...(Array.isArray(item.keyframes)
          ? {
              keyframes: item.keyframes
                .filter((frame): frame is Record<string, unknown> => Boolean(frame) && typeof frame === "object")
                .map((frame): Keyframe => ({
                  t: Math.max(0, num(frame.t, 0)),
                  ...(typeof frame.opacity === "number" ? { opacity: clamp(num(frame.opacity, 1), 0, 1) } : {}),
                  ...(typeof frame.scale === "number" ? { scale: clamp(num(frame.scale, 1), 0.1, 4) } : {}),
                  ...(frame.easing === "ease-in" || frame.easing === "ease-out" || frame.easing === "ease-in-out" || frame.easing === "linear"
                    ? { easing: frame.easing }
                    : {}),
                }))
                .sort((left, right) => left.t - right.t),
            }
          : {}),
        ...(item.transitionIn && typeof item.transitionIn === "object"
          ? {
              transitionIn: {
                kind:
                  (item.transitionIn as Record<string, unknown>).kind === "slide-up"
                    ? "slide-up"
                    : (item.transitionIn as Record<string, unknown>).kind === "slide-left"
                      ? "slide-left"
                      : "fade",
                duration: Math.max(0, num((item.transitionIn as Record<string, unknown>).duration, 0.3)),
              },
            }
          : {}),
        ...(item.style && typeof item.style === "object"
          ? {
              style: {
                ...(typeof (item.style as Record<string, unknown>).fontSize === "number"
                  ? { fontSize: clamp(num((item.style as Record<string, unknown>).fontSize, 0), 8, 200) }
                  : {}),
                ...(typeof (item.style as Record<string, unknown>).color === "string"
                  ? { color: (item.style as Record<string, unknown>).color as string }
                  : {}),
                ...(typeof (item.style as Record<string, unknown>).stroke === "string"
                  ? { stroke: (item.style as Record<string, unknown>).stroke as string }
                  : {}),
              },
            }
          : {}),
        ...(item.params && typeof item.params === "object"
          ? {
              params: Object.fromEntries(
                Object.entries(item.params as Record<string, unknown>)
                  .filter((pair): pair is [string, string] => typeof pair[1] === "string"),
              ),
            }
          : {}),
      }
    }
  }
  const removed = Array.isArray(value.removed)
    ? value.removed.filter((item): item is string => typeof item === "string")
    : []
  const tracks: Partial<Record<VideoTrack, TrackState>> = {}
  if (value.tracks && typeof value.tracks === "object") {
    for (const track of VIDEO_TRACKS) {
      const entry = (value.tracks as Record<string, unknown>)[track]
      if (!entry || typeof entry !== "object") continue
      const item = entry as Record<string, unknown>
      tracks[track] = {
        ...(typeof item.locked === "boolean" ? { locked: item.locked } : {}),
        ...(typeof item.muted === "boolean" ? { muted: item.muted } : {}),
      }
    }
  }
  return {
    version: 1,
    ...(typeof value.updatedAt === "string" ? { updatedAt: value.updatedAt } : {}),
    tracks,
    clips,
    removed,
  }
}

const safeJSON = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** 序列化（稳定字段顺序，便于 diff 与人工阅读）。 */
export const serializeEditDoc = (doc: EditDoc): string =>
  `${JSON.stringify(
    {
      version: 1,
      updatedAt: doc.updatedAt ?? new Date().toISOString(),
      tracks: doc.tracks,
      clips: doc.clips,
      removed: doc.removed,
    },
    null,
    2,
  )}\n`

/** 旧版 `.video/edit-tracks.json` 的一次性迁移。 */
export const migrateLegacyOverlay = (raw: unknown): EditDoc => {
  const value = (typeof raw === "string" ? safeJSON(raw) : raw) as { clips?: unknown } | undefined
  const list = Array.isArray(value?.clips) ? value.clips : []
  const clips: Record<string, EditClip> = {}
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue
    const item = entry as Record<string, unknown>
    if (typeof item.id !== "string") continue
    const track = VIDEO_TRACKS.find((name) => name === item.track)
    const kind = item.kind === "video" || item.kind === "audio" || item.kind === "image" ? item.kind : undefined
    if (!track || !kind || typeof item.path !== "string") continue
    clips[item.id] = {
      id: item.id,
      source: "asset",
      track,
      start: num(item.start, 0),
      in: 0,
      out: Math.max(MIN_DURATION, num(item.duration, 3)),
      speed: 1,
      path: item.path,
      name: typeof item.name === "string" ? item.name : item.path.split("/").pop() ?? item.path,
      kind,
    }
  }
  return { version: 1, tracks: {}, clips, removed: [] }
}

const durationOf = (inPoint: number, outPoint: number, speed: number): number =>
  Math.max(MIN_DURATION, round((outPoint - inPoint) / clamp(speed, 0.25, 4)))

/**
 * 合并基座与覆盖层：按基座 id 分组，字段级覆盖，`removed` 只隐藏未被覆盖的默认片段。
 * 覆盖层里找不到基座的条目保留在 edit.json（孤立），但不进入渲染结果。
 */
export const mergeClips = (bases: readonly BaseClip[], doc: EditDoc): readonly MergedClip[] => {
  const overrides = new Map<string, EditClip[]>()
  for (const clip of Object.values(doc.clips)) {
    if (clip.source !== "timeline") continue
    const key = clip.base ?? clip.id
    const list = overrides.get(key) ?? []
    list.push(clip)
    overrides.set(key, list)
  }
  const merged: MergedClip[] = []
  const baseIDs = new Set(bases.map((base) => base.id))
  for (const base of bases) {
    const list = (overrides.get(base.id) ?? []).slice().sort((left, right) => num(left.start, base.start) - num(right.start, base.start))
    const removed = doc.removed.includes(base.id)
    if (list.length === 0) {
      if (removed) continue
      merged.push({
        id: base.id,
        baseID: base.id,
        source: "timeline",
        track: base.track,
        name: base.name,
        start: base.start,
        duration: Math.max(MIN_DURATION, base.duration),
        in: 0,
        out: Math.max(MIN_DURATION, base.duration),
        speed: 1,
        ...(base.text !== undefined ? { text: base.text } : {}),
        gain: 1,
        fadeIn: 0,
        fadeOut: 0,
        keyframes: [],
        style: {},
      })
      continue
    }
    for (const clip of list) {
      if (removed && clip.id === base.id) continue
      const inPoint = Math.max(0, num(clip.in, 0))
      const outPoint = Math.max(inPoint + MIN_DURATION, num(clip.out, base.duration))
      const speed = clamp(num(clip.speed, 1), 0.25, 4)
      merged.push({
        id: clip.id,
        baseID: base.id,
        source: "timeline",
        track: clip.track,
        name: base.name,
        start: Math.max(0, num(clip.start, base.start)),
        duration: durationOf(inPoint, outPoint, speed),
        in: inPoint,
        out: outPoint,
        speed,
        ...(clip.text !== undefined ? { text: clip.text } : base.text !== undefined ? { text: base.text } : {}),
        gain: clamp(num(clip.gain, 1), 0, 4),
        fadeIn: Math.max(0, num(clip.fadeIn, 0)),
        fadeOut: Math.max(0, num(clip.fadeOut, 0)),
        keyframes: clip.keyframes ?? [],
        ...(clip.transitionIn !== undefined ? { transitionIn: clip.transitionIn } : {}),
        style: clip.style ?? {},
      })
    }
  }
  // asset / shot 片段：只存在于覆盖层。
  for (const clip of Object.values(doc.clips)) {
    if ((clip.source !== "asset" && clip.source !== "shot") || doc.removed.includes(clip.id)) continue
    if (!baseIDs.has(clip.id)) {
      const inPoint = Math.max(0, num(clip.in, 0))
      const outPoint = Math.max(inPoint + MIN_DURATION, num(clip.out, MIN_DURATION))
      const speed = clamp(num(clip.speed, 1), 0.25, 4)
      merged.push({
        id: clip.id,
        baseID: clip.id,
        source: clip.source,
        track: clip.track,
        name: clip.name ?? clip.path?.split("/").pop() ?? "素材",
        start: Math.max(0, num(clip.start, 0)),
        duration: durationOf(inPoint, outPoint, speed),
        in: inPoint,
        out: outPoint,
        speed,
        gain: clamp(num(clip.gain, 1), 0, 4),
        fadeIn: Math.max(0, num(clip.fadeIn, 0)),
        fadeOut: Math.max(0, num(clip.fadeOut, 0)),
        ...(clip.path !== undefined ? { path: clip.path } : {}),
        ...(clip.kind !== undefined ? { kind: clip.kind } : {}),
        ...(clip.shot !== undefined ? { shot: clip.shot } : {}),
        ...(clip.params !== undefined ? { params: clip.params } : {}),
        keyframes: clip.keyframes ?? [],
        ...(clip.transitionIn !== undefined ? { transitionIn: clip.transitionIn } : {}),
        style: clip.style ?? {},
      })
    }
  }
  return merged
}

/** 写入一条覆盖（浅合并字段）。 */
export const upsertClip = (doc: EditDoc, id: string, patch: Partial<EditClip> & { track: VideoTrack; source: "timeline" | "asset" | "shot" }): EditDoc => {
  const current = doc.clips[id]
  const next: EditClip = { ...current, ...patch, id }
  if (current === undefined && next.start === undefined) {
    // 首次覆盖沿用基座起点由调用方负责；这里只保证对象合法。
  }
  return { ...doc, clips: { ...doc.clips, [id]: next } }
}

/** 删除一条覆盖；基座片段的默认片段同时加入 removed。 */
export const removeClip = (doc: EditDoc, clip: MergedClip): EditDoc => {
  const clips = { ...doc.clips }
  delete clips[clip.id]
  const removed =
    clip.source === "timeline" && clip.id === clip.baseID && !doc.removed.includes(clip.baseID)
      ? [...doc.removed, clip.baseID]
      : doc.removed
  return { ...doc, clips, removed }
}

/** 清掉一个基座的所有覆盖与隐藏标记（恢复原样）。 */
export const resetBaseClip = (doc: EditDoc, baseID: string): EditDoc => {
  const clips = { ...doc.clips }
  for (const [id, clip] of Object.entries(clips)) {
    if (id === baseID || clip.base === baseID) delete clips[id]
  }
  return { ...doc, clips, removed: doc.removed.filter((id) => id !== baseID) }
}

let splitSequence = 0
/**
 * 在播放头处拆分：前半沿用原 id，后半新建 `<base>~<n>`，两段都可独立编辑。
 * 返回新文档与后半段 id；播放头不在片段内时返回 null。
 */
export const splitClip = (doc: EditDoc, clip: MergedClip, at: number): { doc: EditDoc; nextID: string } | null => {
  const end = clip.start + clip.duration
  if (at <= clip.start + MIN_DURATION || at >= end - MIN_DURATION) return null
  const sourceOffset = clip.in + (at - clip.start) * clip.speed
  const nextID = `${clip.baseID}~${++splitSequence}`
  const clips = { ...doc.clips }
  clips[clip.id] = {
    ...(clips[clip.id] ?? {}),
    id: clip.id,
    base: clip.baseID,
    source: clip.source,
    track: clip.track,
    start: clip.start,
    in: clip.in,
    out: round(sourceOffset),
    speed: clip.speed,
  }
  clips[nextID] = {
    id: nextID,
    base: clip.baseID,
    source: clip.source,
    track: clip.track,
    start: round(at),
    in: round(sourceOffset),
    out: clip.out,
    speed: clip.speed,
    ...(clip.text !== undefined ? { text: clip.text } : {}),
    gain: clip.gain,
    fadeIn: clip.fadeIn,
    fadeOut: clip.fadeOut,
    ...(clip.path !== undefined ? { path: clip.path } : {}),
    ...(clip.kind !== undefined ? { kind: clip.kind } : {}),
  }
  return { doc: { ...doc, clips }, nextID }
}

/** 一行的可读摘要，用于操作日志。 */
export const describeClip = (clip: MergedClip): string =>
  `${clip.track}·${clip.name} ${round(clip.start)}–${round(clip.start + clip.duration)}s`
