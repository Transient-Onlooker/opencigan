# 내부 시간표 API

별도 프로세스가 `127.0.0.1:8001`에서 수신한다. 외부 공개 서비스나 Cloudflare 경로에 연결하지 않는다. 기존 공개 API와 캐시·셔터·요청 처리 스레드를 공유하지 않는다. Pi에서 내부 서비스 `Nice=0`, 공개 서비스 `Nice=5`를 적용하고 루프백 수신, 무인증 401, 인증 후 실조회 및 정식 도메인 내부 경로 404를 확인했다.

`GET /internal/v1/timetable?school=<학교 ID>&week=<월요일 YYYY-MM-DD>`는 요청마다 컴시간을 실조회한다. `Authorization: Bearer <토큰>`이 필요하며 서버 환경 변수 `OPENCIGAN_INTERNAL_TOKEN`이 비어 있으면 프로세스를 시작하지 않는다. 토큰은 서비스 계정만 읽을 수 있는 환경 파일에 둔다. 응답은 `Cache-Control: no-store`이며 기존 시간표의 `schoolId`, `weekStart`, `records`, `sourceUpdatedAt`, `fetchedAt`, `stale` 구조를 따른다. 각 수업에는 기존 필드와 함께 `originalSubject`, `originalTeacher`가 포함된다. 제공되지 않은 원본 값은 `null`이며 임의로 만들어내지 않는다.

인증 실패는 401, 잘못된 입력은 400, 상류 조회 실패는 503이다. 200의 빈 `records`는 빈 결과이며 503과 구분한다. 이 구분은 상류 라이브러리가 오류를 발생시키거나 잘못된 구조를 반환하는 경우에 한한다. 원본이 불완전한 빈 데이터를 정상 응답으로 보내면 별도로 판별할 수 없다.

공개 시간표·학교 검색의 브라우저 제한은 45초, 게이트웨이의 Pi 연결 제한은 40초다. Pi에서 컴시간 프록시를 사용할 때 학교 검색 또는 시간표 조회마다 35초 예산을 잡고 각 상류 연결에 남은 시간과 기존 30초 중 짧은 값을 적용한다. 이 예산은 요청 시작과 소켓의 무응답 시간을 제한한다. 응답 본문이 조금씩 계속 도착하면 Python의 소켓 제한은 전체 벽시계 시간을 엄격히 보장하지 않는다. 게이트웨이 취소도 이미 시작한 Pi 작업의 종료를 보장하지 않는다. 다른 API와 개인 알리미는 기존 계약을 유지하며 내부 API는 stale을 반환하지 않는다.

공개 시간표 캐시가 만료된 뒤 갱신이 진행 중이면 같은 학교·주차의 후속 요청은 저장된 값을 `stale`로 즉시 받는다. 첫 갱신 요청은 실제 조회를 기다리고, 동일 키의 추가 원본 요청은 만들지 않는다. 갱신 실패 후 기존 60초 대기와 stale 대체를 유지한다. 운영 로그 `failure_kind`는 `timeout`, `network`, `http`, `provider_response`, `other`로 원인을 구분하며 `provider_response`는 파싱을 포함한 비네트워크 제공자 응답 오류 범주다.

`deploy/opencigan-internal.service`는 사용자 서비스 템플릿이다. `current` 릴리스와 `~/.config/opencigan/internal.env`가 필요하며, 기존 WARP 브리지 설정을 사용한다. 내부 API의 루프백 수신 포트와 컴시간 상류로 나가는 프록시 포트는 역할이 서로 다르다. Pi의 환경 파일은 0600으로 설정되어 있다.

## 컴포넌트 검증과 배포

실제 포크 Release의 `deploy-manifest.json`은 버전에 따라 `repo`·`tag`·파일명 또는 `name`·`version`·`pycomcigan/` 접두 경로를 사용한다. 두 형식 모두 `git_sha`, `origin`, `files`를 포함한다. `deploy.fork_manifest`는 고정된 포크 저장소에서 Release와 태그를 직접 확인하고 요청 SHA·자산 SHA-256 및 각 Python 파일의 SHA-256을 대조한다. `python -m deploy.prepare_component --tag <태그> --sha <40자리 SHA> --components <후보 디렉터리> --release <현재 릴리스> --school <학교 ID> --week <월요일>`은 검증된 후보를 별도 경로에 설치하고 회귀 테스트와 실조회를 수행한다. 이 단계는 실행 중인 서비스를 전환하지 않는다.

컴시간에서 이번 주 시간표를 제공하지 않으면 후보 파서로 다음 주를 한 번 실조회한다. 성공한 주차(`verifiedWeek`)를 활성화 후 내부·공개 API 검증에도 사용한다. 두 주 모두 미제공이거나 네트워크·파싱 오류가 발생하면 배포하지 않는다.

2026-11-24 확인한 포크 `1.4.6+autofix.1` 태그와 매니페스트 SHA는 `106a6b14f265257514d62eb8babb0c460c9c4792`이다. 이전 `1.4.6` 태그의 SHA는 `9a21fffde4a9afd398ce0ce24a64bbd28e8dc987`이며, 상류 동등 SHA `8b2b4644ceec8a37bf01a0ebbc544743410ae1cf`와 서로 다르므로 태그 검증 시 대체하지 않는다.

이전 `deploy.verify_component`는 별도의 wheel 매니페스트 실험 형식을 검증한다. 현재 포크 Release 형식과 호환되지 않으며 자동 배포에 사용하지 않는다.

후보 준비는 Release 태그의 커밋을 체크아웃하고 매니페스트 파일 해시를 복사 전후 대조한다. 임의 빌드 스크립트를 실행하지 않고 검증된 Python 파일만 복사하며, 현재 지원하지 않는 의존성은 거부한다. `deploy.release_deploy`는 후보 준비 후 내부 API, 공개 API 순으로 전환·실조회하고 전환 실패 시 이전 컴포넌트로 복구하도록 구현되어 있다. 2026-11-24 Pi에서 `1.4.6+autofix.1` 자동 전환과 양쪽 API 실조회에 성공했다. 실패 시 롤백은 회귀 테스트로 검증했으며 운영 환경에서 실패를 강제로 발생시키지는 않았다.

구현된 호출 형식은 다음과 같다. 실행 전 GitHub 호스트 키가 들어 있는 전용 `~/.ssh/opencigan-github-known-hosts`와 OpenCigan 저장소에 대한 전용 쓰기 키 `~/.ssh/opencigan-pin-sync`(각 0600)가 필요하다. Pi에 전용 키를 만들고 GitHub 인증을 확인했다. GitHub 배포 키의 쓰기 권한은 저장소 단위이며 특정 파일 한 줄로 제한되지 않는다. 자동화 코드가 수정 대상을 검증해 한 줄로 제한한다. `--sha`는 **포크 Release 태그와 매니페스트의 SHA**여야 하며 상류 동등 SHA로 대체하면 거부된다.

```sh
cd "$HOME/opensigan-releases/current"
.venv/bin/python -m deploy.release_deploy --tag '<포크 Release 태그>' \
  --sha '<해당 태그의 40자리 커밋 SHA>' \
  --root "$HOME/.local/share/opencigan/components/pycomcigan" \
  --release "$HOME/opensigan-releases/current" \
  --school '학교코드:학교명' --week YYYY-MM-DD
```

태그와 SHA는 실행 시점에 검증된 포크 Release를 확인해 입력한다. 이미 검증된 활성 SHA는 전환 없이 건너뛴다. 이전에 준비된 검증 컴포넌트로 되돌리려면 먼저 `systemctl --user stop opencigan-release-watch.timer`로 자동 감시를 중지한 뒤 해당 태그·SHA로 `python -m deploy.activate_component --tag <태그> --sha <SHA> --root <컴포넌트 루트> --school <학교 ID> --week <월요일>`을 실행한다. 이 명령도 양쪽 서비스를 순서대로 검증하고 핀을 동기화한다. 감시를 재개하면 검증된 활성 버전보다 높은 Release는 다시 자동 배포될 수 있다. 구버전과 동일 버전의 다른 SHA는 자동 채택하지 않는다.

2026-11-27 Pi `release-autoguard-a907ce3`에 자동 버전 역행 방지를 적용했다. 운영 컴포넌트 사본에서 1.4.9 → 1.4.8 차단과 회귀 테스트 24건을 확인하고, 전환 후 내부 API 실조회와 공개 API 조회 및 동일 SHA 감시 서비스의 정상 종료를 확인했다. 이전 릴리스 `release-resilience-4dc3304`는 복구용으로 보존한다.

결과는 컴포넌트 루트의 `deployment-status.json`에 `requestedSha`, `activeSha`, `success`, `verification`, `rollback`, `pinSync`, `phase`, `timestamp`로 기록된다. 성공 후 OpenCigan `backend/requirements.txt`의 포크 SHA 한 줄만 갱신하고 자동 커밋·푸시를 최대 세 번 시도한다. 핀 동기화만 실패했다면 `python -m deploy.release_deploy --root <컴포넌트 루트> --retry-pin`으로 재시도한다. 파일 상태에 `pinSync: failed`가 남으며 검증된 활성 컴포넌트는 유지한다. Pi의 첫 자동 전환에서는 핀이 이미 일치해 `pinSync: already_synced`로 기록됐으며 실제 핀 변경 커밋은 발생하지 않았다.

`opencigan-release-watch.timer`는 30분 간격으로 포크의 공개 정식 Release를 확인한다. 공식 신규 릴리스의 우선 채택은 기존대로 pycomcigan 에이전트가 포크 Release를 만드는 단계에서 담당한다. 감지 후에는 동일한 매니페스트·패키지 검증, 테스트, 실조회 및 배포 잠금을 거친다. 핀 동기화가 실패했더라도 새 Release 확인과 배포를 우선하며, 활성 SHA가 최신이면 핀 동기화만 재시도한다. 검증 학교는 Pi의 `~/.config/opencigan/release-watch.env`에 `OPENCIGAN_RELEASE_TEST_SCHOOL`로 지정한다. 서비스 전환에 실패한 SHA는 반복 재시작을 막기 위해 자동 재시도하지 않으며, 원인 확인 후 수동 배포하거나 새 Release를 기다린다. 확인 결과와 오류는 `journalctl --user -u opencigan-release-watch.service`에서 볼 수 있다.

감시기는 게시 순서나 `releases/latest` 대신 게시된 정식 Release 목록에서 PEP 440 버전이 가장 높은 후보를 선택한다. 예를 들어 `1.4.8+autofix.1` 다음에는 `1.4.9`를 채택하고, 같은 공식 버전의 `1.4.9+autofix.1`도 이후에 채택할 수 있다. 자동 전환 직전 배포 잠금 안에서 실제 활성 컴포넌트의 SHA·매니페스트와 내부·공개 검증 상태를 확인하고, 더 오래된 버전 또는 같은 버전의 다른 SHA는 건너뛴다. 같은 버전에 서로 다른 SHA가 게시됐거나 활성 상태를 검증할 수 없으면 자동 전환을 중단하고 로그에 오류를 남긴다. 이전에 검증된 배포 상태는 새 후보 준비 실패나 성공적인 롤백 후에도 보존한다. 수동으로 선택한 복구 명령에는 이 자동 버전 제한을 적용하지 않는다. 새 릴리스의 감시기에는 `backend/requirements.txt`의 `packaging` 의존성이 필요하다.

운영 감시는 인증된 `/api/v1/admin/analytics` 응답의 `refreshObservations`, `cacheStatuses`, `failureKinds`에서 각각 갱신 실패, stale 응답 및 상류 조회 오류를 확인한다. 이 집계는 요청이 관측된 범위만 나타내며 기존 로그 보존 정책을 따른다.
