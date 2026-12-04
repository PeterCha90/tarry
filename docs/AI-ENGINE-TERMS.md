# AI 엔진 이용약관 조사

> Tarry(유료 구독 앱)가 사용자 PC의 Claude Code, Codex를 원격으로 구동해도 되는지 조사한 결과. **법률 자문이 아니다.** 출시 전 각 회사에 서면 확인을 받는다.

| 항목 | 내용 |
|---|---|
| 조사일 | 2026-12-05 |
| 관련 문서 | [`PRD.md`](../PRD.md) 5.9절, 10.2절 |

---

## 1. 결론

| 엔진 | 사용자 본인 **구독 로그인** | 사용자 본인 **API 키** |
|---|---|---|
| Claude Code (Anthropic) | ⚠️ **불명확, 위험 높음.** 서면 승인 필요 | ✅ **허용** (조건부) |
| Codex (OpenAI) | ❌ **허용 안 됨.** 파트너 승인 필요 | ✅ **허용** (조건부) |
| Ollama | ✅ 로컬 오픈소스. 모델별 라이선스만 확인 | 해당 없음 |

**Tarry에 주는 의미**: 유료 앱이 사용자의 Claude Pro/Max, ChatGPT 구독을 원격으로 돌리는 구조는 지금 그대로는 출시할 수 없다. **API 키 방식은 두 회사 모두 허용**한다.

---

## 2. Anthropic (Claude Code)

### 원문 인용

출처: [Claude Code 법률 및 규정 준수](https://code.claude.com/docs/en/legal-and-compliance) (2026-12-05 원문 확인, 페이지에 수정일 표시 없음)

> "Unless we've mutually agreed otherwise, preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service and complying with the conditions below"

> "The Claude Code binary must not be modified." / "customers may not remove, disable, or restrict any authentication method built into it"

> "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf."

> "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow."

> "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code"

> "Anthropic reserves the right to take measures to enforce these restrictions and may do so without prior notice."

출처: [Claude Agent SDK 개요](https://code.claude.com/docs/en/agent-sdk/overview) (조사 에이전트 확인, 원문 재확인은 안 함)

> "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead."

### 해석

- **구독 로그인 (불명확)**: 사용자가 수정 안 된 Claude Code에 본인 구독으로 로그인하는 것 자체는 막지 않는다는 예외 조항이 있다. 하지만 "사용자를 대신해 구독 자격 증명으로 요청을 중계(route)하는 것"은 금지한다. Tarry가 폰에서 받은 요청을 사용자 PC의 구독 로그인된 Claude Code로 보내는 구조는 이 금지에 걸릴 수 있다. 2026년에 Anthropic은 실제로 서드파티 도구의 구독 사용을 막은 적이 있고, "사전 통지 없이" 제재할 수 있다고 명시한다.
- **Agent SDK + 구독 로그인은 명시적으로 금지**된다 (사전 승인 없이). 구독 모드를 쓰려면 SDK가 아니라 수정 안 된 `claude` CLI를 구동해야 하고, 그래도 위험은 남는다.
- **API 키 (허용)**: 상용 약관(Commercial Terms) 동의, 바이너리 수정 금지, 사용량 재판매 금지 조건을 지키면 된다. 앱 자체에 구독료를 받는 것은 AI 사용량을 파는 게 아니라 괜찮다고 본다.
- 2026년 변화 (2차 출처 포함): 1월 서드파티 클라이언트의 구독 OAuth 차단 시작, 2월 금지 문구 명시, 4월 OpenClaw 등 서드파티 도구 별도 과금 전환. 현재 페이지는 "수정 안 된 바이너리" 예외가 추가된 버전이다.
- 참고: Anthropic 자체 기능(Remote Control)이 폰에서 PC의 Claude Code를 쓰는 같은 일을 한다. 경쟁 요소다.

---

## 3. OpenAI (Codex)

### 원문 인용

출처: [Codex app-server 문서](https://learn.chatgpt.com/docs/app-server), "Auth endpoints" 절 (2026-12-05 원문 확인)

> "If you've built a local or open-source application using Codex app-server authentication, you can continue using it, though we recommend migrating to Sign in with ChatGPT so users have greater control over and visibility into their usage. App-server authentication has never been permitted for commercial or hosted services. We launched Sign in with ChatGPT to support these use cases, and we're excited to see what you build. Join our partner waitlist here."

출처: [Sign in with ChatGPT 쿡북](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt) (2026-12-05 원문 확인)

> "At launch, ChatGPT plan usage is available to open-source projects, personal projects that run locally, and selected private apps."

> "If you're building a paid or remotely hosted app, join the waitlist to request access before offering it to users."

출처: [Codex 인증 문서](https://learn.chatgpt.com/docs/auth) (2026-12-05 원문 확인)

> "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs. Don't expose Codex execution in untrusted or public environments."

> "API keys are still the recommended default for automation."

출처: [OpenAI Services Agreement](https://openai.com/policies/services-agreement/) (2026-01-01 시행, 조사 에이전트 확인)

> §3.3(g) "buy, sell, or transfer API keys from, to, or with a third party" / §3.1 "Customer may not resell or lease access to its Account or any End User Account."

### 해석

- **구독 로그인 (허용 안 됨)**: Tarry는 유료이고 Supabase 중계를 쓰므로 "paid or remotely hosted app"에 해당한다. ChatGPT 구독 사용은 **Sign in with ChatGPT 파트너 승인**을 받아야 한다 ([신청 양식](https://openai.com/form/sign-in-with-chatgpt-interest/)). 문서가 app-server만 명시하지만, `codex exec`로 감싸는 것도 실질은 같아서 우회로로 보지 않는다.
- **API 키 (허용)**: 자동화에는 API 키가 권장 방식이다. 키는 사용자 PC에만 두고 Tarry가 사고팔거나 넘겨받지 않으면 된다. "신뢰할 수 없는 환경에 Codex 실행을 노출하지 말라"는 조건 때문에, 폰 → PC 중계는 본인만 쓸 수 있게 강한 인증이 필요하다.
- 무료, 오픈소스, 로컬 전용 앱이라면 OpenAI의 "local or open-source" 허용 범위에 들어갈 수 있다.

---

## 4. Tarry 설계에 반영할 것

1. **기본 인증은 사용자 본인 API 키.** Claude Code, Codex 모두. 키는 Core PC의 OS 키체인에만 저장하고 Supabase로 보내지 않는다.
2. **구독 로그인 모드는 승인 후에만.** Anthropic은 서면 승인(영업팀), OpenAI는 Sign in with ChatGPT 파트너 신청.
3. **Claude Code 바이너리는 수정하지 않고**, 내장 인증 방식을 막거나 바꾸지 않는다.
4. **Anthropic 상용 약관(Commercial Terms) 동의**가 필요하다.
5. **사용량을 대신 결제하거나 재판매하지 않는다.** Tarry 구독료는 앱과 중계 서비스 비용이다.
6. **브랜딩**: 제품명이나 기능명에 "Claude Code"를 쓰지 않는다 (Agent SDK 문서 조건).
7. 폰 → PC 중계는 기기 인증, 요청 서명으로 본인만 구동할 수 있게 한다 (PRD 7.1).

---

## 5. 확인하지 못한 것

- Anthropic 상용 약관(Commercial Terms) 전문
- Anthropic 소비자 약관 영문 현재본 (한국어 페이지만 열림)
- `codex exec`, Codex SDK를 유료 앱에서 ChatGPT 로그인으로 쓰는 경우를 직접 언급한 공식 문구 (없음)
- Sign in with ChatGPT 출시일(2026-09-29)은 2차 출처 기준
