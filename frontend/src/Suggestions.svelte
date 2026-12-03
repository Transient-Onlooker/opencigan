<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { mainLocale } from './main-locale';
  import { localizeStatus } from './main-messages';
  type Suggestion = { id: string; title: string; description: string; context: string | null };
  const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
  let available = false, busy = false, open = false;
  let query = '', title = '', description = '', context = '', status = '';
  let suggestions: Suggestion[] = [];
  let cursor: string | null = null;
  let active = true;
  let controller = new AbortController();

  async function search(append = false) {
    if (busy) return;
    busy = true; status = '';
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (append && cursor) params.set('cursor', cursor);
    try {
      const response = await fetch(`${base}/api/v1/suggestions?${params}`, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error('제안 목록을 불러오지 못했어요. 다시 시도해 주세요.');
      const data = await response.json();
      if (!active || !Array.isArray(data.suggestions)) return;
      suggestions = append ? [...suggestions, ...data.suggestions] : data.suggestions;
      cursor = typeof data.nextCursor === 'string' ? data.nextCursor : null;
      available = true;
    } catch (error) {
      if (active && available) status = error instanceof Error ? error.message : '목록을 불러오지 못했어요.';
    } finally { if (active) busy = false; }
  }

  async function submit() {
    if (busy) return;
    if (!title.trim() || !description.trim()) { status = '제목과 내용을 입력해 주세요.'; return; }
    busy = true; status = '';
    try {
      const response = await fetch(`${base}/api/v1/suggestions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim(), description: description.trim(), context: context.trim() || null }),
        signal: controller.signal, cache: 'no-store',
      });
      if (!response.ok) {
        status = response.status === 409 ? '비슷한 제안이 최근에 접수됐어요.' : response.status === 429 ? '요청이 많아요. 잠시 후 다시 시도해 주세요.' : '제안을 보내지 못했어요. 다시 시도해 주세요.';
        return;
      }
      title = ''; description = ''; context = '';
      status = '제안을 접수했어요. 검토 후 공개 목록에 표시될 수 있어요.';
    } catch { if (active) status = '연결하지 못했어요. 다시 시도해 주세요.'; }
    finally { if (active) busy = false; }
  }
  onMount(() => { void search(); return () => { active = false; controller.abort(); }; });
</script>

{#if available}
  <details class="suggestions" bind:open>
    <summary>{$mainLocale === 'en' ? 'Suggest a feature' : '만들어주세요'}</summary>
    <div inert={!open}>
      <form class="search" onsubmit={(event) => { event.preventDefault(); void search(); }}>
        <label>{$mainLocale === 'en' ? 'Search public suggestions' : '공개 제안 검색'}<input type="search" maxlength="100" bind:value={query} /></label>
        <button type="submit" disabled={busy}><Icon name="search" /> {$mainLocale === 'en' ? 'Search' : '검색'}</button>
      </form>
      {#if suggestions.length}
        <ul>{#each suggestions as item (item.id)}<li><strong>{item.title}</strong><p>{item.description}</p>{#if item.context}<small>{item.context}</small>{/if}</li>{/each}</ul>
        {#if cursor}<button type="button" onclick={() => search(true)} disabled={busy}>{$mainLocale === 'en' ? 'Load more' : '더 보기'}</button>{/if}
      {:else}<p>{$mainLocale === 'en' ? 'No public suggestions.' : '공개된 제안이 없어요.'}</p>{/if}
      <form class="submit" onsubmit={(event) => { event.preventDefault(); void submit(); }}>
        <h3>{$mainLocale === 'en' ? 'New suggestion' : '새 제안'}</h3>
        <label>{$mainLocale === 'en' ? 'Title' : '제목'}<input required maxlength="100" bind:value={title} /></label>
        <label>{$mainLocale === 'en' ? 'Description' : '내용'}<textarea required maxlength="2000" rows="4" bind:value={description}></textarea></label>
        <label>{$mainLocale === 'en' ? 'How would you use it? (optional)' : '어떻게 사용할 건가요? (선택)'}<textarea maxlength="500" rows="2" bind:value={context}></textarea></label>
        <p>{$mainLocale === 'en' ? 'Do not include personal information. Suggestions may be published after review.' : '개인정보를 입력하지 말아 주세요. 제안은 검토 후 공개될 수 있어요.'}</p>
        <button type="submit" disabled={busy}>{$mainLocale === 'en' ? 'Send suggestion' : '제안 보내기'}</button>
      </form>
      <p role="status" aria-live="polite">{localizeStatus(status, $mainLocale)}</p>
    </div>
  </details>
{/if}

<style>
  .suggestions{margin:8px 0 0;max-width:600px;min-width:0;overflow-wrap:anywhere;border-top:1px solid var(--line)}
  summary{cursor:pointer;font-size:14px;font-weight:650;min-height:48px;align-content:center}
  form,label{display:grid;gap:6px} form{margin:12px 0 20px} label{font-size:13px;font-weight:650;color:var(--muted)}
  input,textarea{box-sizing:border-box;width:100%;min-width:0;min-height:44px;padding:8px 10px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:14px}
  textarea{resize:vertical}
  input:focus-visible,textarea:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
  button{min-height:44px;padding:8px 14px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:14px;font-weight:650;cursor:pointer;transition:background-color var(--motion-duration) var(--motion-easing),color var(--motion-duration) var(--motion-easing),border-color var(--motion-duration) var(--motion-easing)}
  button:hover:not(:disabled){background:var(--soft);border-color:var(--ink)}
  button:active:not(:disabled){background:var(--ink);color:var(--surface)}
  button:disabled{opacity:.6;cursor:wait} ul{list-style:none;padding:0;margin:12px 0} li{border-top:1px solid var(--line);padding:12px 0} li p{white-space:pre-wrap;margin:4px 0} small{color:var(--muted);font-size:12px}
  .submit{border-top:1px solid var(--line);padding-top:16px}
  .submit h3{font-size:16px}
  .submit p{font-size:12px;line-height:1.5;color:var(--muted);margin:4px 0}
  .search button{justify-self:start}
  @media(max-width:500px){.search button{width:100%}}
</style>
