#!/bin/sh
# 用 macOS 自带的 JavaScriptCore 跑逻辑测试，不需要安装 Node。
cd "$(dirname "$0")/.." || exit 1
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
[ -x "$JSC" ] || { echo "找不到 JavaScriptCore：$JSC（只能在 macOS 上跑）"; exit 1; }
# 再按伦敦时区跑一遍：那里有夏令时，一天会是 23 或 25 小时（中国没有，只在本机时区跑测不到）
"$JSC" tests/unit.test.js && echo "伦敦时区（有夏令时）：" && TZ=Europe/London "$JSC" tests/unit.test.js && "$JSC" tests/sw.test.js
