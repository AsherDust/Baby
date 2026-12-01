#!/bin/sh
# 用 macOS 自带的 JavaScriptCore 跑逻辑测试，不需要安装 Node。
cd "$(dirname "$0")/.." || exit 1
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
[ -x "$JSC" ] || { echo "找不到 JavaScriptCore：$JSC（只能在 macOS 上跑）"; exit 1; }
# 每一组都跑完再说结果：前一组没通过，后面的照样跑，一次看全
status=0
"$JSC" tests/unit.test.js || status=1
# 再按伦敦时区跑一遍：那里有夏令时，一天会是 23 或 25 小时（中国没有，只在本机时区跑测不到）
echo "伦敦时区（有夏令时）："
TZ=Europe/London "$JSC" tests/unit.test.js || status=1
"$JSC" tests/sw.test.js || status=1
# 生成数据的两个脚本里不联网的那部分（python3 也是 macOS 自带的）；-B 不在 scripts/ 里留缓存
python3 -B tests/scripts_test.py || status=1
exit $status
