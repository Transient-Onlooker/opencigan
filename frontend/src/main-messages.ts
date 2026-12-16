type Locale = 'ko' | 'en';

const fixedMessages: Record<string, string> = {
  '이번 주 시간표 제공이 종료됐어요.': 'This week’s timetable is no longer available.',
  '기존 개인 데이터 다운로드를 시작했어요.': 'Download of existing personal data started.',
  '개인 데이터를 읽거나 저장하지 못했어요. 브라우저 저장소를 확인해 주세요.': 'Could not read or save personal data. Check your browser storage.',
  '학교 이름을 두 글자 이상 입력해 주세요.': 'Enter at least two characters of the school name.',
  '학교 이름은 최대 50자까지 검색할 수 있어요.': 'School names can be up to 50 characters long.',
  '검색 중…': 'Searching…',
  '저장된 검색 결과예요. 최신 정보가 아닐 수 있습니다.': 'Showing saved search results. They may not be up to date.',
  '검색 결과가 없어요. 컴시간에 등록된 학교만 검색할 수 있어요.': 'No results found. Search schools registered with Comsigan.',
  '같은 학교의 급식을 연결하고 있어요.': 'Connecting to meal information for the selected school…',
  '주소를 확인하고 급식 학교를 선택해 주세요.': 'Check the address and choose your school.',
  '같은 학교의 급식 정보를 찾지 못했어요.': 'Could not find meal information for this school.',
  '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.': 'Too many requests. Please try again shortly.',
  '서버 간 연결에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.': 'There is a problem connecting between servers. Please try again shortly.',
  '서버에 요청이 몰리고 있어요. 잠시 후 다시 시도해 주세요.': 'The server is overloaded. Please try again shortly.',
  '시간표나 급식 데이터를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.': 'Could not load timetable or meal data. Please try again shortly.',
  'API 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.': 'Could not connect to the API server. Please try again shortly.',
  '서비스를 일시적으로 이용할 수 없어요. 잠시 후 다시 시도해 주세요.': 'The service is temporarily unavailable. Please try again shortly.',
  '변경 이력은 현재 제공되지 않아요.': 'Change history is currently unavailable.',
  'API 서버 주소가 설정되지 않았어요. 빌드 시 VITE_API_BASE_URL을 지정해 주세요.': 'The API server address is not configured. Set VITE_API_BASE_URL when building the app.',
  '서버 응답을 읽을 수 없어요. 잠시 후 다시 시도해 주세요.': 'Could not read the server response. Please try again shortly.',
  '서버 응답이 늦어요. 잠시 후 다시 시도해 주세요.': 'The server is taking too long to respond. Please try again shortly.',
  '서버에 연결할 수 없어요. 네트워크 연결을 확인하고 다시 시도해 주세요.': 'Could not connect to the server. Check your network connection and try again.',
  '요청을 완료하지 못했어요.': 'The request could not be completed.',
  '갱신 중': 'Refreshing',
  '새로고침 완료': 'Refresh complete',
  '새로고침 실패': 'Refresh failed',
  '서버에 연결했어요. 저장된 시간표를 표시 중이에요.': 'Connected to the server. Showing the saved timetable.',
  '학급 링크를 복사했어요.': 'Class link copied.',
  '아래 링크를 선택해 복사해 주세요.': 'Select and copy the link below.',
  '구독 링크를 복사했어요. 캘린더 앱에 URL로 추가하세요.': 'Subscription link copied. Add it to your calendar app as a URL.',
  '아래 URL을 복사해 캘린더 앱에 추가하세요.': 'Copy the URL below and add it to your calendar app.',
  '시간표 이미지를 만드는 중…': 'Creating timetable image…',
  '시간표 이미지를 공유했어요.': 'Timetable image shared.',
  '공유를 취소했어요.': 'Sharing cancelled.',
  '공유하지 못해 PNG 다운로드를 시작했어요.': 'Could not share the image. PNG download started.',
  '이 브라우저는 이미지 공유를 지원하지 않아 PNG 다운로드를 시작했어요.': 'This browser does not support image sharing. PNG download started.',
  'PNG 파일을 만드는 중…': 'Creating PNG file…',
  'PDF 파일을 만드는 중…': 'Creating PDF file…',
  'PNG 다운로드를 시작했어요.': 'PNG download started.',
  'PDF 다운로드를 시작했어요.': 'PDF download started.',
  '저장할 수업 정보가 없어요.': 'There are no lessons to save.',
  '이 브라우저에서는 이미지 저장을 지원하지 않아요.': 'This browser does not support saving images.',
  '제안 목록을 불러오지 못했어요. 다시 시도해 주세요.': 'Could not load suggestions. Please try again.',
  '목록을 불러오지 못했어요.': 'Could not load suggestions.',
  '제목과 내용을 입력해 주세요.': 'Enter a title and description.',
  '비슷한 제안이 최근에 접수됐어요.': 'A similar suggestion was submitted recently.',
  '제안의 전체 용량이 너무 커요. 내용을 줄여 다시 보내 주세요.': 'The suggestion is too large. Shorten it and try again.',
  '요청이 많아요. 잠시 후 다시 시도해 주세요.': 'Too many requests. Please try again shortly.',
  '제안을 보내지 못했어요. 다시 시도해 주세요.': 'Could not send your suggestion. Please try again.',
  '제안을 접수했어요. 검토 후 공개 목록에 표시될 수 있어요.': 'Suggestion received. It may appear in the public list after review.',
  '연결하지 못했어요. 다시 시도해 주세요.': 'Could not connect. Please try again.',
  '현재 학급에 학교 기본 설정을 다시 적용했어요.': 'School defaults have been restored for this class.',
  '현재 학교의 시간표 표시 설정을 초기화했어요.': 'Timetable display settings for this school have been reset.',
  '현재 학급의 표시 설정을 파일로 저장했어요.': 'Display settings for this class have been saved to a file.',
  '현재 학교의 표시 설정과 교시 시각을 파일로 저장했어요.': 'Display settings and period times for this school have been saved to a file.',
  '설정 파일은 64KB 이하여야 해요.': 'The settings file must be no larger than 64 KB.',
  '학교가 변경되어 설정을 적용하지 않았어요.': 'Settings were not applied because the school changed.',
  '학급이 변경되어 설정을 적용하지 않았어요.': 'Settings were not applied because the class changed.',
  '브라우저 저장소에 설정을 저장하지 못했어요.': 'Could not save settings to browser storage.',
  '현재 학급의 표시 설정을 복원했어요.': 'Display settings for this class have been restored.',
  '기존 요일별 시각이 백업의 공통 시각과 겹쳐 복원하지 않았어요.': 'Settings were not restored because existing weekday times conflict with the backup’s common times.',
  '현재 학교의 설정을 복원했어요.': 'Settings for this school have been restored.',
  '계산된 시각을 입력했어요. 확인 후 시각 저장을 눌러 주세요.': 'Calculated times have been entered. Check them and save the times.',
  '각 교시의 시작·종료 시각을 모두 입력하고, 시간 순서와 겹침 여부를 확인해 주세요.': 'Enter start and end times for each period and check their order and overlaps.',
  '요일별 시작·종료 시각과 공통 시각의 순서·겹침을 확인해 주세요.': 'Check the order and overlaps of weekday and common start and end times.',
  '이 학교의 교시 시각을 저장했어요.': 'Period times for this school have been saved.',
  '교시 시각을 초기화했어요.': 'Period times have been reset.',
  '현재 화면에만 적용됐어요. 브라우저 저장소를 확인해 주세요.': 'Applied only to this screen. Check browser storage.',
  '공유 링크의 학교를 확인하지 못해 이전 학교를 유지했어요.': 'Could not verify the school in the shared link. Your previous school was kept.',
  '선택한 주의 날짜를 입력해 주세요.': 'Enter a date in the selected week.',
  '1900년 이후의 올바른 날짜를 선택해 주세요.': 'Choose a valid date on or after January 1, 1900.',
};

const retryPrefixes: Record<string, string> = {
  '요청이 너무 많아요.': 'Too many requests.',
  '서버 간 연결에 문제가 생겼어요.': 'There is a problem connecting between servers.',
  '서버 응답이 늦어요.': 'The server is taking too long to respond.',
  '서버에 요청이 몰리고 있어요.': 'The server is overloaded.',
  '시간표나 급식 데이터를 불러오지 못했어요.': 'Could not load timetable or meal data.',
  'API 서버에 연결하지 못했어요.': 'Could not connect to the API server.',
  '서비스를 일시적으로 이용할 수 없어요.': 'The service is temporarily unavailable.',
};

function localizeKnownTemplate(message: string): string | undefined {
  const periodError = /^(?:(월|화|수|목|금|토|일)요일 )?(?:(\d+)교시 시작과 종료 시각을 모두 입력해 주세요\.|(\d+)교시 종료 시각은 시작 시각보다 늦어야 해요\.|(\d+)교시와 (\d+)교시 시각이 겹치거나 순서가 맞지 않아요\.)$/.exec(message);
  if (periodError) {
    const days: Record<string, string> = { 월: 'Monday', 화: 'Tuesday', 수: 'Wednesday', 목: 'Thursday', 금: 'Friday', 토: 'Saturday', 일: 'Sunday' };
    const prefix = periodError[1] ? `${days[periodError[1]]}: ` : '';
    if (periodError[2]) return `${prefix}Enter both start and end times for period ${periodError[2]}.`;
    if (periodError[3]) return `${prefix}The end time for period ${periodError[3]} must be later than its start time.`;
    return `${prefix}Periods ${periodError[4]} and ${periodError[5]} overlap or are out of order.`;
  }
  const fallback = / 기존 (.+) (\d+)학년 (\d+)반을 유지했어요\.$/;
  const fallbackMatch = fallback.exec(message);
  const main = fallbackMatch ? message.slice(0, fallbackMatch.index) : message;
  const suffix = fallbackMatch ? ` Kept ${fallbackMatch[1]}, Grade ${fallbackMatch[2]}, Class ${fallbackMatch[3]}.` : '';
  const missing = /^공유 링크의 (\d+)학년 (\d+)반이 선택한 주의 시간표 데이터에 없어 적용하지 않았어요\.$/.exec(main);
  if (missing) return `The shared Grade ${missing[1]}, Class ${missing[2]} is not in the selected week's timetable and was not applied.${suffix}`;
  const candidate = /^공유 링크의 (\d+)학년 (\d+)반은 (선택한 주의 시간표에 없어요|시간표 데이터를 확인할 수 없어요)\.$/.exec(main);
  if (candidate) return `The shared Grade ${candidate[1]}, Class ${candidate[2]} ${candidate[3] === '선택한 주의 시간표에 없어요' ? "is not in the selected week's timetable" : 'could not be checked against timetable data'}.${suffix}`;
  if (main === '시간표 데이터가 없어 공유 링크의 학년·반을 확인하지 못했어요.') return `Could not verify the shared grade and class because timetable data is unavailable.${suffix}`;
  const chooseSuffix = ' 시간표에서 확인할 수 있는 학급을 선택해 주세요.';
  if (message.endsWith(chooseSuffix)) {
    const translated = localizeKnownTemplate(message.slice(0, -chooseSuffix.length));
    if (translated) return `${translated} Select a class available in the timetable.`;
  }
  const invalid = /^공유 링크의 (인코딩이 올바르지 않아요|필수 정보가 빠졌거나 중복됐어요|정보가 올바르지 않아요)\. (기존 학교와 학급 설정을 유지했어요|학교와 학급을 직접 선택해 주세요)\.$/.exec(message);
  if (invalid) {
    const reasons: Record<string, string> = { '인코딩이 올바르지 않아요': 'The shared link encoding is invalid', '필수 정보가 빠졌거나 중복됐어요': 'The shared link has missing or duplicate fields', '정보가 올바르지 않아요': 'The shared link information is invalid' };
    return `${reasons[invalid[1]]}. ${invalid[2] === '기존 학교와 학급 설정을 유지했어요' ? 'Your existing school and class selection was kept.' : 'Select a school and class.'}`;
  }
  const mealSchoolMatch = /^급식도 (.+)로 연결했어요\.$/.exec(message);
  if (mealSchoolMatch) return `Connected meal information to ${mealSchoolMatch[1]}.`;

  const savedSearchMatch = /^(.*) 이 기기에 저장된 검색 결과\((.*)\)예요\. 최신 정보가 아닐 수 있습니다\.$/.exec(message);
  if (savedSearchMatch) {
    const notice = localizeStatus(savedSearchMatch[1], 'en');
    return `${notice} Saved search results on this device (${savedSearchMatch[2]}). They may not be up to date.`;
  }

  const noSavedSearchMatch = /^(.*) 이 검색어의 저장된 결과가 없어요\.$/.exec(message);
  if (noSavedSearchMatch) {
    const notice = localizeStatus(noSavedSearchMatch[1], 'en');
    return `${notice} There are no saved results for this search.`;
  }

  const retryAfterMatch = /^(.*) (\d+)초 후 다시 시도해 주세요\.$/.exec(message);
  if (retryAfterMatch && retryPrefixes[retryAfterMatch[1]]) {
    return `${retryPrefixes[retryAfterMatch[1]]} Please try again in ${retryAfterMatch[2]} seconds.`;
  }

  const statusMatch = /^요청을 완료하지 못했어요\. \((\d{3})\)$/.exec(message);
  if (statusMatch) return `The request could not be completed. (${statusMatch[1]})`;

  return undefined;
}

export function localizeStatus(message: string, locale: Locale): string {
  if (locale === 'ko') return message;
  return fixedMessages[message] ?? localizeKnownTemplate(message) ?? message;
}
