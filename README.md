# loa-schedule-server

로아 일정 서버 (Express 5 + TypeScript, `tsx`로 실행).

## 실행

```sh
npm install
# .env 에 SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY(또는 SUPABASE_ANON_KEY), JWT_SECRET, PORT(선택, 기본 3000)를 설정
npm run dev     # 개발 (파일 변경 시 자동 재시작)
npm start       # watch 없이 실행
```

## API 문서

- 문서: <http://localhost:3000/docs> (Scalar)
- 스펙 원본: [`openapi.yaml`](./openapi.yaml) (서버에서는 `/docs/openapi.yaml`)
- `/docs`는 **`NODE_ENV`가 `production`이 아닐 때만** 켜지며, 로그인 없이 열립니다.
  `NODE_ENV=production`으로 실행하면 라우트가 등록되지 않습니다.
- 문서 화면은 Scalar 스크립트를 CDN(jsdelivr)에서 불러오므로 인터넷 연결이 필요합니다.

> **규칙: API(경로, 요청, 응답, 오류)를 바꾸면 `openapi.yaml`도 같은 PR에서 함께 고칠 것.**
