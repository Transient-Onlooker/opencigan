type WebhookLocale = 'ko' | 'en';

const translations: Record<string, string> = {
  '변경 알림 관리 · Opencigan': 'Change Notifications · Opencigan',
  '← 설정으로 돌아가기': '← Back to settings',
  '언어': 'Language',
  '한국어': 'Korean',
  '시간표 변경 알림': 'Timetable Change Notifications',
  '관측된 시간표 변경을 Discord 또는 Google Chat으로 받습니다. 관측 사이의 변경은 누락될 수 있습니다.': 'Receive observed timetable changes through Discord or Google Chat. Changes between observations may be missed.',
  '알림 기능은 서버에서 활성화한 경우 사용할 수 있습니다. 관리 정보는 브라우저에 저장되지 않으며, 관리 링크나 토큰을 다른 사람과 공유하거나 브라우저 북마크에 저장하면 관리 권한이 노출될 수 있으므로 안전한 곳에만 보관하세요.': 'Notifications are available when enabled on the server. Management details are not stored in your browser. Keep management links and tokens somewhere safe; sharing them or saving them in browser bookmarks may expose management access.',
  '새 구독': 'New subscription', '학교 ID': 'School ID', '학교코드:학교명': 'School code:school name',
  '학년': 'Grade', '반': 'Class', 'Webhook 주소': 'Webhook URL',
  'Discord 또는 Google Chat 주소': 'Discord or Google Chat URL', '구독 만들기': 'Create subscription',
  '구독 관리': 'Manage subscription', '구독 ID': 'Subscription ID', '관리 토큰': 'Management token',
  '구독 불러오기': 'Load subscription', '관리 링크 복사': 'Copy management link', '잠금': 'Lock',
  '구독 설정': 'Subscription settings', '알림 조건': 'Notification filters', '과목 포함': 'Include subject',
  '교사 포함': 'Include teacher', '요일': 'Day of week', '모든 요일': 'Every day',
  '월요일': 'Monday', '화요일': 'Tuesday', '수요일': 'Wednesday', '목요일': 'Thursday', '금요일': 'Friday',
  '교시': 'Period', '변경 유형': 'Change type', '모든 변경': 'All changes', '추가': 'Added',
  '변경': 'Changed', '삭제': 'Deleted', '방해 금지 시작': 'Quiet hours start', '방해 금지 종료': 'Quiet hours end',
  '조건 저장': 'Save filters', '방해 금지 시간은 한국 시간 기준입니다. 테스트 알림은 시간 설정을 무시합니다.': 'Quiet hours use Korea Standard Time. Test notifications ignore this setting.',
  '테스트 알림': 'Send test notification', '전송 상태 새로고침': 'Refresh delivery status', '구독 삭제': 'Delete subscription',
  '전송 주소 변경': 'Change destination URL', '같은 서비스의 새 주소로 변경합니다. 대기 중인 알림은 새 주소로 전송되며 이미 전송 중인 요청은 이전 주소로 갈 수 있어요.': 'Change to a new URL for the same service. Pending notifications will use the new URL; requests already in progress may still go to the old URL.',
  '새 Webhook 주소': 'New Webhook URL', '알림 일정': 'Notification schedule',
  '한국 시간 기준입니다. 수업 정보가 오래됐거나 확인되지 않으면 준비 알림을 보내지 않습니다. 일정을 사용하지 않으면 변경 즉시 알림으로 돌아갑니다.': 'Times use Korea Standard Time. Preparation notifications are not sent if class information is outdated or unverified. Turn off the schedule to return to instant change notifications.',
  '예약 시각이 방해 금지 시간에 포함되면 종료 후 처리됩니다. 수업 준비 알림은 다음 날로 미뤄지면 보내지 않습니다. 실제 전송은 대기열과 재시도로 예약 시각보다 늦어질 수 있습니다.': 'If a scheduled time falls within quiet hours, it is handled after quiet hours end. Class preparation notifications are not sent if deferred to the next day. Queues and retries may delay delivery beyond the scheduled time.',
  '알림 방식': 'Notification mode', '변경 즉시': 'Immediately on change', '하루 변경 요약': 'Daily change summary',
  '수업 준비': 'Class preparation', '예약 시각': 'Scheduled time', '준비할 과목 (한 줄에 하나)': 'Subjects to prepare (one per line)',
  '원본 과목명과 정확히 일치하는 과목을 최대 10개까지 입력할 수 있어요. 각 과목은 1~50자이며 앞뒤 공백은 제거되고 중복 과목은 허용되지 않습니다.': 'Enter up to 10 subjects that exactly match their source names. Each must be 1–50 characters; surrounding spaces are trimmed and duplicates are not allowed.',
  '일정 저장': 'Save schedule', '일정 사용 안 함': 'Turn off schedule', '알림 템플릿': 'Notification template',
  '변경 알림과 예약 알림에 사용할 메시지를 작성하고 저장 전에 미리 볼 수 있습니다. 미리보기는 변경 알림 예시입니다.': 'Write messages for change and scheduled notifications, and preview them before saving. The preview shows an example change notification.',
  '예약 알림에서 {after}는 수업 또는 변경 요약, {type}은 알림 방식입니다. 수업 준비의 {period}는 해당 교시 목록이며 하루 요약의 {period}와 예약 알림의 {before}는 비어 있습니다. 템플릿이 너무 길어지면 기본 메시지를 보냅니다.': 'In scheduled notifications, {after} is the class or change summary, and {type} is the notification mode. For class preparation, {period} is the list of relevant periods. {period} in daily summaries and {before} in scheduled notifications are empty. The default message is used if the template is too long.',
  '메시지 형식': 'Message format', '일반 메시지': 'Plain message', 'Discord 임베드': 'Discord embed',
  'Google Chat은 일반 메시지 형식만 지원합니다.': 'Google Chat supports plain messages only.', '템플릿 내용': 'Template content',
  '사용할 변수를 선택하거나 중괄호 형식으로 입력하세요. 최대 1,200자입니다.': 'Choose variables or enter them in braces. Maximum 1,200 characters.',
  '템플릿 변수': 'Template variables', '학교': 'School', '날짜': 'Date', '변경 전': 'Before change', '변경 후': 'After change',
  '초기화': 'Reset', '템플릿 저장': 'Save template', '저장한 템플릿은 이후 변경 알림에 적용됩니다.': 'The saved template will be used for future change notifications.',
  '샘플 미리보기': 'Sample preview', '관리 링크 교체': 'Rotate management link', '새 관리 링크 준비': 'Prepare new management link',
  '새 링크를 먼저 안전하게 보관하세요. 교체하면 기존 링크가 작동하지 않습니다. 응답이 끊기면 보관한 새 링크와 기존 링크로 각각 확인해 주세요.': 'Store the new link somewhere safe first. Replacing it disables the old link. If the response is interrupted, check both the stored new link and the old link.',
  '새 관리 링크': 'New management link', '새 링크 복사': 'Copy new link', '새 링크를 안전하게 보관했어요': 'I have safely stored the new link',
  '기존 링크 폐기하고 교체': 'Revoke old link and replace', '최근 전송 상태': 'Recent delivery status',
  '성공 확인 시각은 서버가 전송 성공을 기록한 시각입니다. 예약 시각과 다를 수 있습니다.': 'The success confirmation time is when the server recorded successful delivery. It may differ from the scheduled time.',
  '전송 상태': 'Delivery status', '이벤트': 'Event', '상태': 'Status', '시도': 'Attempts', '응답': 'Response',
  '다음 처리 시각': 'Next processing time', '성공 확인 시각': 'Success confirmed at',
};

const originalText = new WeakMap<Text, string>();
const originalAttributes = new WeakMap<Element, Map<string, string | null>>();

export function applyWebhookLocale(locale: 'ko' | 'en'): void {
  const language: WebhookLocale = locale === 'en' ? 'en' : 'ko';
  document.documentElement.lang = language;

  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    element.childNodes.forEach((node) => {
      if (node.nodeType !== Node.TEXT_NODE) return;
      const text = node as Text;
      if (!originalText.has(text)) originalText.set(text, text.data);
      const source = originalText.get(text)!;
      const trimmed = source.trim();
      const translated = language === 'en' ? translations[trimmed] : undefined;
      if (translated) {
        text.data = source.replace(trimmed, translated);
      } else if (language === 'ko') {
        text.data = source;
      }
    });
  });

  document.querySelectorAll<HTMLElement>('[data-i18n-placeholder], [data-i18n-aria-label]').forEach((element) => {
    const attributes = originalAttributes.get(element) ?? new Map<string, string | null>();
    for (const [dataAttribute, targetAttribute] of [
      ['data-i18n-placeholder', 'placeholder'],
      ['data-i18n-aria-label', 'aria-label'],
    ]) {
      const source = element.getAttribute(dataAttribute);
      if (source === null) continue;
      if (!attributes.has(targetAttribute)) attributes.set(targetAttribute, element.getAttribute(targetAttribute));
      const original = attributes.get(targetAttribute);
      const translated = language === 'en' ? translations[source] : undefined;
      if (translated) element.setAttribute(targetAttribute, translated);
      else if (language === 'ko' && original !== null) element.setAttribute(targetAttribute, original ?? '');
    }
    originalAttributes.set(element, attributes);
  });

  const selector = document.querySelector<HTMLSelectElement>('#language');
  if (selector) {
    selector.value = language;
  }
}
