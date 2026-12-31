<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { mainLocale } from './main-locale';
  import { localizeStatus } from './main-messages';
  import { credentialKey, credentialLimit, isCredential, migrateCredentials, readCredentials, writeCredentials, type SavedCredential } from './suggestion-credentials';

  export let standalone = false;

  type Suggestion = { id: string; title: string; description: string; context: string | null; public_response?: string | null; issue_url?: string | null };
  type OwnSuggestion = {
    id: string; title: string; description: string; context: string | null;
    status: 'pending' | 'approved' | 'rejected' | 'merged' | string;
    public_response?: string | null; issue_url?: string | null;
  };
  const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
  const requestTimeoutMs = 10_000;
  let available = false, searchBusy = false, submitBusy = false, lookupBusy = false, open = standalone;
  let serviceDisabled = false;
  let standaloneSection: 'public' | 'mine' = 'public';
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
  let legacyCredentials: SavedCredential[] = [];
  let ownRows: Record<string, OwnSuggestion | 'error'> = {};
  let ownBusy = false;
  let ownController: AbortController | null = null;
  let advancedOpen = false;
  let confirmForgetAll = false;

  let copy: (ko: string, en: string) => string;
  function translator(locale: string) {
    return (ko: string, en: string) => locale === 'en' ? en : ko;
  }
  $: copy = translator($mainLocale);
  const requestSignal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(requestTimeoutMs)]);

  function saveCredentials(change: (entries: SavedCredential[]) => SavedCredential[] | null) {
    try {
      const next = change(readCredentials(localStorage));
      if (next === null) return false;
      writeCredentials(localStorage, next);
      savedCredentials = next;
      credentialSaveFailed = false;
      return true;
    } catch {
      credentialSaveFailed = true;
      return false;
    }
  }

  function storeCredential(credential: SavedCredential) {
    return saveCredentials(entries => {
      const other = entries.filter(({ id }) => id !== credential.id);
      return other.length >= credentialLimit ? null : [credential, ...other];
    });
  }

  function selectCredential(id: string) {
    const selected = savedCredentials.find((credential) => credential.id === id);
    authorId = selected?.id ?? '';
    authorToken = selected?.token ?? '';
    showAuthorToken = false;
    ownSuggestion = null;
    lookupMessage = '';
  }

  function forgetCredential(id = authorId.trim()) {
    if (legacyCredentials.some(entry => entry.id === id)) {
      const remaining = legacyCredentials.filter(entry => entry.id !== id);
      try { writeCredentials(sessionStorage, remaining); legacyCredentials = remaining; }
      catch { credentialSaveFailed = true; return; }
    }
    if (!saveCredentials(entries => entries.filter(credential => credential.id !== id))) {
      lookupMessage = copy('저장 정보를 지우지 못했어요.', 'Could not forget the saved details.');
      return;
    }
    if (authorId === id) selectCredential('');
    void refreshOwn();
  }

  function forgetAll() {
    try { writeCredentials(sessionStorage, []); }
    catch {
      if (legacyCredentials.length) { credentialSaveFailed = true; return; }
    }
    legacyCredentials = [];
    if (!saveCredentials(() => [])) return;
    confirmForgetAll = false;
    selectCredential('');
    void refreshOwn();
  }

  async function readOwn(id: string, token: string, signal: AbortSignal) {
    const response = await fetch(`${base}/api/v1/suggestions/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store',
    });
    if (!response.ok) return { status: response.status };
    const data = await response.json();
    if (data?.id !== id || typeof data.title !== 'string' || typeof data.status !== 'string') return { status: 502 };
    return { status: 200, data: data as OwnSuggestion };
  }

  async function refreshOwn() {
    ownController?.abort();
    const run = new AbortController();
    ownController = run;
    ownRows = {};
    ownBusy = savedCredentials.length > 0;
    try {
      for (const { id, token } of savedCredentials) {
        if (run.signal.aborted) break;
        let result: Awaited<ReturnType<typeof readOwn>> | undefined;
        try {
          result = await readOwn(id, token, AbortSignal.any([run.signal, requestSignal()]));
        } catch { /* Show an inline retry for this entry. */ }
        if (run.signal.aborted || !active) return;
        ownRows = { ...ownRows, [id]: result?.data ?? 'error' };
        if (result?.status === 429) break;
      }
    } finally { if (!run.signal.aborted && active) ownBusy = false; }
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
        if (!available && error?.code === 'suggestions_disabled') { serviceDisabled = true; return; }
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

  let pendingSubmission: SavedCredential | undefined;

  async function submit() {
    if (submitBusy) return;
    if (!title.trim() || !description.trim()) { status = copy('제목과 내용을 입력해 주세요.', 'Enter a title and description.'); return; }
    submitBusy = true; status = '';
    const draft = { title, description, context };
    const payload = { title: title.trim(), description: description.trim(), context: context.trim() || null };
    try {
      let credential: SavedCredential | undefined;
      if (globalThis.crypto?.subtle) {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
        if (!active) return;
        const draftKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        credential = savedCredentials.find(entry => entry.pendingDraft === draftKey);
        if (!credential && pendingSubmission?.pendingDraft === draftKey) credential = pendingSubmission;
        if (!credential) {
          const random = (size: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(size))))
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
          credential = { id: random(18), token: random(32), pendingDraft: draftKey };
          pendingSubmission = storeCredential(credential) ? undefined : credential;
        }
      }
      const signal = requestSignal();
      const response = await fetch(`${base}/api/v1/suggestions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, id: credential?.id, token: credential?.token }),
        signal, cache: 'no-store',
      });
      signal.throwIfAborted();
      if (!active) return;
      if (!response.ok) {
        if (credential && response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
          pendingSubmission = undefined;
          saveCredentials(entries => entries.filter(entry => entry.id !== credential?.id));
        }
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
      pendingSubmission = undefined;
      if (credential && (data.id !== credential.id || data.token !== credential.token)) {
        saveCredentials(entries => entries.filter(entry => entry.id !== credential?.id));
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
      status = copy('제안을 접수했어요. 내 제보에서 확인할 수 있어요.', 'Suggestion received. You can find it under My submissions.');
      if (stored) { if (!standalone || standaloneSection === 'mine') void refreshOwn(); }
      else {
        if (standalone) standaloneSection = 'mine';
        advancedOpen = true;
        status = copy('제안은 접수됐어요. 저장 공간이 없거나 브라우저가 저장을 막았어요. 아래에서 ID와 토큰을 복사해 주세요.', 'Suggestion received. Storage is full or unavailable. Copy the ID and token below.');
      }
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
      const response = await readOwn(id, token, requestSignal());
      if (!current()) return;
      if (!response.data) {
        lookupMessage = response.status === 401
          ? copy('ID와 토큰을 확인해 주세요. 둘 다 있어야 본인 제보를 조회할 수 있어요.', 'Check the ID and token. Both are required to view your submission.')
          : copy('제보 현황을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.', 'Could not load your submission. Please try again shortly.');
        return;
      }
      ownSuggestion = response.data;
      const stored = isCredential({ id, token }) && storeCredential({ id, token });
      if (stored) ownRows = { ...ownRows, [id]: response.data };
      lookupMessage = stored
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

  function restoreCredentials() {
    try {
      savedCredentials = readCredentials(localStorage);
      legacyCredentials = readCredentials(sessionStorage);
      const { entries, remaining } = migrateCredentials(localStorage, sessionStorage);
      savedCredentials = entries; legacyCredentials = remaining;
    } catch {
      credentialSaveFailed = true;
      try { legacyCredentials = readCredentials(sessionStorage); } catch { /* Storage is blocked. */ }
    }
  }

  function togglePanel(isOpen: boolean) {
    if (isOpen) void refreshOwn();
    else {
      ownController?.abort();
      showAuthorToken = false;
      confirmForgetAll = false;
    }
  }
  $: togglePanel(open && (!standalone || standaloneSection === 'mine'));

  onMount(() => {
    restoreCredentials();
    function storageChanged(event: StorageEvent) {
      if (event.key !== credentialKey && event.key !== null) return;
      const matchesSelection = (entry: SavedCredential) => entry.id === authorId.trim() && entry.token === authorToken.trim();
      const wasSaved = savedCredentials.some(matchesSelection);
      try {
        if (event.storageArea !== localStorage) return;
        savedCredentials = readCredentials(localStorage);
      } catch { return; }
      // Unrelated writes must not discard an unsaved receipt or manually
      // entered lookup. Still remove a previously saved credential on deletion
      // or replacement, including when only its token has changed.
      if (wasSaved && !savedCredentials.some(matchesSelection)) selectCredential('');
      if (open && (!standalone || standaloneSection === 'mine')) void refreshOwn();
    }
    window.addEventListener('storage', storageChanged);
    void search();
    return () => { active = false; controller.abort(); ownController?.abort(); window.removeEventListener('storage', storageChanged); };
  });
</script>

{#if standalone && !available}
  <p role="status">{serviceDisabled ? copy('제안 기능을 현재 이용할 수 없어요.', 'Suggestions are currently unavailable.') : copy('제안 기능을 불러오는 중이에요.', 'Loading suggestions.')}</p>
{/if}
{#if available}
  <details class="suggestions" bind:open>
    <summary>{copy('만들어주세요', 'Suggest a feature')}</summary>
    <div inert={!open}>
      {#if standalone}<nav class="suggestion-sections" aria-label={copy('제보 메뉴', 'Suggestions menu')}><button type="button" aria-pressed={standaloneSection === 'public'} onclick={() => standaloneSection = 'public'}>{copy('공개 제안', 'Public suggestions')}</button><button type="button" aria-pressed={standaloneSection === 'mine'} onclick={() => standaloneSection = 'mine'}>{copy('내 제보', 'My submissions')}</button></nav>{/if}
      <div hidden={standalone && standaloneSection !== 'public'}>
      <form class="search" onsubmit={(event) => { event.preventDefault(); void search(); }}>
        <label>{copy('공개 제안 검색', 'Search public suggestions')}<input type="search" maxlength="100" bind:value={query} /></label>
        <button type="submit" disabled={searchBusy}><Icon name="search" /> {copy('검색', 'Search')}</button>
      </form>
      {#if listLoadFailed}
        <p role="alert">{copy('공개 제안 목록을 불러오지 못했어요.', 'Could not load public suggestions.')}</p>
        <button type="button" onclick={() => search()} disabled={searchBusy}>{copy('목록 다시 불러오기', 'Reload suggestions')}</button>
      {/if}
      {#if suggestions.length}
        <ul>{#each suggestions as item (item.id)}<li><strong>{item.title}</strong><p>{item.description}</p>{#if item.context}<small>{item.context}</small>{/if}{#if item.public_response}<p>{copy('공개 답변', 'Public response')}: {item.public_response}</p>{/if}{#if validIssueUrl(item.issue_url)}<a href={validIssueUrl(item.issue_url) ?? ''} target="_blank" rel="noopener noreferrer">{copy('관련 이슈 보기', 'View related issue')}</a>{/if}</li>{/each}</ul>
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

      </div>

      <section class="author-lookup" aria-labelledby="author-lookup-heading" hidden={standalone && standaloneSection !== 'mine'}>
        <h3 id="author-lookup-heading">{copy('내 제보', 'My submissions')}</h3>
        <p>{copy('조회 정보는 이 브라우저에 저장돼요. 공용 기기에서는 사용 후 지워 주세요. 브라우저 데이터를 지우면 조회 정보도 사라져요.', 'Lookup details stay in this browser. Remove them after using a shared device. Clearing browser data also removes them.')}</p>
        {#if ownBusy}<p role="status">{copy('제보 현황을 불러오는 중이에요.', 'Loading submissions.')}</p>{/if}
        {#each savedCredentials as credential (credential.id)}
          {@const item = ownRows[credential.id]}
          {#if item && item !== 'error'}
            <article class="own-status">
              <h4>{item.title}</h4>
              <p class="status-chip">{statusLabel(item.status)}</p>
              {#if item.public_response}<section aria-label={copy('공개 답변', 'Public response')}><h5>{copy('공개 답변', 'Public response')}</h5><p>{item.public_response}</p></section>{/if}
              {#if validIssueUrl(item.issue_url)}<p><a href={validIssueUrl(item.issue_url) ?? ''} target="_blank" rel="noopener noreferrer">{copy('관련 이슈 보기', 'View related issue')}</a></p>{/if}
              <button type="button" aria-label={copy(`${item.title} 조회 정보 지우기`, `Forget lookup for ${item.title}`)} onclick={() => forgetCredential(credential.id)}>{copy('조회 정보 지우기', 'Forget lookup')}</button>
            </article>
          {:else if !ownBusy}
            <p>{copy('저장된 제보의 현황을 불러오지 못했어요.', 'Could not load a saved submission.')}</p>
          {/if}
        {:else}
          <p>{copy('이 브라우저에 저장된 제보가 없어요.', 'No submissions are saved in this browser.')}</p>
        {/each}
        {#if savedCredentials.length || legacyCredentials.length}
          <div class="lookup-actions">
            {#if savedCredentials.length}<button type="button" disabled={ownBusy} onclick={() => refreshOwn()}>{copy('현황 새로고침', 'Refresh status')}</button>{/if}
            <button type="button" onclick={() => confirmForgetAll = !confirmForgetAll}>{copy('조회 정보 모두 지우기', 'Forget all lookups')}</button>
          </div>
        {/if}
        {#if confirmForgetAll}
          <p>{copy('이 브라우저의 조회 정보를 모두 지울까요?', 'Remove all lookup details from this browser?')}</p>
          <div class="lookup-actions">
            <button type="button" onclick={forgetAll}>{copy('모두 지우기', 'Forget all')}</button>
            <button type="button" onclick={() => confirmForgetAll = false}>{copy('취소', 'Cancel')}</button>
          </div>
        {/if}
        {#if credentialSaveFailed}<p class="notice" role="status">{copy('브라우저 저장을 사용할 수 없어요. ID와 토큰을 따로 보관해 주세요.', 'Browser storage is unavailable. Save the ID and token somewhere safe.')}</p>{/if}
        <details bind:open={advancedOpen}>
          <summary>{copy('조회 정보 복사·불러오기', 'Copy or restore lookup details')}</summary>
          {#if legacyCredentials.length}
            <p>{copy('옮기지 못한 이전 탭의 조회 정보가 있어요. 아래에서 선택해 복사하거나 확인할 수 있어요.', 'Some lookup details could not be moved from this tab. Select an entry to copy or check it.')}</p>
            <label>{copy('이전 탭에 남은 제보', 'Previous tab lookups')}<select onchange={(event) => {
              const entry = legacyCredentials[Number(event.currentTarget.value) - 1];
              selectCredential('');
              if (entry) { authorId = entry.id; authorToken = entry.token; }
            }}><option value="">{copy('선택', 'Select')}</option>
              {#each legacyCredentials as entry, i}<option value={i + 1}>{entry.id}</option>{/each}
            </select></label>
          {/if}
        {#if savedCredentials.length}
          <label>{copy('이 브라우저에 보관한 제보', 'Suggestions saved in this browser')}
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
          <button type="button" disabled={!authorId || !authorToken} onclick={async () => {
            try {
              await navigator.clipboard.writeText(`${authorId.trim()}\n${authorToken.trim()}`);
              lookupMessage = copy('ID와 토큰을 복사했어요.', 'Lookup details copied.');
            } catch { lookupMessage = copy('복사하지 못했어요. ID와 토큰을 직접 복사해 주세요.', 'Could not copy. Copy the ID and token manually.'); }
          }}>{copy('ID와 토큰 복사', 'Copy ID and token')}</button>
          {#if savedCredentials.some(entry => entry.id === authorId) || legacyCredentials.some(entry => entry.id === authorId)}
            <button type="button" onclick={() => forgetCredential()}>{copy('이 조회 정보 지우기', 'Forget these lookup details')}</button>
          {/if}
        </div>
        <p role="status" aria-live="polite">{lookupMessage}</p>
        {#if ownSuggestion}
          <article class="own-status">
            <h4>{ownSuggestion.title}</h4>
            <p class="status-chip">{copy('상태', 'Status')}: {statusLabel(ownSuggestion.status)}</p>
            {#if ownSuggestion.public_response}<section aria-label={copy('공개 답변', 'Public response')}><h5>{copy('공개 답변', 'Public response')}</h5><p>{ownSuggestion.public_response}</p></section>{/if}
            {#if validIssueUrl(ownSuggestion.issue_url)}<p><a href={validIssueUrl(ownSuggestion.issue_url) ?? ''} target="_blank" rel="noopener noreferrer">{copy('관련 이슈 보기', 'View related issue')}</a></p>{/if}
          </article>
        {/if}
        </details>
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
  input:focus-visible,textarea:focus-visible,select:focus-visible,button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
  button{min-height:44px;padding:8px 14px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;font-size:14px;font-weight:650;cursor:pointer;transition:background-color var(--motion-duration) var(--motion-easing),color var(--motion-duration) var(--motion-easing),border-color var(--motion-duration) var(--motion-easing)}
  button:hover:not(:disabled){background:var(--soft);border-color:var(--ink)}
  button:active:not(:disabled){background:var(--ink);color:var(--surface)}
  button:disabled{opacity:.6;cursor:wait} ul{list-style:none;padding:0;margin:12px 0} li{border-top:1px solid var(--line);padding:12px 0} li p{white-space:pre-wrap;margin:4px 0} small{color:var(--muted);font-size:12px}
  .submit,.author-lookup{border-top:1px solid var(--line);padding-top:16px}
  .submit h3,.author-lookup h3{font-size:16px}
  .submit p,.author-lookup>p{font-size:12px;line-height:1.5;color:var(--muted);margin:4px 0 12px}
  .search button,.submit button,.lookup-actions{justify-self:start}
  .suggestion-sections{display:flex;border:1px solid var(--line);margin:8px 0 16px}
  .suggestion-sections button{flex:1;border:0}
  .suggestion-sections button+button{border-left:1px solid var(--line)}
  .suggestion-sections button[aria-pressed=true]{background:var(--ink);color:var(--surface)}
  .suggestion-sections button:focus-visible{position:relative;z-index:1}
  .lookup-actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
  .notice{padding:8px;border:1px solid var(--line)}
  .own-status{margin-top:14px;padding:12px;border:1px solid var(--line);overflow-wrap:anywhere}
  .own-status h4{margin:0 0 8px}.own-status h5{margin:12px 0 4px}.own-status p{white-space:pre-wrap}
  .status-chip{font-weight:650}
  .own-status a{color:var(--ink);text-underline-offset:3px}
  @media(max-width:500px){.search button,.submit button,.lookup-actions button{width:100%}input,textarea,select{font-size:16px}}
</style>
