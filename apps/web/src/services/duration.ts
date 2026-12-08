/**
 * 把毫秒时长格式化成中文完整单位：x年x月x天x时x分x秒，缺失的单位省略。
 * 年按 365 天、月按 30 天近似；运行时长通常不到月/年，但保留以支持长会话。
 */
export const formatElapsedFull = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  if (totalSeconds === 0) return "0秒"

  const years = Math.floor(totalSeconds / (365 * 24 * 3600))
  let rest = totalSeconds - years * (365 * 24 * 3600)
  const months = Math.floor(rest / (30 * 24 * 3600))
  rest -= months * (30 * 24 * 3600)
  const days = Math.floor(rest / (24 * 3600))
  rest -= days * (24 * 3600)
  const hours = Math.floor(rest / 3600)
  rest -= hours * 3600
  const minutes = Math.floor(rest / 60)
  const seconds = rest - minutes * 60

  const parts: string[] = []
  if (years > 0) parts.push(`${years}年`)
  if (months > 0) parts.push(`${months}月`)
  if (days > 0) parts.push(`${days}天`)
  if (hours > 0) parts.push(`${hours}时`)
  if (minutes > 0) parts.push(`${minutes}分`)
  if (seconds > 0) parts.push(`${seconds}秒`)
  return parts.length > 0 ? parts.join("") : "0秒"
}
