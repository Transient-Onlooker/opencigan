<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { mainLocale } from './main-locale';
  import { localizeStatus } from './main-messages';

  type Suggestion = { id: string; title: string; description: string; context: string | null };
  type OwnSuggestion = {
    id: string; title: string; description: string; context: string | null;
    status: 'pending' | 'approved' | 'rejected' | 'merged' | string;
    public_response?: string | null; issue_url?: string | null;
  };
  type SavedCredential = { id: string; token: string };
  const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
  const credentialKey = 'opencigan:suggestion-author-credential';
  const credentialLimit = 20;
  const requestTimeoutMs = 10_000;
  let available = false, searchBusy = false, submitBusy = false, lookupBusy = false, open = false;
  let query = '', title = '', description = '', context = '', status = '';
  let appliedQuery = '';
  let suggestions: Suggestion[] = [];
  let cursor: string | null = null;
  let listLoaded = false;
  let listLoadFailed = false;
  let active = true;
  let controller = new AbortController();
  let authorId = '', authorToken = '';
  let showAuthorToken = false;
  let ownSuggestion: OwnSuggestion | null = null;
  let lookupMessage = '';
  let credentialSaveFailed = false;
  let savedCredentials: SavedCredential[] = [];

  const english = () => $mainLocale === 'en';
  const copy = (ko: string, en: string) => english() ? en : ko;
  const requestSignal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(requestTimeoutMs)]);

  function isCredential(value: unknown): value is SavedCredential {
    if (!value || typeof value !== 'object') return false;
    const { id, token } = value as Partial<SavedCredential>;
    return typeof id === 'string' && /^[A-Za-z0-9_-]{24}$/.test(id)
      && typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
  }

  function saveCredentials(next: SavedCredential[]) {
    try {
      if (next.length) sessionStorage.setItem(credentialKey, JSON.stringify(next));
      else sessionStorage.removeItem(credentialKey);
      savedCredentials = next;
      credentialSaveFailed = false;
      return true;
    } catch {
      credentialSaveFailed = true;
      return false;
    }
  }

  function storeCredential(credential: SavedCredential) {
    const other = savedCredentials.filter(({ id }) => id !== credential.id);
    if (other.length >= credentialLimit) return false;
    return saveCredentials([credential, ...other]);
  }

  function selectCredential(id: string) {
    const selected = savedCredentials.find((credential) => credential.id === id);
    authorId = selected?.id ?? '';
    authorToken = selected?.token ?? '';
    showAuthorToken = false;
    ownSuggestion = null;
    lookupMessage = '';
  }

  function forgetCredential() {
    const id = authorId.trim();
    if (savedCredentials.some((credential) => credential.id === id)
      && !saveCredentials(savedCredentials.filter((credential) => credential.id !== id))) {
      lookupMessage = copy('저장 정보를 지우지 못했어요.', 'Could not forget the saved details.');
      return;
    }
    selectCredential('');
  }

  async function search(append = false) {
    const previousCursor = cursor;
    if (searchBusy || (append && !previousCursor)) return;
    searchBusy = true; listLoadFailed = false;
    const searchQuery = append ? appliedQuery : query.trim();
    if (!append) {
      suggestions = [];
      cursor = null;
      listLoaded = false;
    }
    const params = new URLSearchParams();
    if (searchQuery) params.set('q', searchQuery);
    if (append && previousCursor) params.set('cursor', previousCursor);
    try {
      const response = await fetch(`${base}/api/v1/suggestions?${params}`, { signal: requestSignal(), cache: 'no-store' });
      if (!response.ok) {
        const error = response.status === 503 ? await response.json().catch(() => null) : null;
        if (!available && error?.code === 'suggestions_disabled') return;
        throw new Error('Suggestion list unavailable');
      }
      const data = await response.json();
      if (!active) return;
      if (!Array.isArray(data?.suggestions)) throw new Error('Invalid suggestion list');
      appliedQuery = searchQuery;
      suggestions = append ? [...suggestions, ...data.suggestions] : data.suggestions;
      cursor = typeof data.nextCursor === 'string' ? data.nextCursor : null;
      listLoaded = true;
      available = true;
    } catch {
      if (active) { available = true; listLoadFailed = true; }
    } finally { if (active) searchBusy = false; }
  }

  async function submit() {
    if (submitBusy) return;
    if (!title.trim() || !description.trim()) { status = copy('제목과 내용을 입력해 주세요.', 'Enter a title and description.'); return; }
    submitBusy = true; status = '';
    const draft = { title, description, context };
    const signal = requestSignal();
    try {
      const response = await fetch(`${base}/api/v1/suggestions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim(), description: description.trim(), context: context.trim() || null }),
        signal, cache: 'no-store',
      });
      signal.throwIfAborted();
      if (!active) return;
      if (!response.ok) {
        status = response.status === 409 ? '비슷한 제안이 최근에 접수됐어요.'
          : response.status === 413 ? '제안의 전체 용량이 너무 커요. 내용을 줄여 다시 보내 주세요.'
          : response.status === 429 ? '요청이 많아요. 잠시 후 다시 시도해 주세요.'
          : '제안을 보내지 못했어요. 다시 시도해 주세요.';
        return;
      }
      const data = await response.json();
      signal.throwIfAborted();
      if (!active) return;
      if (!isCredential(data)) {
        status = copy('접수는 되었지만 조회 정보가 올바르지 않아요. 서버 응답을 확인해 주세요.', 'Submitted, but the returned lookup details were invalid.');
        return;
      }
      authorId = data.id;
      authorToken = data.token;
      showAuthorToken = false;
      ownSuggestion = null;
      lookupMessage = '';
      const stored = storeCredential({ id: authorId, token: authorToken });
      if (title === draft.title && description === draft.description && context === draft.context) {
        title = ''; description = ''; context = '';
      }
      status = copy('제안을 접수했어요. 아래 조회 정보를 안전한 곳에 보관해 주세요.', 'Suggestion received. Keep the lookup details below somewhere safe.');
      if (!stored) status = copy('제안은 접수됐지만 조회 정보를 이 탭에 추가하지 못했어요. ID와 토큰을 따로 보관해 주세요.', 'Suggestion received, but the lookup details could not be saved in this tab. Keep a separate copy of the ID and token.');
    } catch {
      if (active) status = copy('제안 접수 여부를 확인하지 못했어요. 작성한 내용은 그대로 남아 있어요.',
        'Could not confirm receipt. Your draft is still here.');
    } finally { if (active) submitBusy = false; }
  }

  async function lookup() {
    if (lookupBusy) return;
    const id = authorId.trim(), token = authorToken.trim();
    if (!id || !token) { lookupMessage = copy('제보 ID와 조회 토큰을 입력해 주세요.', 'Enter your suggestion ID and lookup token.'); return; }
    lookupBusy = true; lookupMessage = ''; ownSuggestion = null;
    const current = () => active && id === authorId.trim() && token === authorToken.trim();
    try {
      const response = await fetch(`${base}/api/v1/suggestions/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: requestSignal(), cache: 'no-store',
      });
      if (!current()) return;
      if (!response.ok) {
        lookupMessage = response.status === 401
          ? copy('ID와 토큰을 확인해 주세요. 둘 다 있어야 본인 제보를 조회할 수 있어요.', 'Check the ID and token. Both are required to view your submission.')
          : copy('제보 현황을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'Could not load your submission. Please try again shortly.');
        return;
      }
      const data = await response.json();
      if (!current()) return;
      if (typeof data?.id !== 'string' || typeof data.status !== 'string') {
        lookupMessage = copy('제보 현황 응답을 확인할 수 없어요.', 'The submission status response was invalid.');
        return;
      }
      ownSuggestion = data as OwnSuggestion;
      lookupMessage = storeCredential({ id, token })
        ? copy('제보 현황을 불러왔어요.', 'Submission status loaded.')
        : copy('제보 현황을 불러왔어요. 조회 정보는 따로 보관해 주세요.', 'Submission status loaded. Keep a separate copy of the lookup details.');
    } catch {
      if (current()) lookupMessage = copy('연결하지 못했어요. 다시 시도해 주세요.', 'Could not connect. Please try again.');
    } finally { if (active) lookupBusy = false; }
  }

  function validIssueUrl(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' ? url.href : null;
    } catch { return null; }
  }

  function statusLabel(value: string) {
    const labels: Record<string, [string, string]> = {
      pending: ['검토 대기', 'Pending review'],
      approved: ['승인', 'Approved'],
      rejected: ['반영하지 않음', 'Not planned'],
      merged: ['다른 제보와 통합', 'Merged with another suggestion'],
    };
    return labels[value] ? copy(...labels[value]) : value;
  }

  onMount(() => {
    try {
      const saved = sessionStorage.getItem(credentialKey);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        const entries = (Array.isArray(parsed) ? parsed : [parsed]).filter(isCredential);
        const ids = new Set<string>();
        savedCredentials = entries.filter(({ id }) => {
          if (ids.has(id)) return false;
          ids.add(id);
          return true;
        }).slice(0, credentialLimit);
        if (savedCredentials.length) selectCredential(savedCredentials[0].id);
        else sessionStorage.removeItem(credentialKey);
      }
    } catch { credentialSaveFailed = true; }
    void search();
    return () => { active = false; controller.abort(); };
  });
</script>

{#if available}
  <details class="suggestions" bind:open>
    <summary>{copy('만들어주세요', 'Suggest a feature')}</summary>
    <div inert={!open}>
      <form class="search" onsubmit={(event) => { event.preventDefault(); void search(); }}>
        <label>{copy('공개 제안 검색', 'Search public suggestions')}<input type="search" maxlength="100" bind:value={query} /></label>
        <button type="submit" disabled={searchBusy}><Icon name="search" /> {copy('검색', 'Search')}</button>
      </form>
      {#if listLoadFailed}
        <p role="alert">{copy('공개 제안 목록을 불러오지 못했어요.', 'Could not load public suggestions.')}</p>
        <button type="button" onclick={() => search()} disabled={searchBusy}>{copy('목록 다시 불러오기', 'Reload suggestions')}</button>
      {/if}
      {#if suggestions.length}
        <ul>{#each suggestions as item (item.id)}<li><strong>{item.title}</strong><p>{item.description}</p>{#if item.context}<small>{item.context}</small>{/if}</li>{/each}</ul>
        {#if cursor}<button type="button" onclick={() => search(true)} disabled={searchBusy}>{copy('더 보기', 'Load more')}</button>{/if}
      {:else if listLoaded && !listLoadFailed}<p>{copy('공개된 제안이 없어요.', 'No public suggestions.')}</p>{/if}
      <form class="submit" onsubmit={(event) => { event.preventDefault(); void submit(); }}>
        <h3>{copy('새 제안', 'New suggestion')}</h3>
        <label>{copy('제목', 'Title')}<input required maxlength="100" bind:value={title} /></label>
        <label>{copy('내용', 'Description')}<textarea required maxlength="2000" rows="4" bind:value={description}></textarea></label>
        <label>{copy('어떻게 사용하면 좋을까요? (선택)', 'How would you use it? (optional)')}<textarea maxlength="500" rows="2" bind:value={context}></textarea></label>
        <p>{copy('개인정보를 입력하지 마세요. 제안은 검토 후 공개될 수 있어요.', 'Do not include personal information. Suggestions may be published after review.')}</p>
        <button type="submit" disabled={submitBusy}>{copy('제안 보내기', 'Send suggestion')}</button>
      </form>

      <section class="author-lookup" aria-labelledby="author-lookup-heading">
        <h3 id="author-lookup-heading">{copy('내 제보 현황 확인', 'Check your submission')}</h3>
        <p>{copy('접수 후 받은 제보 ID와 조회 토큰으로 본인 제보의 상태와 공개 답변을 확인할 수 있어요. 이 탭의 세션에 임시 저장되며 탭이나 브라우저를 닫으면 사라져요. 토큰 보기를 눌러 복사해 안전한 곳에 따로 보관할 수 있어요. 토큰은 주소나 분석 정보에 포함되지 않아요.', 'Use the suggestion ID and lookup token from submission to view its status and public response. They are kept in this tab session and are cleared when the tab or browser session ends. Turn on Show token to copy it and keep a separate safe copy. The token is never added to the URL or analytics.')}</p>
        {#if savedCredentials.length}
          <label>{copy('이 탭에 보관한 제보', 'Suggestions saved in this tab')}
            <select value={authorId} onchange={(event) => selectCredential(event.currentTarget.value)}>
              <option value="">{copy('직접 입력', 'Enter manually')}</option>
              {#each savedCredentials as credential (credential.id)}<option value={credential.id}>{credential.id}</option>{/each}
            </select>
          </label>
        {/if}
        <label>{copy('제보 ID', 'Suggestion ID')}<input autocomplete="off" spellcheck="false" bind:value={authorId} /></label>
        <label>{copy('조회 토큰', 'Lookup token')}<input type={showAuthorToken ? 'text' : 'password'} autocomplete="off" spellcheck="false" bind:value={authorToken} /></label>
        <button type="button" class="secondary-button" onclick={() => showAuthorToken = !showAuthorToken}>{showAuthorToken ? copy('토큰 숨기기', 'Hide token') : copy('토큰 보기', 'Show token')}</button>
        <div class="lookup-actions">
          <button type="button" disabled={lookupBusy} onclick={() => lookup()}>{copy('현황 조회', 'Check status')}</button>
          <button type="button" onclick={forgetCredential}>{copy('저장 정보 지우기', 'Forget saved details')}</button>
        </div>
        {#if credentialSaveFailed}<p class="notice">{copy('브라우저 저장을 사용할 수 없어요. ID와 토큰을 직접 안전한 곳에 보관해 주세요.', 'Browser storage is unavailable. Save the ID and token somewhere safe.')}</p>{/if}
        <p role="status" aria-live="polite">{lookupMessage}</p>
        {#if ownSuggestion}
          <article class="own-status">
            <h4>{ownSuggestion.title}</h4>
            <p class="status-chip">{copy('상태', 'Status')}: {statusLabel(ownSuggestion.status)}</p>
            {#if ownSuggestion.public_response}<section aria-label={copy('공개 답변', 'Public response')}><h5>{copy('공개 답변', 'Public response')}</h5><p>{ownSuggestion.public_response}</p></section>{/if}
            {#if validIssueUrl(ownSuggestion.issue_url)}<p><a href={validIssueUrl(ownSuggestion.issue_url) ?? ''} target="_blank" rel="noopener noreferrer">{copy('관련 이슈 보기', 'View related issue')}</a></p>{/if}
          </article>
        {/if}
      </section>
      <p role="status" aria-live="polite">{localizeStatus(status, $mainLocale)}</p>
    </div>
  </details>
{/if}

<style>
  .suggestions{margin:8px 0 0;max-width:600px;min-width:0;overflow-wrap:anywhere;border-top:1px solid var(--line)}
  summary{cursor:pointer;font-size:14px;font-weight:650;min-height:48px;align-content:center}
  form,label{display:grid;gap:6px} form{margin:12px 0 20px} label{font-size:13px;font-weight:650;color:var(--muted)}
  input,textarea,select{box-sizing:border-box;width:100%;min-width:0;min-height:44px;padding:8px 10px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:14px}
  textarea{resize:vertical}
  input:focus-visible,textarea:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
  button{min-height:44px;padding:8px 14px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:14px;font-weight:650;cursor:pointer;transition:background-color var(--motion-duration) var(--motion-easing),color var(--motion-duration) var(--motion-easing),border-color var(--motion-duration) var(--motion-easing)}
  button:hover:not(:disabled){background:var(--soft);border-color:var(--ink)}
  button:active:not(:disabled){background:var(--ink);color:var(--surface)}
  button:disabled{opacity:.6;cursor:wait} ul{list-style:none;padding:0;margin:12px 0} li{border-top:1px solid var(--line);padding:12px 0} li p{white-space:pre-wrap;margin:4px 0} small{color:var(--muted);font-size:12px}
  .submit,.author-lookup{border-top:1px solid var(--line);padding-top:16px}
  .submit h3,.author-lookup h3{font-size:16px}
  .submit p,.author-lookup>p{font-size:12px;line-height:1.5;color:var(--muted);margin:4px 0 12px}
  .search button,.lookup-actions{justify-self:start}
  .lookup-actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
  .notice{padding:8px;border:1px solid var(--line)}
  .own-status{margin-top:14px;padding:12px;border:1px solid var(--line);overflow-wrap:anywhere}
  .own-status h4{margin:0 0 8px}.own-status h5{margin:12px 0 4px}.own-status p{white-space:pre-wrap}
  .status-chip{font-weight:650}
  .own-status a{color:var(--ink);text-underline-offset:3px}
  @media(max-width:500px){.search button,.lookup-actions button{width:100%}}
</style>
