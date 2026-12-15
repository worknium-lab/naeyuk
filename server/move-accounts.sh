#!/usr/bin/env bash
# 공용 수파베이스의 적산 계정(@naeyuk.local)을 전용 로그인 서버로 복사 (비밀번호 그대로, 원본은 읽기만 함)
#   bash server/move-accounts.sh [전용 로그인 서버 폴더]
set -euo pipefail
DIR="${1:-$(cd "$(dirname "$0")/../.." && pwd)/naeyuk-login}"
FROM="${FROM_DB:-supabase-db}"; TO="$(grep ^STACK_NAME= "$DIR/.env" | cut -d= -f2-)-db"
src() { docker exec -i "$FROM" psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -qAt "$@"; }
dst() { docker exec -i "$TO" psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -qAt "$@"; }
[ "$(dst -c 'select count(*) from auth.users' </dev/null)" = 0 ] || { echo "✗ $TO 에 이미 계정이 있어 멈춥니다" >&2; exit 1; }
umask 077; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
W="select id from auth.users where email like '%@naeyuk.local'"
cols() { src -c "select string_agg(quote_ident(column_name), ',' order by ordinal_position) from information_schema.columns where table_schema='auth' and table_name='$1' and is_generated='NEVER'" </dev/null; }
UC=$(cols users); IC=$(cols identities)
src -c "copy (select $UC from auth.users where id in ($W)) to stdout" </dev/null > "$T/u"
src -c "copy (select $IC from auth.identities where user_id in ($W)) to stdout" </dev/null > "$T/i"
{ echo "begin; copy auth.users ($UC) from stdin;"; cat "$T/u"; echo '\.'; echo "copy auth.identities ($IC) from stdin;"; cat "$T/i"; echo '\.'; echo 'commit;'; } | dst
Q="set timezone='UTC'; select md5(u::text) from auth.users u where email like '%@naeyuk.local' union all select md5(i::text) from auth.identities i where user_id in ($W) order by 1"
[ "$(src -c "$Q" </dev/null)" = "$(dst -c "$Q" </dev/null)" ] || { echo "✗ 원본과 다릅니다" >&2; exit 1; }
echo "✓ 계정 $(dst -c 'select count(*) from auth.users' </dev/null)개 복사 · 원본과 같음"
