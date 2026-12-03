<script lang="ts">
  import type { MealAllergyFilter } from './meal-filter';
  import Icon from './Icon.svelte';
  import { mainLocale } from './main-locale';
  export let selection: number[];
  export let filter: MealAllergyFilter;
  export let openSettings: () => void;
</script>

<p class="meal-filter-note">
  {#if filter !== 'all'}
    <span>{filter === 'marked'
      ? ($mainLocale === 'en' ? 'Flagged dishes only' : '주의 메뉴만')
      : ($mainLocale === 'en' ? 'Unflagged dishes only' : '주의 표시 없는 메뉴만')}</span>
  {/if}
  {#if selection.length || filter !== 'all'}
    <span>{$mainLocale === 'en' ? 'Allergens: NEIS. Ask your school about ingredients.' : '알레르기 정보: NEIS · 재료 문의: 학교'}</span>
  {/if}
  {#if filter !== 'all' && !selection.length}
    <span>{$mainLocale === 'en' ? 'Choose allergens to filter the menu.' : '필터에 사용할 알레르기를 선택해 주세요.'}</span>
  {/if}
  <button type="button" class="text-button" onclick={openSettings}><Icon name="settings" /> {$mainLocale === 'en' ? 'Allergy settings' : '알레르기 설정'}</button>
</p>

<style>
  .meal-filter-note{margin:0 0 14px;color:var(--muted);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
  .meal-filter-note button{min-height:44px}
  .meal-filter-note span{margin-inline-end:0.6em}
</style>
