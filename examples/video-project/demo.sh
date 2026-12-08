#!/bin/bash
# 复核用：在临时目录演示工单机制全流程，不碰真实项目。
set -e
K="$(cd "$(dirname "$0")/../.." && pwd)/config/skills/video-production/scripts/kit"
T=$(mktemp -d)/.video
mkdir -p "$T"

echo "== 建档 =="
python3 "$K/workorder.py" init --project "$T"

echo "== 派工（选题策划）=="
python3 "$K/workorder.py" create --project "$T" --stage 选题策划 --task "拆客户版不变量" --deliverable brief.md --baseline "client=62s/31行"

echo "== 子专家提交 =="
python3 "$K/workorder.py" submit --project "$T" --stage 选题策划 --agent 选题策划 --note "已拆 9 个卖点"

echo "== 总制片复核通过 =="
python3 "$K/workorder.py" review --project "$T" --stage 选题策划 --result pass --note "不变量清晰"

echo "== 退回重开新轮次（编剧）=="
python3 "$K/workorder.py" create --project "$T" --stage 编剧 --task "写 31 行" --deliverable script.json
python3 "$K/workorder.py" submit --project "$T" --stage 编剧 --agent 编剧 --note "初版 10 行"
python3 "$K/workorder.py" review --project "$T" --stage 编剧 --result fail --note "行数不足"
python3 "$K/workorder.py" create --project "$T" --stage 编剧 --task "重写 31 行" --deliverable script.json

echo "== 台账 =="
python3 "$K/workorder.py" list --project "$T"
