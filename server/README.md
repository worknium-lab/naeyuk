# 적산 전용 로그인 서버

계정만 들어 있는 작은 서버입니다(DB + 로그인). 공사 자료는 쓰는 사람의 브라우저 · 휴대폰에 저장되고 서버에 오지 않습니다.

| 할 일 | 명령 (홈 서버 `~/naeyuk` 에서) |
|---|---|
| 만들기 · 다시 띄우기 | `bash server/up.sh` → `~/naeyuk-login`, 서버 안 8102 포트 |
| 계정 목록 | `bash server/account.sh list` |
| 계정 추가 · 비밀번호 바꾸기 | `bash server/account.sh add 아이디` · `password 아이디` |
| 계정 막기 · 풀기 | `bash server/account.sh block 아이디` · `unblock 아이디` |
| 백업 | `bash server/backup.sh` → `~/naeyuk-login/backups` |

밖에서는 `https://www.worknium.co.kr/estimation/auth/v1/(token|user)` 만 열립니다(그룹웨어 저장소 `deploy/homeserver/nginx.conf`).

## 공용 DB에서 옮기는 순서

1. `bash server/up.sh` → `bash server/move-accounts.sh` ("원본과 같음" 확인)
2. 그룹웨어 아이디로 쓰던 사람의 전용 아이디 만들기: `bash server/account.sh add 아이디`
3. 안드로이드 앱 새 버전: `./scripts/build-apk.sh`
4. 웹 빌드(`VITE_REQUIRE_LOGIN=1 npm run build`) → 그룹웨어 저장소 nginx.conf 반영 → `docker restart groupware-web`
5. 휴대폰은 새 앱을 **덮어서 설치**. 지웠다 설치하면 휴대폰에 저장된 공사가 사라짐 (먼저 공사 파일 .wnx 로 내보내기)
6. 모두 새 앱으로 바꾼 뒤 공용 DB의 `@naeyuk.local` 계정과 `groupware.estimation_access` 삭제

예전 앱(1.0.3 이하)은 6번 전까지는 공용 DB 계정으로 계속 로그인됩니다.
되돌리기: 4번 전의 웹 빌드와 nginx.conf 로 돌리고 `docker restart groupware-web`.
