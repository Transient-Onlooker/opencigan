<script lang="ts">
  import type { MealAllergyFilter } from './meal-filter';
  import Icon from './Icon.svelte';
  import { mainLocale } from './main-locale';
  export let selection: number[];
  export let filter: MealAllergyFilter;
  export let openSettings: () => void;
</script>

<p class="meal-filter-note">
  {$mainLocale === 'en' ? (filter === 'all' ? 'Showing all menu items' : 'Allergy filter applied') : (filter === 'all' ? '모든 메뉴 표시 중' : '알레르기 필터 적용 중')} · {$mainLocale === 'en' ? 'Selected allergens' : '선택한 알레르기'} {selection.length}{$mainLocale === 'en' ? '' : '개'}{filter === 'marked' ? ($mainLocale === 'en' ? ' · Showing flagged items only' : ' · 표시된 메뉴만 표시') : filter === 'unmarked' ? ($mainLocale === 'en' ? ' · Showing unflagged items only' : ' · 미표시 메뉴만 표시') : ''}.
  {$mainLocale === 'en' ? 'Allergen information is based on NEIS. Check ingredients with your school.' : '알레르기 정보는 NEIS 기준이며, 실제 재료는 학교에 확인하세요.'}{filter !== 'all' && !selection.length ? ($mainLocale === 'en' ? ' Select allergens to watch for.' : ' 주의 알레르기를 선택해 주세요.') : ''}
  <button type="button" class="text-button" onclick={openSettings}><Icon name="settings" /> {$mainLocale === 'en' ? 'Allergy settings' : '알레르기 설정'}</button>
</p>

<style>
  .meal-filter-note{margin:0 0 14px;color:var(--muted);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
  .meal-filter-note button{min-height:44px}
</style>
