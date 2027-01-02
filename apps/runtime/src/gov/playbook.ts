// The step-by-step guide gov_doc_guide hands the model. Not part of the base prompt.
// Screen order and selectors come from docs/notes/2026-12-14-gov24-spike.md.
import type { Language } from '@tarry/shared';
import type { BrowserKind } from '../browser/detect.js';

export const GOV24_ENTRY = 'https://plus.gov.kr';
export const GOV24_PROVIDERS = [
  '신한인증서',
  '통신사PASS',
  'NH인증서',
  '토스',
  '카카오톡',
  '카카오뱅크',
  '삼성패스',
  '뱅크샐러드',
  'IBK인증서',
  '하나인증서',
  '국민인증서',
  '네이버',
  '우리인증서',
] as const;

const NO_BROWSER_KO =
  '이 PC에는 조작할 수 있는 브라우저가 없어요. 사용자에게 ego lite를 설치하면 서류를 떼 드릴 수 있다고 한 줄로 알려 주고, 여기서 멈추세요. 다른 방법으로 시도하거나 신원 정보를 묻지 마세요.';
const NO_BROWSER_EN =
  "This PC has no browser Tarry can drive. Tell the user in one line that installing ego lite would let you get the document, and stop here. Do not try another way or ask for any identity details.";

function targetHint(browser: BrowserKind, en: boolean): string {
  if (browser === 'ego') {
    return en
      ? 'Browser: ego lite (ego-browser via Bash). The `target` for tarry tools is {"browser":"ego","spaceId":<task space number>,"page":"<page label>"}; add "frame" for an iframe.'
      : '브라우저: ego lite(Bash로 ego-browser). tarry 도구의 `target`은 {"browser":"ego","spaceId":<작업 공간 번호>,"page":"<페이지 이름>"}이고, iframe 안이면 "frame"을 더한다.';
  }
  return en
    ? 'Browser: Aside (aside command via Bash). The `target` for tarry tools is {"browser":"aside","targetId":"<tab id>"}; add "frame" for an iframe.'
    : '브라우저: Aside(Bash로 aside 명령). tarry 도구의 `target`은 {"browser":"aside","targetId":"<탭 id>"}이고, iframe 안이면 "frame"을 더한다.';
}

function playbookKo(browser: BrowserKind): string {
  return [
    '# 정부24 서류 발급 안내',
    targetHint(browser, false),
    '',
    '## 순서',
    `1. 진입은 ${GOV24_ENTRY} (www.gov.kr이 아니에요). 원하는 서류(예: 주민등록표 등본)의 안내 화면에서 "발급하기"로 간다. 로그인 화면이 나오면 "개인" 탭에서 "간편인증"을 누른다. 모달 안에 같은 출처 iframe(iframe[src="/simpleCert.html"])이 열리니, 그 안의 요소는 target에 "frame": "iframe[src=\\"/simpleCert.html\\"]"를 넣어 다룬다.`,
    `2. 간편인증 제공자는 id 없이 이름 글자로만 구분된다. 화면 순서: ${GOV24_PROVIDERS.join(', ')}. 스냅샷에서 실제 목록을 읽어 request_identity의 methods에 { id, label }로 넣는다. id와 label 모두 화면에 보이는 제공자 이름 그대로 쓴다(지난번에 쓴 방법을 이 id로 기억해 맞춘다). 화면의 전체 목록을 그대로 넘겨도 된다(최대 20개). 런타임이 지난번에 쓴 방법을 맨 앞으로 옮기고 추천으로 표시하며, 카드에는 12개까지만 보인다.`,
    '3. request_identity({ site: "gov24", document, methods, fields })로 사용자에게 인증 방법과 신원 정보를 묻는다. 보통 fields는 ["name","birthdate","phone"]이다. 사용자는 클릭하기 전에 카드 안에서 제공자를 고르므로, methods에 통신사PASS가 있으면 항상 "carrier"도 fields에 넣는다. 결과의 secret_ref, method, fields만 쓸 수 있다. 값은 절대 받을 수 없다.',
    '4. 사용자가 고른 method의 이름 글자로 제공자를 클릭한다.',
    '5. 신원 정보는 직접 입력하지 말고 browser_fill_secret({ secret_ref, field, target, selector, format? })로만 채운다. 칸:',
    '   - 이름: #oacx_name (field "name")',
    '   - 생년월일: #oacx_birth (field "birthdate", 8자리 YYYYMMDD)',
    '   - 휴대폰 앞자리: select[data-id=oacx_phone1] (field "phone", format "phone_prefix")',
    '   - 휴대폰 뒷자리: #oacx_phone2 (field "phone", format "phone_rest", 8자리)',
    '   - 통신사: select[data-id=oacx_phone0] (field "carrier", format "carrier_code_gov24"). 화면에 보일 때만(통신사PASS 등).',
    '6. 동의: #totalAgree(전체동의)는 비밀이 아니니 그냥 클릭한다.',
    '7. 인증 요청 버튼 #oacx-request-btn-pc를 클릭한다.',
    '8. confirm_action({ title, description, timeout_sec: 300 })으로 안내한다. 예: "카카오톡에서 인증을 승인한 뒤 \'승인했어요\'를 눌러 주세요". 승인(approved)이 아니면 아래 규칙의 "다시 묻기"를 따른다.',
    '9. 승인되면 "인증 완료" 버튼 button.basic.sky.w70을 클릭한다. 간편인증 창이 닫혔는지는 evaluate로 그 iframe이 있는지(true/false)만 돌려받아 확인하고, 닫힌 뒤에만 화면을 읽어 로그인됐는지 본다.',
    '10. 사이트가 발급 옵션(과거 주소 포함 등)을 물으면 사용자에게 선택지로 묻는다. 발급하고 PDF를 작업 폴더에 내려받는다.',
    '11. 저장소에 넣는다: save_to_storage({ path, folder: "서류" }). 사용자에게 "PC의 저장소"에 저장했다고 이름과 폴더를 한 줄로 알린다.',
    '12. 작업 공간은 닫는다. 파일 저장이 안 될 때만 발급된 화면을 열어 둔 채 사용자에게 넘긴다. 저장소 저장이 실패하면 PDF 경로를 답에 적는다.',
    '',
    '## 규칙',
    '- 주민등록번호(#oacx_num1, #oacx_num2)나 뒷자리는 묻지 않는다. 어떤 제공자가 이 칸을 보여 주면 다른 제공자를 고르고, 방법이 없으면 사용자에게 넘긴다.',
    '- 인증서 비밀번호, 카드, 계좌 정보는 묻지 않는다.',
    '- 공동인증서와 금융인증서는 사용자에게 넘긴다. 결제 화면이 나오면 멈추고 사용자에게 넘긴다.',
    '- 보안문자가 나오면 request_captcha({ target, image_selector })로 그림을 사용자에게 보여 주고, 돌아온 secret_ref를 browser_fill_secret(field "captcha")으로 채운다. 직접 풀지 않는다.',
    '- 다시 묻기: 칸을 채운 뒤에는 간편인증 창을 읽어 거절 이유를 확인하지 않는다. 사용자가 알림이 오지 않았다고 하거나 confirm_action이 승인(approved)되지 않았을 때, 또는 존재 확인(evaluate로 요소가 있는지 true/false만 돌려받음)에서 간편인증 창이 아직 남아 있으면, 모달을 셀렉터로 닫고(button.popup-close 또는 사이트의 닫기 버튼) request_identity를 다시 부른다. 그다음 1번의 "간편인증"부터 다시 열어 4번(제공자 클릭)부터 새 ref로 채운다. 최대 2번, 그다음은 사용자에게 넘긴다.',
    '- 발급된 서류의 내용은 열거나 읽지 않는다. 내려받기는 버튼 셀렉터로만 누른다.',
    '- 칸을 하나라도 채운 뒤에는 그 화면(간편인증 창)을 스냅샷, 텍스트, 스크린샷, evaluate로 읽지 않는다. 읽으면 입력값이 보이기 때문이다. 버튼은 이 안내문의 셀렉터로 바로 누르고, 간편인증 창이 닫혀 다음 화면으로 넘어간 뒤에만 다시 읽는다. 예외: 보안문자 그림이 나왔는지, 또는 간편인증 창이 아직 있는지 볼 때는 evaluate로 요소가 있는지(true/false)와 그 셀렉터만 돌려받고, 텍스트나 입력칸의 값은 절대 돌려받지 않는다.',
    '- browser_fill_secret이 칸을 못 찾으면: 아직 아무 칸도 채우지 않았다면 새 스냅샷으로 한 번만 다시 시도하고, 이미 채운 칸이 있거나 다시 안 되면 사용자에게 넘긴다.',
    '- 사용자가 브라우저를 직접 조작하면 멈추고 어디서 멈췄는지 알린다.',
    '- request_identity나 request_captcha를 새로 부르면 이전 secret_ref는 지워진다. 다른 것을 묻기 전에 한 ref로 모든 칸을 먼저 채운다.',
    '- request_identity나 request_captcha의 결과가 { decision: "timeout" } 또는 { decision: "cancelled" }이면 사용자에게 알리고 멈춘다(작업 공간을 닫는다).',
    '- 사이트가 모르는 보안 프로그램 설치를 요구하면 설치하지 말고 사용자에게 넘긴다.',
    '- secret_ref는 값이 아니다. 값, 이름, 생년월일, 전화번호를 답, 명령어, 파일, 메모에 쓰지 않는다.',
  ].join('\n');
}

function playbookEn(browser: BrowserKind): string {
  return [
    '# Getting a document from 정부24 (Government24)',
    targetHint(browser, true),
    '',
    '## Steps',
    `1. Enter at ${GOV24_ENTRY} (not www.gov.kr). Open the guide page for the document (e.g. resident registration copy) and go to "발급하기" (Issue). On the login screen choose the "개인" (Individual) tab, then "간편인증" (Simple authentication). A same-origin iframe (iframe[src="/simpleCert.html"]) opens in a modal; for elements inside it, put "frame": "iframe[src=\\"/simpleCert.html\\"]" in the target.`,
    `2. Providers have no id; they are told apart only by their visible name. Screen order: ${GOV24_PROVIDERS.join(', ')}. Read the real list from the snapshot and pass it as { id, label } methods to request_identity. Use the provider's visible name on the site as both id and label (the last-used method is remembered by this id, so it must match next time). Passing the page's full list is fine (up to 20); the runtime moves the last-used one first, marks it recommended and shows at most 12 on the card.`,
    '3. Ask the user for the method and identity details with request_identity({ site: "gov24", document, methods, fields }). Usually fields is ["name","birthdate","phone"]. The user picks the provider inside the card, before you click anything, so always add "carrier" to fields when 통신사PASS is among the methods. You only get secret_ref, method and fields back, never the values.',
    '4. Click the provider the user chose, by its name text.',
    '5. Never type identity details yourself; fill them only with browser_fill_secret({ secret_ref, field, target, selector, format? }). Fields:',
    '   - name: #oacx_name (field "name")',
    '   - birth date: #oacx_birth (field "birthdate", 8 digits YYYYMMDD)',
    '   - phone prefix: select[data-id=oacx_phone1] (field "phone", format "phone_prefix")',
    '   - phone rest: #oacx_phone2 (field "phone", format "phone_rest", 8 digits)',
    '   - carrier: select[data-id=oacx_phone0] (field "carrier", format "carrier_code_gov24"), only when visible (e.g. for 통신사PASS).',
    '6. Consent: click #totalAgree (agree to all) normally; it is not secret.',
    '7. Click the request button #oacx-request-btn-pc.',
    '8. Tell the user with confirm_action({ title, description, timeout_sec: 300 }), e.g. "Approve the request in KakaoTalk, then tap \'I approved\'". If the result is not approved, follow "ask again" in the rules below.',
    '9. When approved, click the "인증 완료" (Done) button button.basic.sky.w70. Check that the 간편인증 window has closed with an evaluate that returns only whether its iframe exists (true/false); only after it has closed, read the screen to check you are logged in.',
    '10. If the site asks for issue options (e.g. include past addresses), ask the user with choices. Issue it and download the PDF into the working folder.',
    '11. Put it into storage: save_to_storage({ path, folder: "Documents" }). Tell the user in one line that you saved it to "storage on your PC", with its name and folder.',
    '12. Close the workspace. Only when the file cannot be saved, leave the issued screen open and hand it over. If saving to storage fails, give the PDF path in your answer.',
    '',
    '## Rules',
    '- Never ask for the resident registration number (#oacx_num1, #oacx_num2) or its back digits. If a provider shows those fields, pick another provider; if none works, hand over to the user.',
    '- Never ask for certificate passwords, card or account details.',
    '- Hand 공동인증서 (joint certificate) and 금융인증서 (financial certificate) logins over to the user. Stop at any payment screen and hand over.',
    '- If a security-character image (CAPTCHA) appears, show it with request_captcha({ target, image_selector }) and fill the returned secret_ref with browser_fill_secret (field "captcha"). Never solve it yourself.',
    '- Ask again: after a fill, never read the 간편인증 window to learn why something failed. If the user says no push arrived, or confirm_action is not approved, or an existence check (an evaluate returning only true/false) shows the 간편인증 window is still there, close the modal by selector (button.popup-close or the site\'s close button) and call request_identity again. Then reopen "간편인증" as in step 1 and fill again from step 4 (click the provider) with the new ref. At most 2 times, then hand over.',
    '- Never open or read the content of the issued document. Download it only by pressing button selectors.',
    '- Once any field has been filled, never read that screen (the 간편인증 window) by snapshot, text, screenshot or evaluate: the typed values would show. Press buttons straight by the selectors in this guide, and read again only after the 간편인증 window has closed and the next screen is up. Exception: to check whether a CAPTCHA image appeared or whether the 간편인증 window is still there, use evaluate to return only whether the element exists (true/false) and its selector, never any text or input value.',
    '- If browser_fill_secret cannot find a field: if no field has been filled yet, retry once with a fresh snapshot; if a field is already filled or the retry fails, hand over.',
    '- If the user takes over the browser, stop and say where you stopped.',
    '- A new request_identity or request_captcha call replaces the previous secret_ref. Fill every field from one ref before asking for another.',
    '- If request_identity or request_captcha returns { decision: "timeout" } or { decision: "cancelled" }, tell the user and stop (close the task space).',
    '- If the site asks to install unknown security software, do not install it; hand over to the user.',
    '- A secret_ref is not a value. Never write the values, name, birth date or phone number in an answer, command, file or note.',
  ].join('\n');
}

/** The guide for one site, or the install notice when no browser can be driven. Only 정부24 for now. */
export function govPlaybook(_site: 'gov24', lang: Language, browser: BrowserKind | null): string {
  const en = lang === 'en';
  if (browser === null) return en ? NO_BROWSER_EN : NO_BROWSER_KO;
  return en ? playbookEn(browser) : playbookKo(browser);
}
