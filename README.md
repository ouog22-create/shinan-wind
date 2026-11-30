# 신안어의 해상풍력발전사업

사이트: https://ouog22-create.github.io/shinan-wind/

정적 HTML·CSS·JavaScript(GitHub Pages, main 브랜치 루트) + Firebase Authentication / Firestore / Storage.
공개 페이지는 웹디자인 시안에서 빌드하며, 관리 대상은 주민상생 뉴스, 인증서, 사업 추진 현황입니다.

Firebase 설정과 관리자 UID는 공개 식별자이며, 실제 권한은 보안 규칙(firestore.rules, storage.rules)에서 판단합니다.

## 로컬 확인

`python3 -m http.server 8096` 후 http://localhost:8096/

## 에셋 구조

| 경로 | 용도 |
|---|---|
| `assets/css/site.css` | 공개 사이트(`tools/build_site.py`가 생성) |
| `assets/css/admin.css` | 관리자 |
| `assets/js/ui.js` | 공통 DOM 헬퍼·아이콘(Lucide) |
| `assets/js/firebase.js` | Firestore Lite(공개·관리자 공용) |
| `assets/js/firebase-admin.js` | Auth·Storage(관리자 전용) |
| `assets/js/fb-*.js` | SDK 공유 청크(파일명 해시) |

## 빌드

- SDK: `npm install` 후 `npm run build:sdk`
- 공통 UI·에셋 버전(`?v=`): `python3 ../tools/site_components.py` (HTML·JS import 모두 갱신)

## 작성 규칙

- 주석은 짧게(한 줄)
- 공통 요소는 `ui.js`·`site_components.py`에 두고 재사용
- 안 쓰는 파일·CSS는 바로 삭제
