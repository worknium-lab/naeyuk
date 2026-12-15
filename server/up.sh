#!/usr/bin/env bash
# 적산 전용 로그인 서버 만들기 · 띄우기 (여러 번 실행해도 계정과 비밀값은 그대로)
#   bash server/up.sh [폴더]     기본: 이 저장소 옆의 naeyuk-login
set -euo pipefail
cd "$(dirname "$0")"
DIR="${1:-$(cd ../.. && pwd)/naeyuk-login}"
mkdir -p "$DIR/db" "$DIR/volumes/db/data"; chmod 700 "$DIR"
cp docker-compose.yml "$DIR/"; cp db/*.sql "$DIR/db/"
if [ ! -f "$DIR/.env" ]; then
  (umask 077; cat > "$DIR/.env" <<ENV
# 적산 전용 로그인 서버 비밀값 (자동 생성 · 저장소에 올리지 말 것)
STACK_NAME=${STACK_NAME:-naeyuk-login}
AUTH_PORT=${AUTH_PORT:-8102}
SITE_URL=https://www.worknium.co.kr/estimation
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
ENV
  ); echo "비밀값 생성: $DIR/.env"
fi
cd "$DIR"; env -i HOME="$HOME" PATH="$PATH" docker compose up -d --wait --wait-timeout 180
echo "로그인 서버 실행 중: $DIR"
