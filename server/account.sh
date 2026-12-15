#!/usr/bin/env bash
# 적산 전용 계정 관리
#   bash server/account.sh list
#   bash server/account.sh add <아이디>        (비밀번호는 물어봄)
#   bash server/account.sh password <아이디>   비밀번호 바꾸기
#   bash server/account.sh block <아이디>      막기      unblock <아이디>  풀기
set -euo pipefail
DIR="${LOGIN_DIR:-$(cd "$(dirname "$0")/../.." && pwd)/naeyuk-login}"
val() { grep -E "^$1=" "$DIR/.env" | cut -d= -f2-; }
DB="$(val STACK_NAME)-db"; API="http://127.0.0.1:$(val AUTH_PORT)"
die() { echo "✗ $*" >&2; exit 1; }
sql() { docker exec -i "$DB" psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -At -F '  ' "$@"; }
CMD="${1:-list}"; ID=$(printf %s "${2:-}" | tr A-Z a-z)
if [ "$CMD" = list ]; then
  sql -c "select split_part(email,'@',1), case when banned_until > now() then '막힘' else '사용' end, '마지막 로그인 ' || coalesce((last_sign_in_at at time zone 'Asia/Seoul')::date::text, '없음') from auth.users order by 1" </dev/null; exit; fi
[[ "$ID" =~ ^[a-z0-9._-]{2,40}$ ]] || die "아이디는 영문 · 숫자 · . _ - 로 2~40자"
b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
H=$(printf '{"alg":"HS256","typ":"JWT"}' | b64); P=$(printf '{"role":"service_role","aud":"authenticated","exp":%s}' $(($(date +%s) + 60)) | b64)
TOKEN="$H.$P.$(printf %s "$H.$P" | openssl dgst -sha256 -hmac "$(val JWT_SECRET)" -binary | b64)"
call() { # 방법 주소 (본문은 표준입력)
  local out; out=$(curl -sS -w '\n%{http_code}' -X "$1" -H @<(echo "Authorization: Bearer $TOKEN") -H 'Content-Type: application/json' --data-binary @- "$API$2")
  [[ "${out##*$'\n'}" = 2* ]] || die "실패: $out"; }
askpw() { if [ -t 0 ]; then read -rsp "새 비밀번호 (8자 이상): " PW; echo; read -rsp "한 번 더: " P2; echo; [ "$PW" = "$P2" ] || die "두 번 넣은 비밀번호가 달라요"; else read -r PW; fi; [ ${#PW} -ge 8 ] || die "비밀번호는 8자 이상"; export PW; }
uid() { local u; u=$(sql -c "select id from auth.users where email = '$ID@naeyuk.local'" </dev/null); [ -n "$u" ] || die "없는 아이디: $ID"; echo "$u"; }
case "$CMD" in
  add) askpw; ID="$ID" python3 -c 'import json,os;print(json.dumps({"email":os.environ["ID"]+"@naeyuk.local","password":os.environ["PW"],"email_confirm":True}))' | call POST /admin/users; echo "✓ $ID 추가" ;;
  password) U=$(uid); askpw; python3 -c 'import json,os;print(json.dumps({"password":os.environ["PW"]}))' | call PUT "/admin/users/$U"; sql -qc "delete from auth.sessions where user_id='$U'" </dev/null; echo "✓ $ID 비밀번호 바꿈 (다른 기기는 다시 로그인)" ;;
  block) U=$(uid); echo '{"ban_duration":"876000h"}' | call PUT "/admin/users/$U"; sql -qc "delete from auth.sessions where user_id='$U'" </dev/null; echo "✓ $ID 막음" ;;
  unblock) U=$(uid); echo '{"ban_duration":"none"}' | call PUT "/admin/users/$U"; echo "✓ $ID 풀림" ;;
  *) die "list · add · password · block · unblock 중 하나" ;;
esac
