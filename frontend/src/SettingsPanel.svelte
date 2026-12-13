<script lang="ts">
  import { clearOfflineTimetables } from './timetable-cache';
  import { localizeStatus } from './main-messages';
  import { mealTypeLabel } from './main-locale';
  import { onMount, tick } from 'svelte';
  import Icon from './Icon.svelte';
  import BuildInfo from './BuildInfo.svelte';
  import CloudSettings from './CloudSettings.svelte';
  import { allergens, allergensEn } from './allergens';
  import { calculateLessonTimes, validateLessonTimeDrafts, type LessonTimes, type WeekdayLessonTimes } from './lesson-times';
  import type { School } from './api';
  import type { DisplaySettings } from './personalization';
  import type { MealAllergyFilter } from './meal-filter';
  import { createPersonalDataBackup, hasPersonalData as hasSavedPersonalData } from './personal-data-backup';
  import { mainLocale } from './main-locale';
  import { suggestionsEnabled } from './suggestions-config';
  export let view: 'timetable' | 'meals' | 'settings';
  export let school: School | null;
  export let useClassDisplay: boolean;
  export let classError: boolean;
  export let grade: number;
  export let classroom: number;
  export let theme: 'light' | 'dark' | 'system';
  export let animationsEnabled: boolean;
  export let displaySettings: DisplaySettings;
  export let subjectNames: string[];
  export let teacherNames: string[];
  export let lessonTimePeriods: number[];
  export let lessonTimeDrafts: Record<number, { start: string; end: string }>;
  export let autoSourceDraftPeriods: number[];
  export let weekdayTimeDrafts: WeekdayLessonTimes;
  export let lessonTimeState: string;
  export let settingsBackupState: string;
  export let mealTypes: string[];
  export let enabledMealTypes: string[];
  export let showAllergenNumbers: boolean;
  export let allergySelection: number[];
  export let mealAllergyFilter: MealAllergyFilter;
  export let setMealAllergyFilter: (value: string) => void;
  export let openAllergySettingsRequest: number;
  export let setClassDisplay: (value: boolean) => void;
  export let setTheme: (value: string) => void;
  export let setAnimationsEnabled: (value: boolean) => void;
  export let setColorMode: (value: string) => void;
  export let saveAlias: (kind: 'subject' | 'teacher', key: string, value: string) => void;
  export let saveSubjectColor: (subject: string, value: string) => void;
  export let clearSubjectColors: () => void;
  export let saveDisplaySettings: (value: DisplaySettings) => void;
  export let editLessonTime: (period: number, part: 'start' | 'end', value: string) => void;
  export let editWeekdayTime: (day: number, period: number, part: 'start' | 'end', value: string) => void;
  export let clearWeekdayTime: (day: number, period: number) => void;
  export let applyLessonTimeRules: (value: LessonTimes) => void;
  export let sourceLessonStarts: Record<string, string> | undefined;
  export let sourceLessonAutoEnabled: boolean;
  export let setSourceLessonAuto: (enabled: boolean) => boolean;
  export let useSourceStart: (period: number) => void;
  export let saveLessonTimes: () => void;
  export let clearLessonTimes: () => void;
  export let downloadSettingsBackup: (classOnly?: boolean) => void;
  export let importSettingsFile: (event: Event) => Promise<void>;
  export let cloudSettingsBackup: () => string;
  export let validateCloudSettingsBackup: (text: string) => ReturnType<typeof import('./cloud-restore-summary').summarizeCloudRestore>;
  export let applyCloudSettingsBackup: (text: string) => void;
  export let resetDisplaySettings: () => void;
  export let toggleMealType: (type: string, checked: boolean) => void;
  export let setAllergenNumbersVisible: (value: boolean) => void;
  export let toggleAllergy: (id: number, checked: boolean) => void;
  export let openSuggestions: () => boolean;
  let settingsQuery = '';
  let suggestionSearchError = false;
  let subjectQuery = '';
  let subjectSchool = '';
  $: if ((school?.id ?? '') !== subjectSchool) { subjectSchool = school?.id ?? ''; subjectQuery = ''; }
  $: managedSubjects = [...new Set([...subjectNames, ...Object.keys(displaySettings.subjectAliases), ...Object.keys(displaySettings.subjectColors)])].sort((a, b) => a.localeCompare(b, 'ko-KR'));
  $: visibleSubjects = managedSubjects.filter((name) => `${name} ${displaySettings.subjectAliases[name] ?? ''}`.toLocaleLowerCase('ko-KR').includes(subjectQuery.trim().toLocaleLowerCase('ko-KR')));
  let teacherAliasQuery = '';
  let teacherAliasSchool = '';
  $: if ((school?.id ?? '') !== teacherAliasSchool) { teacherAliasSchool = school?.id ?? ''; teacherAliasQuery = ''; }
  $: aliasTeachers = [...new Set([...teacherNames, ...Object.keys(displaySettings.teacherAliases)])].sort((a, b) => a.localeCompare(b, 'ko-KR'));
  $: visibleAliasTeachers = aliasTeachers.filter((name) => `${name} ${displaySettings.teacherAliases[name] ?? ''}`.toLocaleLowerCase('ko-KR').includes(teacherAliasQuery.trim().toLocaleLowerCase('ko-KR')));
  let settingsOpen = { general: false, display: false, advanced: false, times: false, backup: false, meals: false, allergies: false };
  let hasPersonalData = false;
  let personalExportState = '';
  let offlineClearState: 'idle' | 'cleared' | 'failed' = 'idle';

  function clearOffline() {
    try {
      clearOfflineTimetables(localStorage);
      offlineClearState = 'cleared';
    } catch { offlineClearState = 'failed'; }
  }
  onMount(() => {
    try { hasPersonalData = hasSavedPersonalData(localStorage); }
    catch { hasPersonalData = false; }
  });
  function exportPersonalData() {
    try {
      const blob = new Blob([createPersonalDataBackup(localStorage)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = 'opencigan-personal-data.json';
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      personalExportState = '기존 개인 데이터 다운로드를 시작했어요.';
    } catch { personalExportState = '개인 데이터를 읽거나 저장하지 못했어요. 브라우저 저장소를 확인해 주세요.'; }
  }
  let handledAllergySettingsRequest = 0;
  let allergyFilterControl: HTMLSelectElement;
  $: if (openAllergySettingsRequest !== handledAllergySettingsRequest) {
    handledAllergySettingsRequest = openAllergySettingsRequest;
    settingsQuery = '';
    settingsOpen.meals = true;
    settingsOpen.allergies = true;
    tick().then(() => { allergyFilterControl?.focus(); allergyFilterControl?.scrollIntoView({ block: 'center' }); });
  }
  let settingsContent: HTMLElement;
  let searchResults: { name: string; category: string; target: HTMLElement; panel: HTMLDetailsElement }[] = [];
  let ruleSchool = '';
  let lessonDetailsOpen = false;
  let weekdayDetailsOpen = false;
  let timeError: ReturnType<typeof validateLessonTimeDrafts> = null;
  let weekdaySelection = 1;
  let ruleStart = '', ruleDuration = '', ruleBreak = '', ruleLunchAfter = '', ruleLunch = '';
  $: if ((school?.id ?? '') !== ruleSchool) {
    ruleSchool = school?.id ?? '';
    timeError = null;
    ruleStart = ''; ruleDuration = ''; ruleBreak = ''; ruleLunchAfter = ''; ruleLunch = '';
    try {
      const saved = JSON.parse(localStorage.getItem('opensigan-lesson-rules:' + ruleSchool) || 'null');
      if (saved && typeof saved === 'object') {
        ruleStart = typeof saved.start === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(saved.start) ? saved.start : '';
        ruleDuration = /^\d{1,4}$/.test(saved.duration) ? saved.duration : '';
        ruleBreak = /^\d{1,4}$/.test(saved.break) ? saved.break : '';
        ruleLunchAfter = /^\d{1,2}$/.test(saved.lunchAfter) ? saved.lunchAfter : '';
        ruleLunch = /^\d{1,4}$/.test(saved.lunch) ? saved.lunch : '';
      }
    } catch { /* 계산 입력은 저장소 없이도 사용할 수 있습니다. */ }
  }
  function saveRuleDraft() {
    if (!ruleSchool) return;
    try { localStorage.setItem('opensigan-lesson-rules:' + ruleSchool, JSON.stringify({ start: ruleStart, duration: ruleDuration, break: ruleBreak, lunchAfter: ruleLunchAfter, lunch: ruleLunch })); }
    catch { /* 계산 입력은 현재 화면에 유지됩니다. */ }
  }
  function submitLessonTimes() {
    timeError = validateLessonTimeDrafts(lessonTimeDrafts, weekdayTimeDrafts, autoSourceDraftPeriods);
    if (timeError) {
      if (timeError.day) { weekdaySelection = timeError.day; weekdayDetailsOpen = true; }
      else lessonDetailsOpen = true;
      return;
    }
    saveLessonTimes();
  }
  $: rulePreview = calculateLessonTimes(ruleStart, ruleDuration, ruleBreak, ruleLunchAfter, ruleLunch, lessonTimePeriods.length);
  function settingsMatch(labels: string, query: string) {
    return !query.trim() || labels.toLocaleLowerCase('ko-KR').includes(query.trim().toLocaleLowerCase('ko-KR'));
  }
  function resetSubject(subject: string) {
    const subjectAliases = { ...displaySettings.subjectAliases };
    const subjectColors = { ...displaySettings.subjectColors };
    delete subjectAliases[subject];
    delete subjectColors[subject];
    saveDisplaySettings({ ...displaySettings, subjectAliases, subjectColors });
  }
  function updateSettingsSearch(query: string) {
    settingsQuery = query;
    suggestionSearchError = false;
    searchResults = [];
    if (!query.trim()) return;
    for (const panel of settingsContent.querySelectorAll<HTMLDetailsElement>(':scope > details, :scope > details > details')) {
      const summary = panel.querySelector<HTMLElement>(':scope > summary');
      if (!summary) continue;
      const category = summary.textContent?.trim() ?? '';
      if (panel.classList.contains('allergy-settings') && settingsMatch(category, query)) {
        searchResults.push({ name: category, category, target: summary, panel });
      }
      for (const element of panel.querySelectorAll<HTMLElement>('label, button')) {
        if (element.closest('details') !== panel) continue;
        const target = element.tagName === 'LABEL' ? element.querySelector<HTMLElement>('input,select') : element;
        if (!target) continue;
        const name = target.getAttribute('aria-label') || Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE || (node instanceof HTMLElement && node.tagName === 'SPAN')).map((node) => node.textContent).join('').trim();
        if (name && settingsMatch(name, query)) searchResults.push({ name, category, target, panel });
      }
    }
  }
  $: suggestionResult = !!settingsQuery.trim() && suggestionsEnabled && settingsMatch('제보 제안 기능 요청 만들어주세요 suggestion feedback', settingsQuery);
  function openSuggestionResult() {
    if (!openSuggestions()) { suggestionSearchError = true; return; }
    settingsQuery = '';
    searchResults = [];
    suggestionSearchError = false;
  }
  async function openSearchResult(result: typeof searchResults[number]) {
    settingsQuery = '';
    searchResults = [];
    await tick();
    const parent = result.panel.parentElement?.closest('details');
    if (parent) parent.open = true;
    result.panel.open = true;
    await tick();
    const target = result.target.matches(':disabled') ? result.panel.querySelector<HTMLElement>('summary') : result.target;
    target?.focus();
    target?.scrollIntoView({ block: 'center' });
  }
</script>

<section id="settings-panel" hidden={view !== 'settings'} aria-labelledby="settings-title">
          <h2 id="settings-title">{$mainLocale === 'en' ? 'Settings' : '설정'}</h2>
          <label class="settings-search">{$mainLocale === 'en' ? 'Search settings' : '설정 검색'}<input type="search" aria-label={$mainLocale === 'en' ? 'Search settings' : '설정 검색'} value={settingsQuery} oninput={(event) => updateSettingsSearch(event.currentTarget.value)} maxlength="60" placeholder={$mainLocale === 'en' ? 'e.g. periods, allergies, backup' : '예: 교시, 알레르기, 백업'} /></label>
          {#if settingsQuery.trim()}
            {#if searchResults.length || suggestionResult}
              <ul class="settings-results" aria-label={$mainLocale === 'en' ? 'Settings search results' : '설정 검색 결과'}>{#each searchResults as result}<li><button type="button" onclick={() => openSearchResult(result)}><span>{result.name}</span><small>{result.category}</small></button></li>{/each}{#if suggestionResult}<li><button type="button" onclick={openSuggestionResult}><span>{$mainLocale === 'en' ? 'Suggest a feature' : '만들어주세요'}</span><small>{$mainLocale === 'en' ? 'Suggestions' : '제보'}</small></button></li>{/if}</ul>
              {#if suggestionSearchError}<p role="status">{$mainLocale === 'en' ? 'Suggestions are unavailable. Please try again shortly.' : '제안 기능을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'}</p>{/if}
            {:else}<p role="status">{$mainLocale === 'en' ? 'No matching settings.' : '일치하는 설정이 없어요.'}</p>{/if}
          {/if}
          <div class="settings-cards" bind:this={settingsContent} hidden={!!settingsQuery.trim()}>
            <details>
              <summary>{$mainLocale === 'en' ? 'Offline timetables' : '오프라인 시간표'}</summary>
              <button class="secondary-button" type="button" onclick={clearOffline}>
                {$mainLocale === 'en' ? 'Clear offline timetables' : '오프라인 시간표 지우기'}
              </button>
              {#if offlineClearState !== 'idle'}
                <p role="status">{offlineClearState === 'cleared'
                  ? ($mainLocale === 'en' ? 'Offline timetables cleared.' : '오프라인 시간표를 지웠어요.')
                  : ($mainLocale === 'en' ? 'Could not clear offline timetables.' : '오프라인 시간표를 지우지 못했어요.')}</p>
              {/if}
            </details>
          <details class="display-settings" hidden={!settingsMatch('개발자 연동 알림 API 위젯 developer integration notifications', settingsQuery)}>
            <summary><Icon name="link" /> {$mainLocale === 'en' ? 'Developer tools · Integrations' : '개발자용 · 연동'}</summary>
            <div class="display-settings-grid">
              <a class="notification-link" href="./webhooks.html"><Icon name="link" /> {$mainLocale === 'en' ? 'Manage timetable change notifications' : '시간표 변경 알림 관리'} <span aria-hidden="true">↗</span></a>
              <a class="notification-link" href="./api-docs.html"><Icon name="link" /> {$mainLocale === 'en' ? 'API documentation' : 'API 문서'} <span aria-hidden="true">↗</span></a>
              <a class="notification-link" href="./embed-builder.html"><Icon name="link" /> {$mainLocale === 'en' ? 'Create a timetable widget' : '시간표 위젯 만들기'} <span aria-hidden="true">↗</span></a>
            </div>
          </details>
          <details class="display-settings" hidden={!settingsMatch('일반 테마 애니메이션 general theme animations', settingsQuery)} bind:open={settingsOpen.general}>
            <summary><Icon name="settings" /> {$mainLocale === 'en' ? 'General settings' : '일반 설정'}</summary>
            <div class="display-settings-grid">
              <label>{$mainLocale === 'en' ? 'Theme' : '테마'}<select aria-label={$mainLocale === 'en' ? 'Theme' : '테마'} value={theme} onchange={(event) => setTheme(event.currentTarget.value)}><option value="light">{$mainLocale === 'en' ? 'Light' : '라이트 모드'}</option><option value="dark">{$mainLocale === 'en' ? 'Dark' : '다크 모드'}</option><option value="system">{$mainLocale === 'en' ? 'Use system setting' : '시스템 설정 따르기'}</option></select></label>
              <label class="display-toggle"><input type="checkbox" checked={animationsEnabled} onchange={(event) => setAnimationsEnabled(event.currentTarget.checked)} /> {$mainLocale === 'en' ? 'Enable animations' : '애니메이션 사용'}</label>
            </div>
          </details>
           {#if school}
             <details class="display-settings" hidden={!settingsMatch('시간표 표시 교사 날짜 변경 변동 배지 테두리 밀도 종료 요일 학급 timetable display teacher date changes badges borders density ended weekdays class', settingsQuery)} bind:open={settingsOpen.display}>
               <summary><Icon name="week" /> {$mainLocale === 'en' ? 'Timetable display settings' : '시간표 표시 설정'}</summary>
               <label class="display-toggle"><input type="checkbox" checked={useClassDisplay} disabled={classError} onchange={(event) => setClassDisplay(event.currentTarget.checked)} /> {$mainLocale === 'en' ? `Set Grade ${grade}, Class ${classroom} separately` : `${grade}학년 ${classroom}반만 따로 설정`}</label>
               <div class="display-settings-grid">
                 <label class="display-toggle"><input type="checkbox" checked={displaySettings.showTeachers} onchange={(event) => saveDisplaySettings({ ...displaySettings, showTeachers: event.currentTarget.checked })} /> {$mainLocale === 'en' ? 'Show teachers on the timetable' : '시간표에 교사 표시'}</label>
                  <label class="display-toggle"><input type="checkbox" checked={displaySettings.showDates} onchange={(event) => saveDisplaySettings({ ...displaySettings, showDates: event.currentTarget.checked })} /> {$mainLocale === 'en' ? 'Show dates in weekly timetable header' : '주간 시간표 머리글에 날짜 표시'}</label>
                  <label class="display-toggle"><input type="checkbox" checked={displaySettings.showChangeHighlights} onchange={(event) => saveDisplaySettings({ ...displaySettings, showChangeHighlights: event.currentTarget.checked })} /> {$mainLocale === 'en' ? 'Highlight changed lessons' : '변경된 수업 강조'}</label>
                  <label class="display-toggle"><input type="checkbox" checked={displaySettings.showChangeBadges} onchange={(event) => saveDisplaySettings({ ...displaySettings, showChangeBadges: event.currentTarget.checked })} /> {$mainLocale === 'en' ? 'Show change badges' : '변동 배지 표시'}</label>
                  <label class="display-toggle"><input type="checkbox" checked={displaySettings.showCellBorders} onchange={(event) => saveDisplaySettings({ ...displaySettings, showCellBorders: event.currentTarget.checked })} /> {$mainLocale === 'en' ? 'Show timetable cell borders' : '시간표 칸 테두리 표시'}</label>
                  <label>{$mainLocale === 'en' ? 'Timetable density' : '시간표 밀도'}
                    <select value={displaySettings.density} onchange={(event) => saveDisplaySettings({ ...displaySettings, density: event.currentTarget.value as DisplaySettings['density'] })}>
                      <option value="compact">{$mainLocale === 'en' ? 'Compact' : '압축'}</option><option value="normal">{$mainLocale === 'en' ? 'Normal' : '보통'}</option><option value="relaxed">{$mainLocale === 'en' ? 'Relaxed' : '넓게'}</option>
                    </select>
                  </label>
                 <label>{$mainLocale === 'en' ? 'Ended lessons' : '종료된 수업 표시'}
                   <select value={displaySettings.endedLessonMode} onchange={(event) => saveDisplaySettings({ ...displaySettings, endedLessonMode: event.currentTarget.value as DisplaySettings['endedLessonMode'] })}>
                     <option value="dim">{$mainLocale === 'en' ? 'Dim' : '흐리게 표시'}</option><option value="hide">{$mainLocale === 'en' ? 'Hide' : '숨기기'}</option><option value="normal">{$mainLocale === 'en' ? 'Show normally' : '그대로 표시'}</option>
                   </select>
                 </label>
                 <label class="display-toggle"><input type="checkbox" checked={displaySettings.dimOtherDays} onchange={(event) => saveDisplaySettings({ ...displaySettings, dimOtherDays: event.currentTarget.checked })} /> {$mainLocale === 'en' ? 'Dim other weekdays this week' : '이번 주 오늘 외 요일 흐리게 표시'}</label>
               </div>
               <p class="display-settings-hint">{useClassDisplay ? ($mainLocale === 'en' ? 'Applies only to the current class.' : '현재 학급에만 적용돼요.') : ($mainLocale === 'en' ? 'Applies to classes at this school without separate settings.' : '별도 설정이 없는 이 학교 학급에 적용돼요.')}</p>
             </details>
             <details class="display-settings" hidden={!settingsMatch('데이터 고급 과목 색상 별칭 교사 이름 상세 advanced subject color alias teacher name data', settingsQuery)} bind:open={settingsOpen.advanced}>
               <summary><Icon name="teacher" /> {$mainLocale === 'en' ? 'Subject and teacher details' : '과목·교사 상세 설정'}</summary>
               <p class="display-settings-hint">{useClassDisplay ? ($mainLocale === 'en' ? 'Applies only to the current class.' : '현재 학급에만 적용돼요.') : ($mainLocale === 'en' ? 'Applies to classes at this school without separate settings.' : '별도 설정이 없는 이 학교 학급에 적용돼요.')}</p>
               <div class="display-settings-grid">
                 <label>{$mainLocale === 'en' ? 'Subject colors' : '과목 색상'}<select aria-label={$mainLocale === 'en' ? 'Subject colors' : '과목 색상'} value={displaySettings.colorMode} onchange={(event) => setColorMode(event.currentTarget.value)}><option value="none">{$mainLocale === 'en' ? 'No color (default)' : '색상 없음 (기본)'}</option><option value="auto">{$mainLocale === 'en' ? 'Automatic colors' : '자동 색상'}</option><option value="custom">{$mainLocale === 'en' ? 'Choose colors' : '직접 선택'}</option></select></label>
                 {#if displaySettings.colorMode === 'custom'}
                   <button type="button" class="secondary-button display-reset" onclick={clearSubjectColors}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Reset subject colors' : '과목 색상 초기화'}</button>
                 {/if}
               </div>
               <details class="subject-settings">
                 <summary>{$mainLocale === 'en' ? 'Manage subject colors and display names' : '과목 색상·표시 이름 관리'}</summary>
                 <p class="display-settings-hint">{$mainLocale === 'en' ? 'Select “Choose colors” above to apply your colors.' : '과목 색상을 ‘직접 선택’으로 바꾸면 설정한 색상을 쓸 수 있어요.'}</p>
                 <label class="subject-search">{$mainLocale === 'en' ? 'Search subjects' : '과목 목록 검색'}<input type="search" aria-label={$mainLocale === 'en' ? 'Search subjects' : '과목 목록 검색'} bind:value={subjectQuery} placeholder={$mainLocale === 'en' ? 'Original or display name' : '원본 이름 또는 표시 이름'} /></label>
                 {#if visibleSubjects.length}
                   <ul class="subject-list" aria-label={$mainLocale === 'en' ? 'Subject colors and display names' : '과목 색상과 표시 이름 목록'}>
                     {#each visibleSubjects as subject (subject)}
                       <li><div class="subject-original"><strong>{subject}</strong>{#if !subjectNames.includes(subject)} <small>{$mainLocale === 'en' ? 'Saved subject' : '저장된 과목'}</small>{/if}</div>
                         <label class="subject-alias"><span class="sr-only">{subject} {$mainLocale === 'en' ? 'display name' : '표시 이름'}</span><input aria-label={`${subject} ${$mainLocale === 'en' ? 'display name' : '표시 이름'}`} type="text" value={displaySettings.subjectAliases[subject] || ''} maxlength="60" placeholder={$mainLocale === 'en' ? 'Keep original name' : '원본 이름 유지'} onchange={(event) => saveAlias('subject', subject, event.currentTarget.value)} /></label>
                         <label class="subject-color"><span class="sr-only">{subject} {$mainLocale === 'en' ? 'color' : '색상'}</span><input aria-label={`${subject} ${$mainLocale === 'en' ? 'color' : '색상'}`} type="color" value={displaySettings.subjectColors[subject] || '#425a75'} onchange={(event) => saveSubjectColor(subject, event.currentTarget.value)} /><small>{displaySettings.subjectColors[subject] || ($mainLocale === 'en' ? 'Not set' : '미설정')}</small></label>
                         <button class="text-button" type="button" aria-label={`${subject} ${$mainLocale === 'en' ? 'reset settings' : '설정 초기화'}`} disabled={!displaySettings.subjectAliases[subject] && !displaySettings.subjectColors[subject]} onclick={() => resetSubject(subject)}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Reset' : '초기화'}</button>
                       </li>
                     {/each}
                   </ul>
                 {:else}<p class="display-settings-hint">{managedSubjects.length ? ($mainLocale === 'en' ? 'No matching subjects.' : '일치하는 과목이 없어요.') : ($mainLocale === 'en' ? 'No subjects are listed on the timetable.' : '시간표에 등록된 과목이 없어요.')}</p>{/if}
               </details>
               <details class="teacher-alias-settings">
                 <summary>{$mainLocale === 'en' ? 'Manage teacher display names' : '교사 표시 이름 관리'}</summary>
                 <p class="display-settings-hint">{$mainLocale === 'en' ? 'A nickname applies to teachers listed under the same name.' : '같은 이름으로 등록된 교사에게는 같은 별칭이 적용돼요.'}</p>
                 <label class="teacher-alias-search">{$mainLocale === 'en' ? 'Search teachers' : '교사 목록 검색'}<input type="search" aria-label={$mainLocale === 'en' ? 'Search teachers' : '교사 목록 검색'} bind:value={teacherAliasQuery} placeholder={$mainLocale === 'en' ? 'Original or display name' : '원본 이름 또는 표시 이름'} /></label>
                 {#if visibleAliasTeachers.length}
                   <ul class="teacher-alias-list" aria-label={$mainLocale === 'en' ? 'Teacher display names' : '교사 표시 이름 목록'}>
                     {#each visibleAliasTeachers as teacher (teacher)}
                       <li><div><strong>{teacher}</strong>{#if displaySettings.teacherAliases[teacher]} <small>{$mainLocale === 'en' ? 'Changed' : '변경됨'}</small>{/if}{#if !teacherNames.includes(teacher)} <small>{$mainLocale === 'en' ? 'Saved name' : '저장된 이름'}</small>{/if}</div>
                         <label><span class="sr-only">{teacher} {$mainLocale === 'en' ? 'display name' : '표시 이름'}</span><input aria-label={`${teacher} ${$mainLocale === 'en' ? 'display name' : '표시 이름'}`} type="text" value={displaySettings.teacherAliases[teacher] || ''} maxlength="60" placeholder={$mainLocale === 'en' ? 'Keep original name' : '원본 이름 유지'} onchange={(event) => saveAlias('teacher', teacher, event.currentTarget.value)} /></label>
                         <button class="text-button" type="button" aria-label={`${teacher} ${$mainLocale === 'en' ? 'reset display name' : '표시 이름 초기화'}`} disabled={!displaySettings.teacherAliases[teacher]} onclick={() => saveAlias('teacher', teacher, '')}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Reset' : '초기화'}</button>
                       </li>
                     {/each}
                   </ul>
                 {:else}<p class="display-settings-hint">{aliasTeachers.length ? ($mainLocale === 'en' ? 'No matching teachers.' : '일치하는 교사가 없어요.') : ($mainLocale === 'en' ? 'No teachers are listed on the timetable.' : '시간표에 등록된 교사 이름이 없어요.')}</p>{/if}
               </details>
               <div class="display-settings-grid" aria-label={$mainLocale === 'en' ? 'Common teacher name rules' : '교사 이름 공통 규칙'}>
                 <label>{$mainLocale === 'en' ? 'Add before every teacher name' : '모든 교사 이름 앞에 추가'}
                   <input type="text" aria-label={$mainLocale === 'en' ? 'Text before every teacher name' : '모든 교사 이름 앞에 추가'} value={displaySettings.teacherPrefix} maxlength="30" placeholder={$mainLocale === 'en' ? 'e.g. Mr. ' : '예: 선생님 '} oninput={(event) => saveDisplaySettings({ ...displaySettings, teacherPrefix: event.currentTarget.value })} />
                 </label>
                 <label>{$mainLocale === 'en' ? 'Add after every teacher name' : '모든 교사 이름 뒤에 추가'}
                   <input type="text" aria-label={$mainLocale === 'en' ? 'Text after every teacher name' : '모든 교사 이름 뒤에 추가'} value={displaySettings.teacherSuffix} maxlength="30" placeholder={$mainLocale === 'en' ? 'e.g. (Teacher)' : '예: T'} oninput={(event) => saveDisplaySettings({ ...displaySettings, teacherSuffix: event.currentTarget.value })} />
                 </label>
               </div>
             </details>
             <details class="lesson-time-settings" hidden={!settingsMatch('학교 교시 시각 시간 시작 종료 school period time start end', settingsQuery)} bind:open={settingsOpen.times}>
               <summary><Icon name="school" /> {$mainLocale === 'en' ? 'School period times' : '학교 교시 시각 설정'}</summary>
               <p class="display-settings-hint">{$mainLocale === 'en' ? 'Settings are saved in this browser for this school. You can set end times yourself.' : '설정은 이 브라우저의 해당 학교에 저장돼요. 종료 시각은 직접 설정할 수 있어요.'}</p>
               <label class="display-settings-hint"><input type="checkbox" checked={sourceLessonAutoEnabled} onchange={(event) => { if (!setSourceLessonAuto(event.currentTarget.checked)) event.currentTarget.checked = sourceLessonAutoEnabled; }} /> {$mainLocale === 'en' ? 'Automatically apply source start times' : '원본 시작 시각 자동 적용'}</label>
               {#if sourceLessonStarts && Object.keys(sourceLessonStarts).length}
                 <div class="lesson-preview" aria-label={$mainLocale === 'en' ? 'Source period start times' : '원본 교시 시작 시각'}>
                   <strong>{$mainLocale === 'en' ? 'Source start times' : '원본 시작 시각'}</strong>
                   <p>{$mainLocale === 'en' ? 'Start times from the school timetable.' : '학교 시간표에서 가져온 시작 시각이에요.'}</p>
                   <ol>{#each lessonTimePeriods.filter((period) => sourceLessonStarts?.[String(period)]) as period}<li>{$mainLocale === 'en' ? `Period ${period}` : `${period}교시`} {sourceLessonStarts[String(period)]}</li>{/each}</ol>
                 </div>
               {/if}
               <div class="lesson-rule-grid">
                 <label>{$mainLocale === 'en' ? 'Period 1 start time' : '1교시 시작 시각'}<input type="time" aria-label={$mainLocale === 'en' ? 'Period 1 start time' : '1교시 시작 시각'} bind:value={ruleStart} onchange={(event) => { ruleStart = event.currentTarget.value; saveRuleDraft(); }} /></label>
                 <label>{$mainLocale === 'en' ? 'Class duration (minutes)' : '수업 시간 (분)'}<input type="number" aria-label={$mainLocale === 'en' ? 'Class duration in minutes' : '수업 시간 (분)'} min="1" max="1440" step="1" value={ruleDuration} oninput={(event) => ruleDuration = event.currentTarget.value} onchange={saveRuleDraft} /></label>
                 <label>{$mainLocale === 'en' ? 'Default break (minutes)' : '기본 쉬는 시간 (분)'}<input type="number" aria-label={$mainLocale === 'en' ? 'Default break in minutes' : '기본 쉬는 시간 (분)'} min="0" max="1440" step="1" value={ruleBreak} oninput={(event) => ruleBreak = event.currentTarget.value} onchange={saveRuleDraft} /></label>
                 <label>{$mainLocale === 'en' ? 'Lunch starts after' : '점심시간 시작'}<select aria-label={$mainLocale === 'en' ? 'Lunch starts after' : '점심시간 시작'} bind:value={ruleLunchAfter} onchange={(event) => { ruleLunchAfter = event.currentTarget.value; saveRuleDraft(); }}><option value="">{$mainLocale === 'en' ? 'No lunch break' : '점심시간 없음'}</option>{#each lessonTimePeriods.slice(0, -1) as period}<option value={String(period)}>{$mainLocale === 'en' ? `After period ${period}` : `${period}교시 후`}</option>{/each}</select></label>
                 {#if ruleLunchAfter}<label>{$mainLocale === 'en' ? 'Lunch duration (minutes)' : '점심시간 길이 (분)'}<input type="number" aria-label={$mainLocale === 'en' ? 'Lunch duration in minutes' : '점심시간 길이 (분)'} min="0" max="1440" step="1" value={ruleLunch} oninput={(event) => ruleLunch = event.currentTarget.value} onchange={saveRuleDraft} /></label>{/if}
               </div>
               {#if rulePreview}
                 <div class="lesson-preview" aria-label={$mainLocale === 'en' ? 'Calculated period time preview' : '계산된 교시 시각 미리보기'}>
                   <strong>{$mainLocale === 'en' ? 'Calculation preview' : '계산 미리보기'}</strong>
                   <p>{$mainLocale === 'en' ? 'Apply the calculated times, then save.' : '계산값을 적용한 후 저장해 주세요.'}</p>
                   <ol>{#each lessonTimePeriods as period}<li>{$mainLocale === 'en' ? `Period ${period}` : `${period}교시`} {rulePreview[period].start}–{rulePreview[period].end}</li>{/each}</ol>
                   <button class="secondary-button" type="button" onclick={() => { if (rulePreview) { timeError = null; applyLessonTimeRules(rulePreview); } }}><Icon name="save" /> {$mainLocale === 'en' ? 'Apply calculated times to fields' : '계산값 입력란에 적용'}</button>
                 </div>
               {:else if ruleStart || ruleDuration || ruleBreak || ruleLunchAfter || ruleLunch}
                 <p class="state-inline" role="status">{$mainLocale === 'en' ? 'Enter a start time and class/break durations, then check the selected lunch break and daily schedule.' : '시작 시각과 수업·쉬는 시간을 입력하고, 선택한 점심시간과 하루 범위를 확인해 주세요.'}</p>
               {/if}
               <details class="lesson-time-detail" bind:open={lessonDetailsOpen}>
                 <summary>{$mainLocale === 'en' ? 'Set times manually' : '상세 시간 설정하기'}</summary>
                 <p class="display-settings-hint">{$mainLocale === 'en' ? 'Apply the calculated times and save to use them. Backups include saved period times only.' : '계산 결과를 적용한 후 저장해 주세요. 백업에는 저장된 교시 시각만 담겨요.'}</p>
               <div class="lesson-time-grid">
                 {#each lessonTimePeriods as period}
                   <div class="lesson-time-row">
                     <strong>{$mainLocale === 'en' ? `Period ${period}` : `${period}교시`}</strong>
                     <label>{$mainLocale === 'en' ? 'Start' : '시작'} <input type="time" aria-label={$mainLocale === 'en' ? `Period ${period} start time` : `${period}교시 시작`} aria-invalid={timeError?.day === 0 && timeError.period === period} aria-describedby={timeError?.day === 0 && timeError.period === period ? 'lesson-time-error' : undefined} value={lessonTimeDrafts[period]?.start ?? ''} oninput={(event) => { timeError = null; editLessonTime(period, 'start', event.currentTarget.value); }} /></label>
                     <label>{$mainLocale === 'en' ? 'End' : '종료'} <input type="time" aria-label={$mainLocale === 'en' ? `Period ${period} end time` : `${period}교시 종료`} aria-invalid={timeError?.day === 0 && timeError.period === period} aria-describedby={timeError?.day === 0 && timeError.period === period ? 'lesson-time-error' : undefined} value={lessonTimeDrafts[period]?.end ?? ''} oninput={(event) => { timeError = null; editLessonTime(period, 'end', event.currentTarget.value); }} /></label>
                     {#if sourceLessonStarts?.[String(period)] && lessonTimeDrafts[period]?.start !== sourceLessonStarts[String(period)]}<button class="text-button lesson-time-revert" type="button" aria-label={$mainLocale === 'en' ? `Restore period ${period} source start time` : `${period}교시 원본 시작 시각으로 되돌리기`} onclick={() => { timeError = null; useSourceStart(period); }}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Use source start time' : '원본 시작 시각 사용'}</button>{/if}
                     {#if timeError?.day === 0 && timeError.period === period}<p id="lesson-time-error" class="lesson-validation" role="alert">{localizeStatus(timeError.message, $mainLocale)}</p>{/if}
                     {#if rulePreview}<button class="text-button lesson-time-revert" type="button" aria-label={$mainLocale === 'en' ? `Restore calculated times for period ${period}` : `${period}교시 계산값으로 되돌리기`} onclick={() => { if (rulePreview) { timeError = null; editLessonTime(period, 'start', rulePreview[period].start); editLessonTime(period, 'end', rulePreview[period].end); } }}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Restore calculated times' : '계산값 복귀'}</button>{/if}
                   </div>
                 {/each}
               </div>
               </details>
               <details class="lesson-time-detail" bind:open={weekdayDetailsOpen}>
                 <summary>{$mainLocale === 'en' ? 'Weekday-specific times' : '요일별 예외 시각'}</summary>
                 <p class="display-settings-hint">{$mainLocale === 'en' ? 'Only periods with weekday-specific times override the common times. Enter both start and end times, or restore the common times.' : '요일별로 입력한 교시만 공통 시각보다 우선합니다. 시작·종료를 모두 입력하거나 공통 시각으로 되돌리세요.'}</p>
                 <label>{$mainLocale === 'en' ? 'Select weekday' : '요일 선택'} <select aria-label={$mainLocale === 'en' ? 'Select weekday' : '요일 선택'} bind:value={weekdaySelection}><option value={1}>{$mainLocale === 'en' ? 'Monday' : '월요일'}</option><option value={2}>{$mainLocale === 'en' ? 'Tuesday' : '화요일'}</option><option value={3}>{$mainLocale === 'en' ? 'Wednesday' : '수요일'}</option><option value={4}>{$mainLocale === 'en' ? 'Thursday' : '목요일'}</option><option value={5}>{$mainLocale === 'en' ? 'Friday' : '금요일'}</option><option value={6}>{$mainLocale === 'en' ? 'Saturday' : '토요일'}</option><option value={7}>{$mainLocale === 'en' ? 'Sunday' : '일요일'}</option></select></label>
                 <div class="lesson-time-grid">{#each lessonTimePeriods as period}
                   <div class="lesson-time-row">
                     <strong>{$mainLocale === 'en' ? `Period ${period}` : `${period}교시`}</strong>
                     <label>{$mainLocale === 'en' ? 'Start' : '시작'} <input type="time" aria-label={$mainLocale === 'en' ? `Weekday period ${period} start time` : `요일별 ${period}교시 시작`} aria-invalid={timeError?.day === weekdaySelection && timeError.period === period} aria-describedby={timeError?.day === weekdaySelection && timeError.period === period ? 'lesson-time-error' : undefined} value={weekdayTimeDrafts[weekdaySelection]?.[period]?.start ?? ''} oninput={(event) => { timeError = null; editWeekdayTime(weekdaySelection, period, 'start', event.currentTarget.value); }} /></label>
                     <label>{$mainLocale === 'en' ? 'End' : '종료'} <input type="time" aria-label={$mainLocale === 'en' ? `Weekday period ${period} end time` : `요일별 ${period}교시 종료`} aria-invalid={timeError?.day === weekdaySelection && timeError.period === period} aria-describedby={timeError?.day === weekdaySelection && timeError.period === period ? 'lesson-time-error' : undefined} value={weekdayTimeDrafts[weekdaySelection]?.[period]?.end ?? ''} oninput={(event) => { timeError = null; editWeekdayTime(weekdaySelection, period, 'end', event.currentTarget.value); }} /></label>
                     {#if timeError?.day === weekdaySelection && timeError.period === period}<p id="lesson-time-error" class="lesson-validation" role="alert">{localizeStatus(timeError.message, $mainLocale)}</p>{/if}
                     {#if weekdayTimeDrafts[weekdaySelection]?.[period]}<button class="text-button lesson-time-revert" type="button" aria-label={$mainLocale === 'en' ? `Restore common times for weekday period ${period}` : `요일별 ${period}교시 공통 시각으로 되돌리기`} onclick={() => { timeError = null; clearWeekdayTime(weekdaySelection, period); }}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Use common times' : '공통 시각 사용'}</button>{/if}
                   </div>
                 {/each}</div>
               </details>
               <p class="display-settings-hint">{$mainLocale === 'en' ? 'Resetting times clears saved default period times and weekday overrides. Calculation inputs above are kept.' : '시각 초기화는 저장된 기본 교시 시각과 요일별 예외를 지워요. 위의 계산 입력값은 유지돼요.'}</p>
               <div class="lesson-time-actions"><button class="secondary-button" type="button" aria-label={$mainLocale === 'en' ? 'Save times' : '시각 저장'} onclick={(event) => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); event.currentTarget.focus(); submitLessonTimes(); }}><Icon name="save" /> {$mainLocale === 'en' ? 'Save times' : '시각 저장'}</button><button class="secondary-button" type="button" aria-label={$mainLocale === 'en' ? 'Reset times' : '시각 초기화'} onclick={() => { timeError = null; clearLessonTimes(); }}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Reset times' : '시각 초기화'}</button></div>
               {#if lessonTimeState}<p class="state-inline" role="status">{localizeStatus(lessonTimeState, $mainLocale)}</p>{/if}
             </details>
             <details class="settings-backup" hidden={!settingsMatch('설정 백업 복원 파일 저장 가져오기 내보내기 초기화 backup restore import export', settingsQuery)} bind:open={settingsOpen.backup}>
               <summary><Icon name="share" /> {$mainLocale === 'en' ? 'Settings backup and restore' : '설정 백업·복원'}</summary>
               <p class="display-settings-hint">{$mainLocale === 'en' ? 'School files save default display settings and period times. Class files save display settings for that class. Neither file includes meal allergy settings.' : '학교 파일에는 기본 표시 설정과 교시 시각을, 학급 파일에는 해당 학급의 표시 설정을 저장해요. 두 파일 모두 급식 알레르기 설정은 포함하지 않아요.'}</p>
               {#if !useClassDisplay}<p class="display-settings-hint">{$mainLocale === 'en' ? `To save a class settings file, enable “Set Grade ${grade}, Class ${classroom} separately” in Timetable display settings.` : `학급 설정 파일을 저장하려면 시간표 표시 설정에서 ‘${grade}학년 ${classroom}반만 따로 설정’을 켜 주세요.`}</p>{/if}
               <div class="lesson-time-actions">
                 <button class="secondary-button" type="button" aria-label={$mainLocale === 'en' ? 'Save school settings file' : '학교 설정 파일 저장'} onclick={() => downloadSettingsBackup()}><Icon name="save" /> {$mainLocale === 'en' ? 'Save school settings file' : '학교 설정 파일 저장'}</button>
                 {#if useClassDisplay}<button class="secondary-button" type="button" aria-label={$mainLocale === 'en' ? 'Save class settings file' : '학급 설정 파일 저장'} disabled={classError} onclick={() => downloadSettingsBackup(true)}><Icon name="save" /> {$mainLocale === 'en' ? 'Save class settings file' : '학급 설정 파일 저장'}</button>{/if}
                 <label class="settings-import"><Icon name="share" /> {$mainLocale === 'en' ? 'Import settings file' : '설정 파일 불러오기'} <input type="file" accept=".json,application/json" aria-label={$mainLocale === 'en' ? 'Import Opencigan settings JSON file' : 'Opencigan 설정 JSON 파일 불러오기'} onchange={importSettingsFile} /></label>
                 <button class="secondary-button" type="button" aria-label={$mainLocale === 'en' ? (useClassDisplay ? 'Apply school defaults to this class' : 'Reset school display settings') : (useClassDisplay ? '이 학급에 학교 기본 설정 적용' : '학교 표시 설정 초기화')} onclick={resetDisplaySettings}><Icon name="refresh" /> {useClassDisplay ? ($mainLocale === 'en' ? 'Apply school defaults to this class' : '이 학급에 학교 기본 설정 적용') : ($mainLocale === 'en' ? 'Reset school display settings' : '학교 표시 설정 초기화')}</button>
               </div>
               {#if settingsBackupState}<p class="state-inline" role="status">{localizeStatus(settingsBackupState, $mainLocale)}</p>{/if}
               {#if import.meta.env.VITE_CLOUD_SETTINGS_ENABLED !== '0' && school}<CloudSettings schoolName={school.name} schoolId={school.id} scope={`${grade}:${classroom}:${classError}`} getBackup={cloudSettingsBackup} validateBackup={validateCloudSettingsBackup} applyBackup={applyCloudSettingsBackup} />{/if}
             </details>
           {/if}
          {#if !school}<p class="display-settings-hint">{$mainLocale === 'en' ? 'Choose a school to change timetable settings.' : '학교를 선택하면 시간표 설정을 바꿀 수 있어요.'}</p>{/if}
             <details class="meal-preferences" hidden={!settingsMatch('급식 보기 식사 조식 중식 석식 알레르기 번호 meals breakfast lunch dinner allergy number', settingsQuery)} bind:open={settingsOpen.meals}>
               <summary><Icon name="today" /> {$mainLocale === 'en' ? 'Meal settings' : '급식 설정'}</summary>
               <div class="meal-preference-options" aria-label={$mainLocale === 'en' ? 'Meals to show' : '표시할 식사'}><span>{$mainLocale === 'en' ? 'Meals to show' : '표시할 식사'}</span>{#each mealTypes as type}<label><input type="checkbox" aria-label={$mainLocale === 'en' ? `Show ${mealTypeLabel(type, $mainLocale)}` : undefined} checked={enabledMealTypes.includes(type)} disabled={enabledMealTypes.length === 1 && enabledMealTypes.includes(type)} onchange={(event) => toggleMealType(type, event.currentTarget.checked)} />{mealTypeLabel(type, $mainLocale)}</label>{/each}</div>
               <label class="meal-number-toggle"><input type="checkbox" aria-label={$mainLocale === 'en' ? 'Show allergen numbers on menu items' : undefined} checked={showAllergenNumbers} onchange={(event) => setAllergenNumbersVisible(event.currentTarget.checked)} />{$mainLocale === 'en' ? 'Show allergen numbers on menu items' : '메뉴의 알레르기 번호 표시'}</label>
               <p>{$mainLocale === 'en' ? 'Daily/weekly views and display settings are saved in this browser. Allergen warnings are always shown.' : '하루·주간 보기와 표시 설정은 이 브라우저에 저장돼요. 주의 알레르기 경고는 항상 표시됩니다.'}</p>
               <details class="allergy-settings" bind:open={settingsOpen.allergies}><summary>{$mainLocale === 'en' ? 'Manage allergies' : '알레르기 관리'} {allergySelection.length ? ($mainLocale === 'en' ? `(${allergySelection.length} selected)` : `(${allergySelection.length}개 선택)`) : ''}</summary><label class="meal-filter-setting">{$mainLocale === 'en' ? 'Menu display mode' : '메뉴 표시 방식'}<select aria-label={$mainLocale === 'en' ? 'Menu display mode' : '메뉴 표시 방식'} bind:this={allergyFilterControl} value={mealAllergyFilter} onchange={(event) => setMealAllergyFilter(event.currentTarget.value)}><option value="all">{$mainLocale === 'en' ? 'All menu items' : '모든 메뉴'}</option><option value="marked">{$mainLocale === 'en' ? 'Items with selected allergens' : '선택 알레르기 표시 메뉴'}</option><option value="unmarked">{$mainLocale === 'en' ? 'Items without selected allergens' : '선택 알레르기 미표시 메뉴'}</option></select></label><div class="allergy-grid" aria-label={$mainLocale === 'en' ? 'Allergens' : '알레르기 항목'}>{#each allergens as name, index}<label><input type="checkbox" aria-label={$mainLocale === 'en' ? `${index + 1}. ${allergensEn[index]}` : undefined} checked={allergySelection.includes(index + 1)} onchange={(event) => toggleAllergy(index + 1, event.currentTarget.checked)} /><span>{index + 1}. {$mainLocale === 'en' ? allergensEn[index] : name}</span></label>{/each}</div><p>{$mainLocale === 'en' ? 'Selections are saved in this browser.' : '선택 항목은 이 브라우저에 저장돼요.'}</p></details>
             </details>
          </div>
          {#if hasPersonalData}
            <div class="personal-export"><p>{$mainLocale === 'en' ? 'Previous personal timetable and schedule data remains in this browser. The file includes personal data for all schools and classes, so store it carefully.' : '이 브라우저에 이전 개인 시간표·일정 데이터가 남아 있어요. 파일에는 모든 학교·학급의 개인 데이터가 포함되므로 보관에 주의해 주세요.'}</p><button class="secondary-button" type="button" aria-label={$mainLocale === 'en' ? 'Export existing personal data' : '기존 개인 데이터 내보내기'} onclick={exportPersonalData}><Icon name="share" /> {$mainLocale === 'en' ? 'Export existing personal data' : '기존 개인 데이터 내보내기'}</button>{#if personalExportState}<p role="status">{localizeStatus(personalExportState, $mainLocale)}</p>{/if}</div>
          {/if}
          <BuildInfo />
        </section>

<style>
.settings-search{display:grid;gap:5px;margin:0 0 12px;font-size:13px;color:var(--muted)}
.notification-link,.notification-link:visited{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:48px;margin:0 0 12px;padding:10px 14px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:14px;font-weight:650;line-height:1.4;text-decoration:none}.notification-link:hover{background:var(--soft);border-color:var(--ink)}.notification-link:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.personal-export{margin:16px 0;color:var(--muted);font-size:12px;line-height:1.6}.personal-export button{min-height:44px}
.settings-search input{min-height:44px;max-width:100%;width:100%;border:1px solid var(--line);padding:8px;background:var(--surface);color:var(--ink)}
.settings-results{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
.settings-results button{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;min-height:44px;padding:10px 8px;border:0;border-bottom:1px solid var(--line);background:var(--surface);color:var(--ink);text-align:left;cursor:pointer;transition:background-color var(--motion-duration) var(--motion-easing)}
.settings-results button:hover{background:var(--soft)}.settings-results small{color:var(--muted);text-align:right;font-size:12px}
@media(max-width:700px){.settings-search input{font-size:16px}}
.display-settings{margin:0 0 14px;border:1px solid var(--line);padding:0 14px}
.display-settings summary{min-height:44px;align-content:center;cursor:pointer;font-size:14px;font-weight:650}
.display-settings-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:12px;padding:12px 0}
.display-settings-grid label{display:grid;gap:5px;align-content:start;font-size:13px;color:var(--muted)}
.display-settings-grid input:not([type="checkbox"]),.display-settings-grid select{width:100%;min-height:44px;background:var(--surface);color:var(--ink);border:1px solid var(--line);padding:8px;font:inherit;font-size:14px}
.display-settings-grid .display-toggle{display:flex;align-items:center;gap:9px;min-height:44px;cursor:pointer}
.display-settings-grid .display-reset{align-self:end;min-height:44px}
.settings-backup{margin:0 0 14px;padding:0 14px 14px;border:1px solid var(--line)}
.settings-backup summary{min-height:44px;align-content:center;cursor:pointer;font-size:14px;font-weight:650}
.settings-backup .lesson-time-actions{margin-top:0}
.settings-import{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;max-width:100%;min-height:44px;font-size:14px;color:var(--ink)}
.settings-import input{max-width:100%;min-width:0;font-size:13px}
.settings-backup .state-inline{margin-top:10px}
.lesson-time-settings{margin:0 0 14px;padding:0 14px 14px;border:1px solid var(--line)}.lesson-time-settings summary{min-height:44px;align-content:center;cursor:pointer;font-size:14px;font-weight:650}.lesson-time-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.lesson-time-row{display:grid;grid-template-columns:50px repeat(2,minmax(0,1fr));gap:8px;align-items:center;min-width:0;font-size:13px}.lesson-time-row>strong{font-size:13px;white-space:nowrap}.lesson-time-row label{display:grid;gap:4px;min-width:0;color:var(--muted)}.lesson-time-row input{min-width:0;width:100%;min-height:44px;padding:7px 8px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:16px}.lesson-time-actions{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 0}.lesson-time-settings .state-inline{margin-top:10px}
.lesson-rule-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:10px;margin:12px 0}.lesson-rule-grid label{display:grid;gap:4px;min-width:0;font-size:13px;color:var(--muted)}.lesson-rule-grid input,.lesson-rule-grid select{width:100%;min-width:0;min-height:44px;padding:7px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:16px}.lesson-preview{margin:12px 0;padding:12px;border:1px solid var(--line)}.lesson-preview p{color:var(--muted);font-size:13px}.lesson-preview ol{display:flex;flex-wrap:wrap;gap:6px 18px;list-style:none;padding:0;font-size:13px}
.lesson-time-detail{margin-top:12px;border-top:1px solid var(--line)}.lesson-time-revert{grid-column:2 / -1;justify-self:start;min-height:44px}
.lesson-validation{grid-column:1 / -1;margin:0;color:var(--ink);font-size:13px}
@media(max-width:700px){.lesson-time-grid{grid-template-columns:1fr}.lesson-time-row{grid-template-columns:50px repeat(2,minmax(0,1fr))}}
@media(max-width:700px){.display-settings-grid input:not([type="checkbox"]),.display-settings-grid select{font-size:16px}}
.allergy-settings{border-top:1px solid var(--line);margin:0 0 12px}
.meal-preferences{border:1px solid var(--line);margin:0 0 12px;padding:0 14px}
.meal-preferences summary{cursor:pointer;font-size:14px;font-weight:700;min-height:44px;align-content:center}
.meal-preference-options{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:8px 0 12px}
.meal-preference-options>span{font-size:13px;color:var(--muted);margin-right:4px}
.meal-preference-options label,.meal-number-toggle{display:inline-flex;align-items:center;min-height:44px;gap:8px;font-size:14px;cursor:pointer}
.meal-preferences input{width:18px;height:18px;accent-color:var(--ink)}
.meal-preferences p{font-size:12px;line-height:1.6;color:var(--muted);margin:4px 0 12px}
.allergy-settings summary{cursor:pointer;font-size:14px;font-weight:700;min-height:44px;align-content:center}
.allergy-settings summary:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.meal-filter-setting{display:grid;gap:5px;margin:8px 0;font-size:13px}.meal-filter-setting select{width:100%;min-height:44px;padding:8px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:16px}
.allergy-settings p{font-size:12px;line-height:1.6;color:var(--muted);margin:12px 0}
.allergy-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;margin-top:10px}
.allergy-grid label{display:flex;align-items:center;gap:8px;min-height:38px;font-size:14px;cursor:pointer}
.allergy-grid input{width:18px;height:18px;accent-color:var(--ink)}
.settings-cards>details{box-sizing:border-box;min-width:0;margin:0 0 12px;padding:0 14px;border:1px solid var(--line)}
.settings-cards>details[open]{padding-bottom:14px}
.settings-cards>details>summary{min-height:48px;align-content:center;cursor:pointer;font-size:14px;line-height:1.4;font-weight:650}
.settings-cards summary:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.settings-cards .display-toggle{display:flex;align-items:center;gap:9px;min-height:44px}
.subject-settings{border-top:1px solid var(--line)}.subject-settings summary{cursor:pointer;min-height:44px;align-content:center;font-weight:650;font-size:14px}.subject-search{display:grid;gap:4px;font-size:13px}.subject-alias{min-width:0}.subject-search input,.subject-alias input{box-sizing:border-box;min-width:0;width:100%;min-height:44px;border:1px solid var(--line);background:var(--surface);color:var(--ink);padding:8px;font:inherit}.subject-list{list-style:none;margin:12px 0;padding:0;max-height:420px;overflow:auto}.subject-list li{display:grid;grid-template-columns:minmax(70px,1fr) minmax(100px,2fr) auto auto;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)}.subject-original{min-width:0;overflow-wrap:anywhere}.subject-original small{display:block;color:var(--muted);font-size:12px}.subject-color{display:flex;align-items:center;gap:4px}.subject-color input{box-sizing:border-box;width:44px;height:44px;padding:3px;border:1px solid var(--line);background:var(--surface);cursor:pointer}.subject-color small{color:var(--muted);font-size:11px}.subject-list button{min-height:44px}
@media(max-width:500px){.subject-list li{grid-template-columns:minmax(0,1fr) auto auto}.subject-alias{grid-column:1 / -1;grid-row:2}.subject-search input,.subject-alias input{font-size:16px}}
.teacher-alias-settings{border-top:1px solid var(--line)}.teacher-alias-settings summary{cursor:pointer;min-height:44px;align-content:center;font-weight:650;font-size:14px}.teacher-alias-search{display:grid;gap:4px;font-size:13px}.teacher-alias-settings input{min-width:0;width:100%;min-height:44px;border:1px solid var(--line);background:var(--surface);color:var(--ink);padding:8px;font:inherit}.teacher-alias-list{list-style:none;margin:12px 0;padding:0;max-height:360px;overflow:auto}.teacher-alias-list li{display:grid;grid-template-columns:minmax(70px,1fr) minmax(100px,2fr) auto;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)}.teacher-alias-list li>div{min-width:0;overflow-wrap:anywhere}.teacher-alias-list small{display:block;color:var(--muted);font-size:12px}.teacher-alias-list button{min-height:44px}
@media(max-width:700px){.allergy-grid label{min-height:44px}}
</style>
