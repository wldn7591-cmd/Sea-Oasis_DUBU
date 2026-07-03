#!/bin/bash
# SeaOasis 실행기 — 더블클릭하면 로컬 서버를 켜고 브라우저로 엽니다.
cd "$(dirname "$0")"

PORT=8000
# 8000 포트가 사용 중이면 비어있는 포트를 찾습니다.
while lsof -ti tcp:$PORT >/dev/null 2>&1; do
  PORT=$((PORT+1))
done

echo "🌊 SeaOasis 실행 중 → http://localhost:$PORT"
echo "   (이 창을 닫으면 서버가 종료됩니다)"

# 1초 뒤 브라우저 열기
( sleep 1; open "http://localhost:$PORT" ) &

python3 -m http.server "$PORT"
