<script lang="ts">
  import { localizeStatus } from './main-messages';
  import type { TimetableChange } from './api';
  import Icon from './Icon.svelte';
  import { mainLocale } from './main-locale';
  export let historyOpen: boolean;
  export let historyDisabled: boolean;
  export let historyLoading: boolean;
  export let historyError: string;
  export let historyChanges: TimetableChange[];
  export let visibleHistory: TimetableChange[];
  export let historyCursor: string | null;
  export let historyScope: 'class' | 'school';
  export let toggleHistory: () => void;
  export let loadHistory: (append?: boolean) => Promise<void>;
  export let dateText: (value: string) => string;
  export let timeText: (value: string | null | undefined) => string;
  export let changeTypeText: (value: string) => string;
</script>

{#if historyDisabled}
  <p class="history-unavailable" role="status">{$mainLocale === 'en' ? 'Change history is currently unavailable.' : '변경 이력은 현재 제공되지 않아요.'}</p>
{:else}
  <div class="history-controls">
    <button class="text-button history-toggle" aria-expanded={historyOpen} aria-controls="history-list" onclick={toggleHistory}><Icon name={historyOpen ? 'close' : 'week'} /> {$mainLocale === 'en' ? (historyOpen ? 'Close change history' : 'View change history') : (historyOpen ? '시간표 변경 이력 닫기' : '시간표 변경 이력 보기')}</button>
  </div>
  <section id="history-list" class="history-section" aria-labelledby="history-title" hidden={!historyOpen}>
              <h3 id="history-title">{$mainLocale === 'en' ? 'Timetable change history' : '시간표 변경 이력'}</h3>
              <p class="history-description">{$mainLocale === 'en' ? 'Changes observed for the selected week' : '선택한 주에 실제로 수집된 변경 기록'}</p>
                {#if historyLoading && !historyChanges.length}<p class="state-inline" role="status">{$mainLocale === 'en' ? 'Loading change history…' : '변경 이력을 불러오는 중…'}</p>
                {:else if historyError}<div class="notice" role="alert">{localizeStatus(historyError, $mainLocale)} <button class="text-button" onclick={() => loadHistory()}><Icon name="refresh" /> {$mainLocale === 'en' ? 'Retry' : '다시 시도'}</button></div>
                {:else if historyChanges.length}
                  <div class="history-filters lesson-search-fields"><label>{$mainLocale === 'en' ? 'Scope' : '비교 범위'}<select bind:value={historyScope}><option value="class">{$mainLocale === 'en' ? 'Current class' : '현재 학급'}</option><option value="school">{$mainLocale === 'en' ? 'Whole school' : '학교 전체'}</option></select></label></div>
                  {#if visibleHistory.length}
                    <ol class="history-list">
                      {#each visibleHistory as change}
                        <li>
                          <div><strong>{$mainLocale === 'en' ? `Grade ${change.grade}, class ${change.class} · ${dateText(change.date)} · Period ${change.period}` : `${change.grade}학년 ${change.class}반 · ${dateText(change.date)} · ${change.period}교시`}</strong><span>{timeText(change.observedAt)} {$mainLocale === 'en' ? 'observed' : '확인'} · {$mainLocale === 'en' ? (change.type === 'added' ? 'Added' : change.type === 'deleted' ? 'Removed' : change.type === 'changed' ? 'Changed' : change.type) : changeTypeText(change.type)}</span></div>
                          <p><span><strong>{$mainLocale === 'en' ? 'Before' : '변경 전'}</strong> {change.before ? [change.before.subject, change.before.teacher].filter(Boolean).join(' · ') : ($mainLocale === 'en' ? 'No lesson' : '수업 없음')}</span>
                          <span><strong>{$mainLocale === 'en' ? 'After' : '변경 후'}</strong> {change.after ? [change.after.subject, change.after.teacher].filter(Boolean).join(' · ') : ($mainLocale === 'en' ? 'No lesson' : '수업 없음')}</span></p>
                        </li>
                      {/each}
                    </ol>
                  {:else}
                    <p class="state-inline">{$mainLocale === 'en' ? (historyCursor ? 'No changes for this class in the loaded records.' : 'No changes were observed for this class this week.') : (historyCursor ? '불러온 기록에 현재 학급의 변경이 없어요.' : '이 주에 수집된 현재 학급의 변경 기록이 없어요.')}</p>
                  {/if}
                  {#if historyCursor}<button class="secondary-button history-more" disabled={historyLoading} onclick={() => loadHistory(true)}><Icon name="week" /> {$mainLocale === 'en' ? (historyLoading ? 'Loading…' : 'Load earlier changes') : (historyLoading ? '불러오는 중…' : '이전 변경 더 보기')}</button>{/if}
                {:else if !historyLoading}<p class="state-inline">{$mainLocale === 'en' ? 'No changes were observed this week.' : '이 주에 수집된 변경 기록이 없어요.'}</p>{/if}
            </section>
{/if}

<style>
.history-controls{margin-top:12px}.history-toggle{min-height:44px}.history-section{margin-top:4px;border:1px solid var(--line);padding:16px}.history-section h3{font-size:17px}.history-description{margin:4px 0 0;color:var(--muted);font-size:14px}.history-list{list-style:none;margin:14px 0 0;padding:0;border-top:1px solid var(--line)}.history-list li{padding:12px 0;border-bottom:1px solid var(--line)}.history-list li>div{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}.history-list li>div span{font-size:12px;color:var(--muted)}.history-list li p{margin:6px 0 0;overflow-wrap:anywhere}.history-more{margin-top:12px}
.history-filters label{flex:0 1 13rem}
.history-unavailable{margin:16px 0 0;color:var(--muted);font-size:13px}
.history-list li p{display:flex;flex-wrap:wrap;gap:4px 16px}
.history-list li p>span{min-width:0}
@media(max-width:700px){.history-section{padding:12px}}
</style>
