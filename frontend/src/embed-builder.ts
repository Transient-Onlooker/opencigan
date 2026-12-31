import './embed.css';
import './standalone-theme';
import { searchSchools, getTimetable, type School, type TimetableRecord } from './api';
import { addDays, currentKoreaDate, monday } from './date';
import { readLocale, saveLocale, type Locale } from './locale';

export function sanitizeDimension(val: string, fallback: string): string {
  const trimmed = val.trim();
  if (/^[1-9][0-9]{0,3}px$/.test(trimmed)) return trimmed;
  if (/^(?:[1-9][0-9]?|100)%$/.test(trimmed)) return trimmed;
  if (/^[1-9][0-9]{1,3}$/.test(trimmed)) return trimmed + 'px';
  return fallback;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildEmbedUrl(
  baseUrl: string,
  school: School,
  grade: number,
  classroom: number,
  week: 'current' | 'next' = 'current',
  theme: 'auto' | 'light' | 'dark' = 'auto',
  language: 'ko' | 'en' = 'ko'
): string {
  const url = new URL(baseUrl);
  url.search = '';
  const params = new URLSearchParams();
  params.set('school', school.id);
  params.set('name', school.name);
  params.set('region', school.region);
  params.set('grade', String(grade));
  params.set('class', String(classroom));
  if (week !== 'current') params.set('week', week);
  if (theme !== 'auto') params.set('theme', theme);
  if (language === 'en') params.set('lang', language);
  url.hash = params.toString();
  return url.href;
}

export function buildIframeSnippet(
  embedUrl: string,
  title: string,
  width: string = '100%',
  height: string = '380'
): string {
  const cleanWidth = sanitizeDimension(width, '100%');
  const cleanHeight = sanitizeDimension(height, '380px');
  const escapedTitle = escapeHtml(title);
  const escapedUrl = escapeHtml(embedUrl);
  return '<iframe src="' + escapedUrl + '" width="' + cleanWidth + '" height="' + cleanHeight + '" frameborder="0" loading="lazy" title="' + escapedTitle + '" style="border:1px solid #d4d4d4;border-radius:0"></iframe>';
}

export function extractAvailableClasses(records: TimetableRecord[], grade: number): number[] {
  const classesSet = new Set<number>();
  for (const r of records) {
    if (Number(r.grade) === grade) {
      const c = Number(r.class);
      if (Number.isInteger(c) && c > 0) classesSet.add(c);
    }
  }
  return Array.from(classesSet).sort((a, b) => a - b);
}

let selectedSchool: School | null = null;
let cachedRecords: TimetableRecord[] = [];
let searchController: AbortController | null = null;
let timetableController: AbortController | null = null;
let searchGeneration = 0;
let schoolGeneration = 0;
let pageLocale: Locale = 'ko';
const text = (ko: string, en: string) => pageLocale === 'en' ? en : ko;

function updatePageLanguage() {
  document.documentElement.lang = pageLocale;
  document.title = text('시간표 위젯 생성기 (Embed Builder) · Opencigan', 'Timetable embed builder · Opencigan');
  const translations: [string, string, string][] = [
    ['.builder-header a', '← Opencigan으로 돌아가기', '← Back to Opencigan'],
    ['.builder-header h1', '시간표 위젯 생성기 (Embed Builder)', 'Timetable embed builder'],
    ['.builder-header p', '홈페이지, 노션, 블로그 등에 삽입할 수 있는 컴팩트한 읽기 전용 iframe 시간표 코드를 생성합니다.', 'Create a compact read-only timetable iframe for a website, Notion, or blog.'],
    ['label[for="school-search-input"]', '학교 검색', 'Search schools'],
    ['.builder-form .helper-text', '학교 이름을 입력하면 검색 결과가 표시됩니다.', 'Enter a school name to see results.'],
    ['#selected-school-clear', '변경', 'Change'],
    ['label[for="grade-select"]', '학년', 'Grade'],
    ['label[for="class-select"]', '반', 'Class'],
    ['label[for="week-select"]', '주간 선택', 'Week'],
    ['#week-select option[value="current"]', '이번 주 (자동 롤링)', 'This week (updates automatically)'],
    ['#week-select option[value="next"]', '다음 주', 'Next week'],
    ['label[for="theme-select"]', '테마', 'Theme'],
    ['#theme-select option[value="auto"]', '시스템 설정 따름 (Auto)', 'System (auto)'],
    ['#theme-select option[value="light"]', '라이트 모드 (Light)', 'Light'],
    ['#theme-select option[value="dark"]', '다크 모드 (Dark)', 'Dark'],
    ['label[for="width-input"]', '너비 (Width)', 'Width'],
    ['label[for="height-input"]', '높이 (Height)', 'Height'],
    ['.preview-box h2', '위젯 미리보기', 'Widget preview'],
    ['.code-box h2', '임베드 HTML 코드', 'Embed HTML'],
    ['#copy-code-btn', '코드 복사', 'Copy code'],
  ];
  for (const [selector, ko, en] of translations) document.querySelector(selector)!.textContent = text(ko, en);
  document.querySelector<HTMLInputElement>('#school-search-input')!.placeholder = text('학교 이름을 입력하세요 (예: 봄빛고등학교)', 'Enter a school name');
  document.querySelector('.builder-form')!.setAttribute('aria-label', text('위젯 설정', 'Widget settings'));
  document.querySelector('.builder-preview-wrap')!.setAttribute('aria-label', text('미리보기 및 코드', 'Preview and code'));
  document.querySelector('#preview-iframe')!.setAttribute('title', text('시간표 위젯 미리보기', 'Timetable widget preview'));
  if (!selectedSchool) document.querySelector('#selected-school-name')!.textContent = text('선택된 학교 없음', 'No school selected');
  const emptyResult = document.querySelector<HTMLElement>('#school-search-results [data-empty-result]');
  if (emptyResult) emptyResult.textContent = text('검색 결과가 없습니다.', 'No schools found.');
  for (const option of document.querySelectorAll<HTMLOptionElement>('#grade-select option')) {
    option.textContent = option.value ? text(`${option.value}학년`, `Grade ${option.value}`) : text('선택', 'Select');
  }
  for (const option of document.querySelectorAll<HTMLOptionElement>('#class-select option')) {
    option.textContent = option.value ? text(`${option.value}반`, `Class ${option.value}`) : text('선택', 'Select');
  }
  document.querySelector<HTMLElement>('#copy-feedback')!.textContent = '';
  updateCodeAndPreview();
}

function updateCodeAndPreview() {
  const gradeSelect = document.querySelector<HTMLSelectElement>('#grade-select')!;
  const classSelect = document.querySelector<HTMLSelectElement>('#class-select')!;
  const weekSelect = document.querySelector<HTMLSelectElement>('#week-select')!;
  const themeSelect = document.querySelector<HTMLSelectElement>('#theme-select')!;
  const languageSelect = document.querySelector<HTMLSelectElement>('#language-select')!;
  const widthInput = document.querySelector<HTMLInputElement>('#width-input')!;
  const heightInput = document.querySelector<HTMLInputElement>('#height-input')!;
  const previewIframe = document.querySelector<HTMLIFrameElement>('#preview-iframe')!;
  const codeOutput = document.querySelector<HTMLTextAreaElement>('#code-output')!;
  const copyBtn = document.querySelector<HTMLButtonElement>('#copy-code-btn')!;

  const grade = Number(gradeSelect.value);
  const classroom = Number(classSelect.value);

  if (!selectedSchool || !grade || !classroom) {
    previewIframe.src = 'about:blank';
    codeOutput.value = text('학교, 학년, 반을 선택하면 임베드 코드가 생성됩니다.', 'Select a school, grade, and class to generate embed code.');
    copyBtn.disabled = true;
    return;
  }

  const currentUrl = new URL(location.href);
  currentUrl.pathname = currentUrl.pathname.replace(/embed-builder\.html$/, 'embed.html');
  if (!currentUrl.pathname.endsWith('embed.html')) {
    currentUrl.pathname = currentUrl.pathname.replace(/\/[^/]*$/, '/embed.html');
  }

  const week = (weekSelect.value as 'current' | 'next') || 'current';
  const theme = (themeSelect.value as 'auto' | 'light' | 'dark') || 'auto';
  const language = languageSelect.value === 'en' ? 'en' : 'ko';
  const embedUrl = buildEmbedUrl(currentUrl.href, selectedSchool, grade, classroom, week, theme, language);
  const title = language === 'en' ? `${selectedSchool.name} Grade ${grade} Class ${classroom} timetable` : selectedSchool.name + ' ' + grade + '학년 ' + classroom + '반 시간표';
  const snippet = buildIframeSnippet(embedUrl, title, widthInput.value, heightInput.value);

  previewIframe.src = embedUrl;
  codeOutput.value = snippet;
  copyBtn.disabled = false;
}

async function onSelectSchool(school: School, preserveClass = false) {
  searchGeneration++;
  searchController?.abort();
  timetableController?.abort();
  const generation = ++schoolGeneration;
  const controller = new AbortController();
  timetableController = controller;
  selectedSchool = school;
  cachedRecords = [];
  const searchInput = document.querySelector<HTMLInputElement>('#school-search-input')!;
  const searchResults = document.querySelector<HTMLUListElement>('#school-search-results')!;
  const selectedBox = document.querySelector<HTMLElement>('#selected-school-box')!;
  const selectedName = document.querySelector<HTMLElement>('#selected-school-name')!;
  const selectedMeta = document.querySelector<HTMLElement>('#selected-school-meta')!;
  const gradeSelect = document.querySelector<HTMLSelectElement>('#grade-select')!;
  const classSelect = document.querySelector<HTMLSelectElement>('#class-select')!;

  const previousGrade = preserveClass ? Number(gradeSelect.value) : 0;
  const previousClass = preserveClass ? Number(classSelect.value) : 0;
  searchInput.hidden = true;
  searchResults.hidden = true;
  selectedBox.hidden = false;
  selectedName.textContent = school.name;
  selectedMeta.textContent = school.region + ' (' + school.id + ')';

  gradeSelect.disabled = true;
  classSelect.disabled = true;
  classSelect.replaceChildren(new Option(text('선택', 'Select'), ''));

  gradeSelect.value = '';
  updateCodeAndPreview();

  try {
    const today = currentKoreaDate(new Date());
    const thisMonday = monday(today);
    const next = document.querySelector<HTMLSelectElement>('#week-select')!.value === 'next';
    const res = await getTimetable(school.id, next ? addDays(thisMonday, 7) : thisMonday, controller.signal);
    if (generation !== schoolGeneration || selectedSchool !== school) return;
    cachedRecords = res.records;
    const grades = Array.from(new Set(cachedRecords
      .map((record) => Number(record.grade))
      .filter((grade) => Number.isInteger(grade) && grade >= 1 && grade <= 6)))
      .sort((a, b) => a - b);
    gradeSelect.disabled = grades.length === 0;
    gradeSelect.replaceChildren(new Option(text('선택', 'Select'), ''), ...grades.map((grade) => new Option(text(grade + '학년', `Grade ${grade}`), String(grade))));
    const grade = grades.includes(previousGrade) ? previousGrade : grades[0];
    gradeSelect.value = grade ? String(grade) : '';
    if (grade) {
      populateClasses(grade);
      if (grade === previousGrade && extractAvailableClasses(cachedRecords, grade).includes(previousClass)) {
        classSelect.value = String(previousClass);
      }
    }
  } catch (e) {
    if (generation !== schoolGeneration) return;
    alert(pageLocale === 'en' ? 'Unable to load timetable data. Please try again.' : '시간표 데이터를 가져오지 못했습니다: ' + (e instanceof Error ? e.message : String(e)));
  }
  if (generation !== schoolGeneration) return;
  updateCodeAndPreview();
}

function populateClasses(grade: number) {
  const classSelect = document.querySelector<HTMLSelectElement>('#class-select')!;
  classSelect.replaceChildren(new Option(text('선택', 'Select'), ''));
  const available = extractAvailableClasses(cachedRecords, grade);
  if (available.length > 0) {
    for (const c of available) {
      classSelect.add(new Option(text(c + '반', `Class ${c}`), String(c)));
    }
    classSelect.value = String(available[0]);
    classSelect.disabled = false;
  } else {
    classSelect.disabled = true;
  }
}

function setupEventListeners() {
  try { pageLocale = readLocale(window.localStorage); } catch { pageLocale = 'ko'; }
  const pageLanguage = document.querySelector<HTMLSelectElement>('#page-language')!;
  pageLanguage.value = pageLocale;
  pageLanguage.addEventListener('change', () => {
    pageLocale = pageLanguage.value === 'en' ? 'en' : 'ko';
    try { saveLocale(window.localStorage, pageLocale); } catch { /* Storage may be unavailable. */ }
    updatePageLanguage();
  });
  const searchInput = document.querySelector<HTMLInputElement>('#school-search-input')!;
  const searchResults = document.querySelector<HTMLUListElement>('#school-search-results')!;
  const selectedBox = document.querySelector<HTMLElement>('#selected-school-box')!;
  const clearBtn = document.querySelector<HTMLButtonElement>('#selected-school-clear')!;
  const gradeSelect = document.querySelector<HTMLSelectElement>('#grade-select')!;
  const classSelect = document.querySelector<HTMLSelectElement>('#class-select')!;
  const weekSelect = document.querySelector<HTMLSelectElement>('#week-select')!;
  const themeSelect = document.querySelector<HTMLSelectElement>('#theme-select')!;
  const widthInput = document.querySelector<HTMLInputElement>('#width-input')!;
  const heightInput = document.querySelector<HTMLInputElement>('#height-input')!;
  const copyBtn = document.querySelector<HTMLButtonElement>('#copy-code-btn')!;
  const copyFeedback = document.querySelector<HTMLElement>('#copy-feedback')!;

  let debounceTimer: number | undefined;
  searchInput.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    schoolGeneration++;
    timetableController?.abort();
    selectedSchool = null;
    cachedRecords = [];
    const generation = ++searchGeneration;
    searchController?.abort();
    const q = searchInput.value.trim();
    if (q.length < 2) {
      searchResults.hidden = true;
      searchResults.replaceChildren();
      return;
    }
    debounceTimer = window.setTimeout(async () => {
      searchController = new AbortController();
      try {
        const res = await searchSchools(q, searchController.signal);
        if (generation !== searchGeneration) return;
        searchResults.replaceChildren();
        if (res.schools.length === 0) {
          const li = document.createElement('li');
          li.className = 'builder-search-item';
          li.dataset.emptyResult = 'true';
          li.textContent = text('검색 결과가 없습니다.', 'No schools found.');
          searchResults.append(li);
        } else {
          for (const s of res.schools) {
            const li = document.createElement('li');
            li.className = 'builder-search-item';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'builder-search-item-button';
            button.style.cssText = 'display:block;width:100%;padding:0;border:0;background:transparent;color:inherit;text-align:left;font:inherit;cursor:pointer';
            const strong = document.createElement('strong');
            strong.textContent = s.name;
            const span = document.createElement('span');
            span.textContent = s.region;
            button.append(strong, span);
            button.addEventListener('click', () => onSelectSchool(s));
            li.append(button);
            searchResults.append(li);
          }
        }
        searchResults.hidden = false;
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          console.error(err);
        }
      }
    }, 300);
  });

  clearBtn.addEventListener('click', () => {
    schoolGeneration++;
    timetableController?.abort();
    selectedSchool = null;
    cachedRecords = [];
    selectedBox.hidden = true;
    searchInput.hidden = false;
    searchInput.value = '';
    searchInput.focus();
    gradeSelect.disabled = true;
    gradeSelect.value = '';
    classSelect.disabled = true;
    classSelect.replaceChildren(new Option(text('선택', 'Select'), ''));
    updateCodeAndPreview();
  });

  gradeSelect.addEventListener('change', () => {
    const g = Number(gradeSelect.value);
    if (g) populateClasses(g);
    updateCodeAndPreview();
  });

  classSelect.addEventListener('change', updateCodeAndPreview);
  weekSelect.addEventListener('change', () => {
    if (selectedSchool) void onSelectSchool(selectedSchool, true);
  });
  themeSelect.addEventListener('change', updateCodeAndPreview);
  document.querySelector<HTMLSelectElement>('#language-select')!.addEventListener('change', updateCodeAndPreview);
  widthInput.addEventListener('input', updateCodeAndPreview);
  heightInput.addEventListener('input', updateCodeAndPreview);

  copyBtn.addEventListener('click', async () => {
    const codeOutput = document.querySelector<HTMLTextAreaElement>('#code-output')!;
    try {
      await navigator.clipboard.writeText(codeOutput.value);
      copyFeedback.textContent = text('클립보드에 복사되었습니다!', 'Copied to clipboard!');
    } catch {
      codeOutput.select();
      document.execCommand('copy');
      copyFeedback.textContent = text('복사되었습니다!', 'Copied!');
    }
    setTimeout(() => { copyFeedback.textContent = ''; }, 3000);
  });

  updatePageLanguage();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('DOMContentLoaded', setupEventListeners);
}
