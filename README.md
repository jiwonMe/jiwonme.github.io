# jiwonme.github.io

개인 GitHub Pages 웹사이트 및 블로그입니다. Notion에서 작성한 콘텐츠가 자동으로 발행됩니다.

## 프로젝트 정보

이 저장소는 다음 기술을 사용합니다:
- GitHub Pages - 정적 웹사이트 호스팅
- Jekyll - 정적 사이트 생성기
- Vercel - 서버리스 함수 호스팅 및 CI/CD
- Notion API - 콘텐츠 소스

사이트는 https://jiwonme.github.io 에서 접근할 수 있습니다.

## 주요 기능

- Notion 페이지를 Jekyll 블로그 포스트로 자동 변환
- Notion Webhook을 통한 실시간 콘텐츠 동기화
- 반응형 디자인
- 카테고리 및 태그 지원

## 로컬에서 실행하기

### 정적 웹사이트 실행

```bash
# 저장소 클론
git clone https://github.com/jiwonme/jiwonme.github.io.git
cd jiwonme.github.io

# Jekyll 로컬 서버 실행 (Jekyll이 설치되어 있어야 함)
bundle install
bundle exec jekyll serve
```

### Vercel 개발 서버 실행

```bash
# 의존성 설치
npm install

# 개발 서버 실행
npm run dev
```

## 설정 방법

### 1. Notion API 설정
- Notion 개발자 페이지에서 새 통합 생성
- 필요한 권한 설정 (페이지 콘텐츠 읽기)
- 통합할 데이터베이스에 통합 추가

### 2. Vercel 설정
- Vercel에 이 저장소 연결
- 환경 변수 설정:
  - `NOTION_API_KEY`: Notion API 키
  - `NOTION_DATABASE_ID`: Notion 데이터베이스 ID
  - `GITHUB_TOKEN`: GitHub 개인 액세스 토큰
  - `WEBHOOK_SECRET`: Webhook 검증용 비밀 키

### 3. Notion Webhook 설정
- Notion 통합 설정에서 Webhook 탭으로 이동
- Webhook URL 추가: `https://your-vercel-app.vercel.app/api/notion-webhook`
- 구독할 이벤트 선택 (예: page.created, page.updated)
- Webhook 확인 과정 완료 