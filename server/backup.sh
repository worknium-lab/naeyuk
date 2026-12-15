#!/usr/bin/env bash
# 적산 전용 계정 백업 → <로그인 서버 폴더>/backups (최근 14개). 공사 자료는 서버에 없어 백업 대상이 아님
#   복원: 빈 로그인 서버에서  docker exec -i naeyuk-login-db pg_restore -U supabase_admin -d postgres --data-only --disable-triggers < 파일
set -euo pipefail; umask 077
DIR="${LOGIN_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/naeyuk-login}"
OUT="$DIR/backups"; mkdir -p "$OUT"; F="$OUT/$(TZ=Asia/Seoul date +%Y%m%d-%H%M).dump"
docker exec "$(grep ^STACK_NAME= "$DIR/.env" | cut -d= -f2-)-db" pg_dump -U supabase_admin -d postgres --data-only -t auth.users -t auth.identities -Fc </dev/null > "$F.tmp"; mv "$F.tmp" "$F"
ls "$OUT"/*.dump | sort | head -n -14 | xargs -r rm -f
echo "$(date '+%F %T') 백업 완료: $F"
