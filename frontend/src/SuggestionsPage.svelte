<script lang="ts">
  import { onMount } from 'svelte';
  import Suggestions from './Suggestions.svelte';
  import { mainLocale, restoreMainLocale, setMainLocale } from './main-locale';
  import { suggestionsEnabled } from './suggestions-config';
  onMount(restoreMainLocale);
</script>

<main class="suggestions-page">
  <header>
    <a class="page-nav-link" href="/?view=settings">{$mainLocale === 'en' ? '← Back to settings' : '← 설정으로 돌아가기'}</a>
    <label>Language / 언어
      <select value={$mainLocale} onchange={(event) => setMainLocale(event.currentTarget.value === 'en' ? 'en' : 'ko')}>
        <option value="ko">한국어</option><option value="en">English</option>
      </select>
    </label>
  </header>
  <h1>{$mainLocale === 'en' ? 'Suggestions' : '만들어주세요'}</h1>
  {#if suggestionsEnabled}<Suggestions standalone />{:else}<p role="status">{$mainLocale === 'en' ? 'Suggestions are currently unavailable.' : '제안 기능을 현재 이용할 수 없어요.'}</p>{/if}
</main>
