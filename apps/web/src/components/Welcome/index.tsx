export interface WelcomeProps {
  readonly onPick: (prompt: string) => void
  readonly onOpenTasks: () => void
}

/**
 * 空会话时的欢迎位。原 `globals/conf` 下的欢迎页预设已移除，
 * 按用户要求不再展示任何欢迎内容，主区留白。
 */
export const Welcome = (_props: WelcomeProps) => null
