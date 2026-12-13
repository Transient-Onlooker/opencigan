# OpenCigan Cloudflare 비공개 API 게이트웨이

> **현재 역할:** Cloudflare Pages의 `/api/v1/*` 요청을 Raspberry Pi Python API로 전달하는 **비공개 Worker** 소스입니다. 2026-11-18~19에 Worker/Pi 운영 배포가 기록돼 있으므로 이 디렉터리를 '아직 운영 전인 스테이징만의 스캐폴드'로 해석하지 마세요. 실제 실행 버전·남은 운영 QA는 [배포 기록](../docs/operations/cloudflare-tunnel-rollout.md)을 확인하세요.

## 요청 흐름

```mermaid
flowchart LR
    Browser["Cloudflare Pages<br/>공식·보조 호스트"]
    Function["Pages Functions<br/>/api/*"]
    Worker["opensigan-private-api<br/>Service Binding only"]
    VPC["Workers VPC Service<br/>PRIVATE_API"]
    Tunnel["cloudflared<br/>비공개 Tunnel"]
    Pi["Pi Python API<br/>127.0.0.1:8000"]

    Browser --> Function
    Function -->|"OPENCIGAN_GATEWAY"| Worker
    Worker --> VPC --> Tunnel --> Pi
```

- 공식 주소: [`opencigan.mcv.kr`](https://opencigan.mcv.kr/) · 보조 주소: [`opencigan.pages.dev`](https://opencigan.pages.dev/). 두 주소는 **동일 API 구성**을 사용합니다.
- Worker의 공개 `workers.dev` 엔드포인트는 비활성화합니다(`workers_dev: false`). Worker는 Pages Service Binding을 통해서만 호출합니다.
- 백엔드의 데이터 제공처 연결 설정은 운영자 내부 구성으로 관리합니다.

## Worker 동작과 보안 경계

| 항목 | 적용 방식 |
| --- | --- |
| 라우팅 | `cloudflare-gateway/src/index.mjs`의 허용된 API 경로와 메서드만 전달 |
| 원본 IP | Cloudflare 제공 IP를 검증해 HMAC 서명 후 Pi에 전달. 사용자가 전송한 `X-Forwarded-For` 등은 신뢰하지 않음 |
| 요청 제한 | 일반·검색·시간표·ICS·급식·관리자·Webhook·기능 제안의 **8개 Rate Limit binding**. `OPTIONS`는 별도 처리 |
| 오류 응답 | Worker 연결/설정·429 등은 JSON 오류와 허용 출처 CORS 계약을 따름 |
| 관리자·Webhook | 관리자 인증은 보존; **Webhook 백엔드는 운영 기본 비활성** |

Rate Limit binding은 PoP별로 제한을 근사하므로 전 세계 단일 IP에 대한 엄밀한 전역 쿼터가 아닙니다. 설정 코드/격리 테스트 통과가 실운영 429·`Retry-After`·공유 IP의 제한 분리 검증까지 뜻하지는 않습니다.

## 배포 설정과 확인

### GitHub Actions 자동 배포

`Check` 워크플로는 main의 동일 커밋 검사 성공 후 게이트웨이 배포를 직렬로 실행할 수 있습니다. 운영 활성화 전에는 저장소 변수 `OPENCIGAN_WORKER_AUTO_DEPLOY`를 설정하지 않아 배포 작업이 실행되지 않습니다. 활성화하려면 운영 계정 ID를 저장소 변수 `CLOUDFLARE_ACCOUNT_ID`에, 해당 계정의 Worker 배포와 버전 조회에 필요한 제한된 Cloudflare API 토큰을 Actions secret `OPENCIGAN_WORKER_DEPLOY_TOKEN`에 등록하고, 별도 승인 후 `OPENCIGAN_WORKER_AUTO_DEPLOY=1`을 설정합니다. 최초 실행은 main의 `Check` 워크플로를 수동 실행하면 검사 통과 후 진행됩니다. 토큰 값은 문서나 로그에 남기지 않습니다.

배포는 현재 단일 활성 버전의 VPC와 Rate Limit 설정을 읽어 후보 버전을 만들고 비밀 이름, 변수 값, 바인딩과 런타임을 대조합니다. 지원하지 않는 바인딩이나 변경된 설정이 있으면 전환하지 않습니다. 게이트웨이 소스가 마지막 배포와 같으면 건너뜁니다. 배포 중에는 이전 실행을 취소하지 않으며, 소스 트리와 Git SHA를 Cloudflare 버전 메타데이터 및 Actions 로그에서 확인할 수 있습니다. 전환 후 공개 상태와 관리자 경로의 인증 요구를 확인하고 실패하면 직전 버전으로 복구합니다. 인증된 관리자 조회와 실제 배포·복구는 운영 검증이 별도로 필요합니다.

Actions 로그의 `representative_probe`는 선택적 대표 조회의 실행 결과를 구분합니다. `baseline=passed`는 전환 전 조회 성공, `not_configured`는 표본 미설정, `failed`는 기존 경로 조회 실패입니다. `candidate=passed` 또는 `failed`는 전환 후 검증 결과이며, `skipped_not_configured`·`skipped_failed`는 전환 전 검증이 없거나 실패해 후보 조회를 생략했음을 뜻합니다. 전환 또는 기본 상태 확인이 실패해 대표 조회까지 도달하지 못하면 `skipped_precheck_failed`를 기록합니다. 소스가 같아 전환 자체를 생략하면 양쪽에 `skipped_source_unchanged`를 기록합니다. 기존 경로 실패만으로 후보를 롤백하지 않으며, 기존 경로가 정상이고 후보 조회가 실패하면 기존 복구 절차를 따릅니다. 학교 식별자와 요청 주소는 상태에 포함하지 않습니다.

`wrangler versions list --name opensigan-private-api`와 `wrangler deployments list --name opensigan-private-api`에서 버전과 배포 이력을 확인할 수 있습니다. 복구가 자동으로 완료되지 않은 경우, 활성 배포와 설정을 확인한 뒤 직전 버전을 `wrangler versions deploy <version-id>@100 --name opensigan-private-api --yes`로 복구합니다. 동시에 별도 수동 배포를 실행하지 않습니다.

1. Cloudflare Pages 프로젝트의 루트는 `frontend`이며 빌드 명령은 `npm ci && npm run build`, 결과는 `dist`입니다. 같은 출처의 Pages Functions를 사용하도록 `VITE_API_BASE_URL`을 비웁니다.
2. Pages의 Service Binding `OPENCIGAN_GATEWAY`는 Worker `opensigan-private-api`를 가리킵니다. Worker의 VPC binding `PRIVATE_API`는 Pi의 `127.0.0.1:8000`으로 향하는 private service를 참조합니다.
3. `wrangler.example.jsonc`는 **예시**입니다. 실제 `wrangler.jsonc`와 비밀값은 저장소에 올리지 않습니다. 운영 설정을 예시값으로 덮어쓰지 않고, 일곱 binding·VPC·허용 Origin·서명 키를 확인합니다.
4. 서명 IP는 Worker secret `PROXY_IP_SIGNING_KEY`와 Pi 환경의 `OPENCIGAN_PROXY_IP_SIGNING_KEY`가 일치해야 합니다. 실비밀값·전체 토큰·사용자 IP를 로그/PR에 남기지 않습니다.
5. 실행 전 로컬/격리 환경에서 연결 장애, API/ICS GET·HEAD·OPTIONS, ETag/304, 인증, 제한/`Retry-After`, 스푸핑, 변경된 기능을 검증합니다. 운영 환경의 의도적 요청 폭주나 실제 롤백은 별도 승인·절차를 따릅니다.

```bash
# 저장소 루트
node --test cloudflare-gateway/test/*.test.mjs

# frontend 디렉터리
npm test
```

**기존 사용자 경로 보존:** 공식 사이트 전환 기록이 있으므로 예전 문서의 'GitHub Pages + Funnel이 현재 프로덕션'이라는 설명은 적용되지 않습니다. GitHub Pages는 별도 배포, Funnel 공개 노출은 중지된 상태이며 Pi의 Tailscale 사설 연결은 유지합니다.

[운영 절차](../docs/operations/operations.md) · [IP 서명 계약](../docs/operations/proxy-client-ip.md) · [P0 검증 게이트](../docs/roadmap/core-quality.md) · [Cloudflare Workers VPC](https://developers.cloudflare.com/workers-vpc/)
