#!/bin/zsh
# Re-shoot every mockup screen into ../shots: 390x844 pt per screen at 2x pixels. Needs Google Chrome.
# 重新截取全部界面稿到 ../shots：每屏 390x844pt，2 倍像素。需要 Google Chrome。
cd "$(dirname "$0")"
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
shot() { "$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=$3 --virtual-time-budget=1500 --screenshot="../shots/$1.png" "file://$PWD/$2" >/dev/null 2>&1; }
for s in today today-emp quick record earnings closing insights; do shot $s $s.html 390,844; done
shot today-end "today.html?scroll=end" 390,844
shot board board.html 1400,${1:-1500}
