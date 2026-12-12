<script lang="ts">
  import { localizeStatus } from './main-messages';
  import Icon from './Icon.svelte';
  import MealMenu from './MealMenu.svelte';
  import MealAllergyStatus from './MealAllergyStatus.svelte';
  import { addDays, pasteDate } from './date';
  import { mainLocale } from './main-locale';
  import type { Meal, NeisSchool, School } from './api';
  import type { MealAllergyFilter } from './meal-filter';
  export let view: 'timetable' | 'meals' | 'settings';
  export let mealDate: string;
  export let today: string;
  export let mealView: 'day' | 'week';
  export let mealDates: string[];
  export let mealDateDraft: string;
  export let dateError: string;
  export let neis: NeisSchool | null;
  export let school: School | null;
  export let neisSearchState: string;
  export let neisLoading: boolean;
  export let neisResults: NeisSchool[];
  export let mealState: string;
  export let hasMeals: boolean;
  export let mealLoading: boolean;
  export let meals: Meal[];
  export let visibleMealTypes: string[];
  export let allergySelection: number[];
  export let mealAllergyFilter: MealAllergyFilter;
  export let openAllergySettings: () => void;
  export let showAllergenNumbers: boolean;
  export let current: string;
  export let mealsStale: boolean;
  export let todayMeals: () => void;
  export let setMealView: (value: 'day' | 'week') => void;
  export let changeMealDate: (delta: number) => void;
  export let dateText: (date: string, options?: Intl.DateTimeFormatOptions) => string;
  export let updateMealDateDraft: (event: Event) => void;
  export let selectMealDate: (event: Event, editing?: boolean) => void;
  export let chooseNeis: (school: NeisSchool) => void;
  export let connectMeals: () => Promise<void>;
  export let loadMeals: (preserve?: boolean) => void;
  export let selectMealTimetableDate: (value: string) => void;

  function mealDateText(date: string, options: Intl.DateTimeFormatOptions = {}) {
    return $mainLocale === 'en'
      ? new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'))
      : dateText(date, options);
  }
</script>

<section id="meals-panel" hidden={view !== 'meals'} aria-labelledby="meals-title">
          <div class="section-heading"><div>
            <p class="eyebrow">{#if mealView === 'week'}{$mainLocale === 'en' ? 'Weekly meals' : '주간 식단'}{:else if mealDate === today}{$mainLocale === 'en' ? "Today's meals" : '오늘의 식단'}{:else}{$mainLocale === 'en' ? 'Daily meals' : '하루 식단'}{/if}</p>
            <h2 id="meals-title">{$mainLocale === 'en' ? 'School meals' : '학교 급식'}</h2>
          </div>{#if mealView === 'day' ? mealDate !== today : mealDates[0] !== current}<button class="secondary-button" onclick={todayMeals}><Icon name="today" /> {$mainLocale === 'en' ? 'Today' : '오늘로'}</button>{/if}</div>
          <div class="view-switch" role="group" aria-label={$mainLocale === 'en' ? 'Meal view' : '급식 보기'}><button aria-pressed={mealView === 'day'} onclick={() => setMealView('day')}><Icon name="today" /> {$mainLocale === 'en' ? 'Daily' : '하루 식단'}</button><button aria-pressed={mealView === 'week'} onclick={() => setMealView('week')}><Icon name="week" /> {$mainLocale === 'en' ? 'Weekly' : '주간 식단'}</button></div>
          <div class="calendar-toolbar"><button class="arrow-button" onclick={() => changeMealDate(mealView === 'week' ? -7 : -1)} aria-label={$mainLocale === 'en' ? (mealView === 'week' ? 'Previous week' : 'Previous day') : mealView === 'week' ? '이전 급식 주' : '이전 날짜'}><Icon name="previous" /></button><div class="calendar-date"><strong aria-live="polite">{mealView === 'week' ? mealDateText(mealDates[0]) + ' — ' + mealDateText(mealDates[mealDates.length - 1]) : mealDateText(mealDate, { month: 'long', day: 'numeric', weekday: 'long' })}</strong><label class="date-picker">{$mainLocale === 'en' ? 'Choose date' : '날짜 선택'} <input type="date" min="1900-01-01" max="9999-12-31" value={mealDateDraft} oninput={updateMealDateDraft} onpaste={pasteDate} onchange={(event) => selectMealDate(event, true)} onblur={selectMealDate} onkeydown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} aria-invalid={!!dateError} aria-describedby={dateError ? 'meal-date-error' : undefined} /></label></div><button class="arrow-button" onclick={() => changeMealDate(mealView === 'week' ? 7 : 1)} aria-label={$mainLocale === 'en' ? (mealView === 'week' ? 'Next week' : 'Next day') : mealView === 'week' ? '다음 급식 주' : '다음 날짜'}><Icon name="next" /></button></div>
          {#if dateError}<p id="meal-date-error" class="notice" role="alert">{localizeStatus(dateError, $mainLocale)}</p>{/if}
          <MealAllergyStatus selection={allergySelection} filter={mealAllergyFilter} openSettings={openAllergySettings} />
           <div class="meal-connection" aria-live="polite">{!neis && school ? localizeStatus(neisSearchState, $mainLocale) : ''}</div>
          {#if !school}<div class="state-message"><strong>{$mainLocale === 'en' ? 'Choose a school first' : '학교를 먼저 선택해 주세요'}</strong><p>{$mainLocale === 'en' ? 'Meals will connect when you choose a school for your timetable.' : '시간표 학교를 선택하면 급식도 함께 연결돼요.'}</p></div>
          {:else if neisLoading}<div class="state-message" role="status">{$mainLocale === 'en' ? 'Connecting meals for the same school…' : '같은 학교의 급식을 연결하고 있어요.'}</div>
          {:else if !neis}
            <div class="connection-options">{#each neisResults as item (item.id)}<button class="school-option" onclick={() => chooseNeis(item)}><strong><Icon name="school" /> {item.name}</strong><span>{item.address}</span></button>{/each}<button class="text-button" onclick={() => connectMeals()}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Retry meal connection' : '급식 연결 다시 시도'}</button></div>
           {:else}
            {#if mealState}<div class="notice" role="alert"><strong>{$mainLocale === 'en' ? 'Could not load meals.' : '급식을 불러오지 못했어요.'}</strong> {hasMeals ? ($mainLocale === 'en' ? 'Showing previously loaded meals. ' : '이전 급식 정보를 표시하고 있어요. ') : ($mainLocale === 'en' ? 'No meal information is available. ' : '표시할 급식 정보가 없어요. ')}{localizeStatus(mealState, $mainLocale)} <button class="text-button" onclick={() => loadMeals(true)}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Retry' : '다시 시도'}</button></div>{/if}
            {#if mealLoading && hasMeals}<p class="state-inline" role="status">{$mainLocale === 'en' ? 'Showing previous meals while checking for updates.' : '새 식단을 확인하는 동안 이전 식단을 표시하고 있어요.'}</p>{/if}
            {#if mealsStale && hasMeals && !mealState}<p class="notice" role="status">{$mainLocale === 'en' ? 'Showing previously saved meals.' : '이전에 저장한 식단을 표시하고 있어요.'}</p>{/if}
            {#if mealLoading && !hasMeals}<div class="state-message" role="status">{$mainLocale === 'en' ? 'Loading meals…' : '식단을 불러오고 있어요.'}</div>
            {:else if hasMeals}
               <MealMenu
                 {meals}
                 dates={mealView === 'week' ? mealDates : [mealDate]}
                 {today}
                 visibleTypes={visibleMealTypes}
                 {allergySelection}
                 allergyFilter={mealAllergyFilter}
                 {showAllergenNumbers}
                 timetableFrom={current}
                 timetableTo={addDays(current, 13)}
                 formatDate={(date) => mealDateText(date, { month: 'numeric', day: 'numeric', weekday: 'long' })}
                 onDateSelect={selectMealTimetableDate}
               />
            {/if}
          {/if}
        </section>

<style>
.meal-connection{font-size:14px;color:var(--muted);margin:0 0 18px;overflow-wrap:anywhere}
.meal-connection:empty{display:none}
</style>
