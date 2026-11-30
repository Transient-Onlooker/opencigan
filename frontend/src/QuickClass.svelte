<script lang="ts">
  import Icon from './Icon.svelte';
  import { mainLocale } from './main-locale';

  export let grade: number;
  export let classroom: number;
  export let gradeOptions: number[];
  export let availableClasses: number[];
  export let tableLoading: boolean;
  export let showClass = true;
  export let selectGrade: (event: Event) => void;
  export let selectClass: (event: Event) => void;
</script>

<div class="quick-class" aria-label={$mainLocale === 'en' ? 'Quick class selection' : '학급 빠른 전환'}>
  <label><Icon name="grade" /> {$mainLocale === 'en' ? 'Grade' : '학년'} <select value={grade} onchange={selectGrade}>{#each gradeOptions as n}<option value={n}>{$mainLocale === 'en' ? `Grade ${n}` : `${n}학년`}</option>{/each}</select></label>
  {#if showClass}<label>{$mainLocale === 'en' ? 'Class' : '반'} <select value={classroom} onchange={selectClass}>{#if !availableClasses.length}<option value={Number(classroom)}>{$mainLocale === 'en' ? `Class ${classroom}` : `${classroom}반`}</option>{/if}{#each availableClasses as n}<option value={n}>{$mainLocale === 'en' ? `Class ${n}` : `${n}반`}</option>{/each}</select></label>{/if}
  {#if !availableClasses.length}<span class="quick-class-hint">{tableLoading ? ($mainLocale === 'en' ? 'Loading class information...' : '학급 정보를 불러오는 중이에요.') : ($mainLocale === 'en' ? 'No class information is available for this grade.' : '이 학년의 학급 정보가 없어요.')}</span>{/if}
</div>

<style>
.quick-class{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:-4px 0 14px}
.quick-class label{display:inline-flex;align-items:center;gap:7px;font-size:13px;color:var(--muted)}
.quick-class select{min-height:40px;border:1px solid var(--line);background:var(--surface);color:var(--ink);padding:6px 9px;font-size:14px}
@media(max-width:700px){.quick-class{gap:8px;margin-bottom:10px}.quick-class select{min-height:44px;font-size:16px}}
</style>
