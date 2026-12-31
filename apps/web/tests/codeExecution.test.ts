import { describe, expect, test } from "bun:test"
import { ansiToHtml, buildRunCommand, runnableLabel } from "../src/services/codeExecution.ts"

describe("code block execution", () => {
  test("maps runnable languages and hides non-executable blocks", () => {
    expect(runnableLabel("python")).toBe("python3")
    expect(runnableLabel("javascript")).toBe("node")
    expect(runnableLabel("typescript")).toBe("bun")
    expect(runnableLabel("bash")).toBe("bash")
    expect(runnableLabel("mermaid")).toBeUndefined()
    expect(runnableLabel("json")).toBeUndefined()
  })

  test("quotes source safely for the target interpreter", () => {
    expect(buildRunCommand("python", "print('hi')")).toBe("python3 -c 'print('\\''hi'\\'')'")
    expect(buildRunCommand("bash", "echo hi")).toBe("bash -c 'echo hi'")
    expect(buildRunCommand("node", "console.log(1)")).toBe("node -e 'console.log(1)'")
    expect(buildRunCommand("shell", "echo hi")).toBe("echo hi")
    expect(buildRunCommand("json", "{}")).toBeUndefined()
  })

  test("renders ANSI colors into safe terminal HTML", () => {
    expect(ansiToHtml("\u001b[32mok\u001b[0m plain")).toBe(
      '<span style="color:#116329">ok</span> plain',
    )
    expect(ansiToHtml("<script>\u001b[31mbad\u001b[0m")).toBe(
      '&lt;script&gt;<span style="color:#cf222e">bad</span>',
    )
    expect(ansiToHtml("\u001b[1;34m粗体\u001b[0m")).toContain("font-weight:700")
  })
})
