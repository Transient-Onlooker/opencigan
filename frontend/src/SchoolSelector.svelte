<script lang="ts">
  import { localizeStatus } from './main-messages';
  import Icon from './Icon.svelte';
  import type { School } from './api';
  import { mainLocale } from './main-locale';
  export let schoolQuery: string;
  export let schoolResults: School[];
  export let schoolSearchState: string;
  export let schoolSearchRetryable: boolean;
  export let grade: number;
  export let classroom: number;
  export let classroomDraft: string;
  export let gradeOptions: number[];
  export let classError: boolean;
  export let sharedClassState: string;
  export let findSchool: (event: Event) => void;
  export let cancelSearch: () => void;
  export let chooseSchool: (school: School) => void;
  export let selectGrade: (event: Event) => void;
  export let updateClass: (event: Event) => void;
  export let saveClass: (event: Event) => void;
  let activeSchool = -1;
  let composing = false;
  $: resetHighlight(schoolResults);
  function resetHighlight(_results: School[]) { activeSchool = -1; }

  function searchKey(event: KeyboardEvent) {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      activeSchool = -1;
      cancelSearch();
    } else if (schoolResults.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const count = schoolResults.length;
      activeSchool = activeSchool < 0 ? (event.key === 'ArrowDown' ? 0 : count - 1)
        : (activeSchool + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
      document.getElementById(`school-option-${activeSchool}`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && schoolResults[activeSchool]) {
      event.preventDefault();
      chooseSchool(schoolResults[activeSchool]);
      activeSchool = -1;
    } else if (event.key === 'Tab') activeSchool = -1;
  }
</script>

<section id="school-settings" class="school-panel" aria-label={$mainLocale === 'en' ? 'School and class selection' : '학교 및 학급 선택'}>
  <div class="search-field">
    <label for="school">{$mainLocale === 'en' ? 'Find a school' : '학교 찾기'}</label>
    <div class="search-wrap"><Icon name="search" /><input id="school" type="search" role="combobox" aria-autocomplete="list" aria-controls={schoolResults.length ? 'school-results' : undefined} aria-expanded={schoolResults.length > 0} aria-activedescendant={activeSchool >= 0 ? `school-option-${activeSchool}` : undefined} maxlength="50" aria-describedby="school-search-help" bind:value={schoolQuery} oninput={(event) => { activeSchool = -1; findSchool(event); }} onkeydown={searchKey} oncompositionstart={() => { composing = true; }} oncompositionend={() => { composing = false; }} onblur={() => { activeSchool = -1; }} placeholder={$mainLocale === 'en' ? 'Enter at least two letters' : '학교 이름 두 글자 이상'} autocomplete="off" /></div>
    <p id="school-search-help" class="quick-class-hint">{$mainLocale === 'en' ? 'Enter 2–50 characters. Up to 10 results are shown. Search schools registered with Comsigan.' : '2~50자 · 결과는 최대 10개예요. 컴시간에 등록된 학교만 검색할 수 있어요.'}</p>
    <span class="sr-only" aria-live="polite">{localizeStatus(schoolSearchState, $mainLocale) || (schoolResults.length ? ($mainLocale === 'en' ? `${schoolResults.length} school search results` : schoolResults.length + '개 학교 검색 결과') : '')}</span>
    {#if schoolResults.length || schoolSearchState}
      <div class="search-results">
        <div id="school-results" role="listbox" aria-label={$mainLocale === 'en' ? 'School search results' : '학교 검색 결과'}>
          {#each schoolResults as item, index (item.id)}<button type="button" role="option" tabindex="-1" aria-selected={index === activeSchool} id={`school-option-${index}`} class="school-option" class:keyboard-active={index === activeSchool} onclick={() => chooseSchool(item)}><strong><Icon name="school" /> {item.name}</strong><span>{item.region}</span></button>{/each}
        </div>
        {#if schoolSearchState}<p>{localizeStatus(schoolSearchState, $mainLocale)}</p>{/if}
        {#if schoolSearchRetryable}<button type="button" class="text-button" onclick={findSchool}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Retry school search' : '학교 검색 다시 시도'}</button>{/if}
      </div>
    {/if}
  </div>
  <div class="selectors">
    <label for="grade">{$mainLocale === 'en' ? 'Grade' : '학년'}<select id="grade" value={grade} onchange={selectGrade}>{#each gradeOptions as n}<option value={n}>{$mainLocale === 'en' ? `Grade ${n}` : `${n}학년`}</option>{/each}</select></label>
    <label for="classroom">{$mainLocale === 'en' ? 'Class' : '반'}<input id="classroom" type="number" min="1" max="99" step="1" required value={classroomDraft} oninput={updateClass} onchange={saveClass} aria-invalid={classError} aria-describedby={classError ? 'class-error' : 'class-selection'} /></label>
  </div>
  <p id="class-selection" class="quick-class-hint">{$mainLocale === 'en' ? `Current selection: Grade ${grade}, Class ${classroom} · Changes apply when you finish editing.` : `현재 선택: ${grade}학년 ${classroom}반 · 반 입력은 편집을 마치면 적용돼요.`}</p>
  {#if classError}<p id="class-error" class="notice" role="alert">{localizeStatus(sharedClassState, $mainLocale) || ($mainLocale === 'en' ? 'Enter a class from 1 to 99. If a timetable is available, only registered classes can be selected.' : '1~99 사이의 반을 입력해 주세요. 시간표가 있는 경우 등록된 반만 선택할 수 있어요.')}</p>{/if}
</section>

<style>
.school-panel{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 16px;align-items:start;padding:14px 16px;border:1px solid var(--line);margin-bottom:16px}
.search-field{position:relative;min-width:0}
.search-wrap{display:flex;align-items:center;gap:10px;padding:0 12px;min-height:50px;border:1px solid var(--line);margin-top:6px}
.search-wrap:focus-within{outline:2px solid var(--ink);outline-offset:2px}
.search-wrap input{width:100%;min-width:0;padding:10px 0;border:0;background:transparent;color:var(--ink);font-size:16px}
.search-wrap input:focus-visible{outline:0}
.selectors{display:grid;grid-template-columns:100px 92px;gap:12px}
.selectors input,.selectors select{display:block;width:100%;height:50px;padding:8px 10px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:16px;margin-top:6px}
.school-panel .notice{grid-column:1/-1;margin:0}
.school-panel>.quick-class-hint{grid-column:1/-1;margin:0}
.search-field>.quick-class-hint{margin:6px 0 0}
.search-results{position:absolute;top:100%;left:0;width:100%;z-index:5;border:1px solid var(--ink);background:var(--surface);max-height:320px;overflow-y:auto}
.school-option.keyboard-active{outline:2px solid var(--ink);outline-offset:-2px}
@media(max-width:700px){.school-panel{grid-template-columns:1fr;padding:12px 14px;gap:10px}.selectors{grid-template-columns:1fr 1fr}}
</style>
