import { readLocale } from './locale';

type SuggestionStatus = 'pending' | 'approved' | 'rejected' | 'merged';
type DraftField = 'reviewer_note' | 'public_response' | 'issue_url';

interface Suggestion {
  id: string;
  title: string;
  description: string;
  context: string | null;
  status: SuggestionStatus;
  created_at: string;
  reviewed_at: string | null;
  merged_into: string | null;
  reviewer_note: string | null;
  public_response: string | null;
  issue_url: string | null;
  public_listing_enabled?: number;
}

interface SuggestionPage {
  suggestions: Suggestion[];
  nextCursor: string | null;
  preservesReviewerNote?: boolean;
}

export function mountSuggestions(container: HTMLElement, token: string, base: string): () => void {
  let english = false;
  try { english = readLocale(localStorage) === 'en'; } catch { /* Use Korean without storage. */ }
  const t = (ko: string, en: string) => english ? en : ko;
  const statusLabels: Record<SuggestionStatus, string> = {
    pending: t('검토 대기', 'Pending review'),
    approved: t('승인', 'Approved'),
    rejected: t('거절', 'Rejected'),
    merged: t('병합', 'Merged'),
  };
  const statuses = [
    { value: '', label: t('전체 상태', 'All statuses') },
    ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
  ];
  let adminToken = token;
  let cursor: string | null = null;
  let pageCursor: string | null = null;
  let previousCursors: (string | null)[] = [];
  let selectedStatus: SuggestionStatus | '' = '';
  let busy = false;
  let disposed = false;
  let preservesReviewerNote = false;
  const drafts = new Map<string, Partial<Record<DraftField, string>>>();
  const listingDrafts = new Map<string, boolean>();
  const controllers = new Set<AbortController>();
  const doc = container.ownerDocument;

  const root = doc.createElement('section');
  root.lang = english ? 'en' : 'ko';
  root.setAttribute('aria-label', t('기능 제안 관리', 'Manage suggestions'));
  const heading = doc.createElement('h2');
  heading.textContent = t('기능 제안 관리', 'Manage suggestions');
  const form = doc.createElement('form');
  const statusLabel = doc.createElement('label');
  statusLabel.textContent = t('상태 필터', 'Status filter');
  const statusSelect = doc.createElement('select');
  statusSelect.setAttribute('aria-label', t('상태 필터', 'Status filter'));
  for (const optionData of statuses) {
    const option = doc.createElement('option');
    option.value = optionData.value;
    option.textContent = optionData.label;
    statusSelect.append(option);
  }
  statusLabel.append(statusSelect);
  const refreshButton = doc.createElement('button');
  refreshButton.type = 'submit';
  refreshButton.textContent = t('조회', 'Apply');
  form.append(statusLabel, refreshButton);

  const state = doc.createElement('p');
  state.setAttribute('role', 'status');
  state.setAttribute('aria-live', 'polite');
  const list = doc.createElement('div');
  const moreButton = doc.createElement('button');
  moreButton.type = 'button';
  moreButton.textContent = t('다음 페이지', 'Next page');
  moreButton.hidden = true;
  const previousButton = doc.createElement('button'); previousButton.type = 'button'; previousButton.textContent = t('이전 페이지', 'Previous page'); previousButton.hidden = true;
  root.append(heading, form, state, list, previousButton, moreButton);
  container.replaceChildren(root);

  function makeButton(label: string, action: () => void) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', action);
    return button;
  }

  function bindDraft(item: Suggestion, field: DraftField, input: HTMLInputElement | HTMLTextAreaElement) {
    input.value = drafts.get(item.id)?.[field] ?? item[field] ?? '';
    input.addEventListener('input', () => {
      drafts.set(item.id, { ...drafts.get(item.id), [field]: input.value });
    });
  }

  function clearSavedDrafts(id: string, payload: Partial<Record<DraftField, string | null>>) {
    const draft = drafts.get(id);
    if (!draft) return;
    for (const field of ['reviewer_note', 'public_response', 'issue_url'] as const) {
      const value = draft[field];
      if (value !== undefined && (value.trim() || null) === payload[field]) delete draft[field];
    }
    if (!Object.keys(draft).length) drafts.delete(id);
  }

  function render(items: Suggestion[], append: boolean) {
    if (!append) list.replaceChildren();
    for (const item of items) {
      const article = doc.createElement('article');
      const title = doc.createElement('h3');
      title.textContent = item.title;
      const meta = doc.createElement('p');
      meta.textContent = `${statusLabels[item.status] ?? t('알 수 없는 상태', 'Unknown status')} · ${item.created_at}`;
      const description = doc.createElement('p');
      description.textContent = item.description;
      article.append(title, meta, description);
      if (item.context) {
        const context = doc.createElement('p');
        context.textContent = t(`사용 맥락: ${item.context}`, `Context: ${item.context}`);
        article.append(context);
      }
      if (item.reviewer_note) {
        const note = doc.createElement('p');
        note.textContent = t(`검토 메모: ${item.reviewer_note}`, `Review note: ${item.reviewer_note}`);
        article.append(note);
      }

      const noteInput = doc.createElement('input');
      noteInput.type = 'text';
      noteInput.maxLength = 500;
      bindDraft(item, 'reviewer_note', noteInput);
      noteInput.setAttribute('aria-label', t(`${item.title} 검토 메모`, `Review note for ${item.title}`));
      article.append(noteInput);

      const replyLabel = doc.createElement('label');
      replyLabel.textContent = '제보자에게 공개할 답변';
      const replyInput = doc.createElement('textarea');
      replyInput.maxLength = 750;
      bindDraft(item, 'public_response', replyInput);
      replyInput.setAttribute('aria-label', `${item.title} 공개 답변`);
      replyLabel.append(replyInput);
      const issueLabel = doc.createElement('label');
      issueLabel.textContent = '공개 GitHub 이슈 주소';
      const issueInput = doc.createElement('input');
      issueInput.type = 'url';
      issueInput.maxLength = 500;
      bindDraft(item, 'issue_url', issueInput);
      issueInput.setAttribute('aria-label', `${item.title} 공개 이슈 주소`);
      issueLabel.append(issueInput);
      const listingLabel = doc.createElement('label');
      listingLabel.className = 'admin-checkbox-label';
      const listingInput = doc.createElement('input');
      listingInput.type = 'checkbox';
      listingInput.checked = listingDrafts.get(item.id) ?? item.public_listing_enabled === 1;
      listingInput.disabled = item.public_listing_enabled === undefined;
      listingInput.addEventListener('change', () => listingDrafts.set(item.id, listingInput.checked));
      const listingText = doc.createElement('span');
      listingText.textContent = '승인된 제안 목록에 답변과 이슈 표시';
      listingLabel.append(listingInput, listingText);
      article.append(replyLabel, issueLabel, listingLabel, makeButton('공개 답변 저장', () => {
        void mutate(item, 'PATCH', {
          public_response: replyInput.value.trim() || null,
          issue_url: issueInput.value.trim() || null,
          ...(item.public_listing_enabled === undefined ? {} : { public_listing_enabled: listingInput.checked }),
        }, '공개 답변을 저장했습니다.');
      }));

      if (item.status === 'pending') {
        article.append(
          makeButton(t('승인', 'Approve'), () => void transition(item, 'approved', noteInput.value)),
          makeButton(t('거절', 'Reject'), () => void transition(item, 'rejected', noteInput.value)),
        );
        const targetSelect = doc.createElement('select');
        targetSelect.setAttribute('aria-label', t(`${item.title} 병합 대상`, `Merge target for ${item.title}`));
        const placeholder = doc.createElement('option');
        placeholder.value = '';
        placeholder.textContent = t('병합 대상 선택', 'Select a merge target');
        targetSelect.append(placeholder);
        for (const target of visibleItems.filter((candidate) => candidate.id !== item.id && candidate.status !== 'rejected' && candidate.status !== 'merged')) {
          const option = doc.createElement('option');
          option.value = target.id;
          option.textContent = target.title;
          targetSelect.append(option);
        }
        const targetId = doc.createElement('input');
        targetId.type = 'text';
        targetId.placeholder = t('다른 페이지의 병합 대상 ID', 'Merge target ID from another page');
        targetId.setAttribute('aria-label', t(`${item.title} 병합 대상 ID`, `Merge target ID for ${item.title}`));
        article.append(targetSelect, targetId, makeButton(t('병합', 'Merge'), () => {
          const target = targetId.value.trim() || targetSelect.value;
          if (!target) { state.textContent = t('병합할 제안을 선택하거나 ID를 입력해 주세요.', 'Select a suggestion or enter its ID.'); return; }
          void transition(item, 'merged', noteInput.value, target);
        }));
      } else if (item.status === 'approved') {
        article.append(makeButton(t('거절', 'Reject'), () => void transition(item, 'rejected', noteInput.value)));
      } else if (item.status === 'rejected') {
        article.append(makeButton(t('승인', 'Approve'), () => void transition(item, 'approved', noteInput.value)));
      }
      article.append(makeButton(t('삭제', 'Delete'), () => void remove(item)));
      list.append(article);
    }
  }

  let visibleItems: Suggestion[] = [];

  function beginRequest() {
    const controller = new AbortController();
    controllers.add(controller);
    return controller;
  }

  async function load(target: string | null = null, direction: 'reset' | 'next' | 'previous' | 'same' = 'reset', success?: string) {
    if (busy || disposed) return;
    busy = true;
    statusSelect.disabled = true;
    refreshButton.disabled = true;
    moreButton.disabled = true;
    previousButton.disabled = true;
    state.textContent = t('제안을 불러오는 중…', 'Loading suggestions…');
    const controller = beginRequest();
    const params = new URLSearchParams({ limit: '50' });
    if (selectedStatus) params.set('status', selectedStatus);
    if (target) params.set('cursor', target);
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/api/v1/admin/suggestions?${params}`, {
        headers: { Authorization: `Bearer ${adminToken}`, Accept: 'application/json' },
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error(response.status === 401 ? t('관리자 토큰을 확인해 주세요.', 'Check the administrator token.') : t(`제안을 불러오지 못했습니다. (${response.status})`, `Could not load suggestions. (${response.status})`));
      const data = await response.json() as SuggestionPage;
      if (!Array.isArray(data.suggestions) || (data.nextCursor !== null && typeof data.nextCursor !== 'string')) {
        throw new Error(t('서버 응답 형식이 올바르지 않습니다.', 'The server returned an invalid response.'));
      }
      if (disposed || controller.signal.aborted) return;
      if (direction === 'next') previousCursors.push(pageCursor);
      else if (direction === 'previous') previousCursors.pop();
      else if (direction === 'reset') previousCursors = [];
      pageCursor = target;
      visibleItems = data.suggestions;
      preservesReviewerNote = data.preservesReviewerNote === true;
      cursor = data.nextCursor;
      render(data.suggestions, false);
      previousButton.hidden = previousCursors.length === 0;
      moreButton.hidden = !cursor;
      state.textContent = success ?? (visibleItems.length ? t(`${visibleItems.length}건의 제안을 표시하고 있습니다.`, `Showing ${visibleItems.length} ${visibleItems.length === 1 ? 'suggestion' : 'suggestions'}.`) : t('제안이 없습니다.', 'No suggestions.'));
    } catch (error) {
      if (!disposed && !controller.signal.aborted) state.textContent = error instanceof Error ? error.message : t('제안을 불러오지 못했습니다.', 'Could not load suggestions.');
    } finally {
      controllers.delete(controller);
      busy = false;
      if (!disposed) { refreshButton.disabled = false; moreButton.disabled = false; previousButton.disabled = false; statusSelect.disabled = false; }
    }
  }

  async function transition(item: Suggestion, status: SuggestionStatus, reviewerNote: string, mergedInto?: string) {
    const action = status === 'approved' ? '승인' : status === 'rejected' ? '거절' : '병합';
    if (!window.confirm(t(`이 제안을 ${action}할까요?`, `${status === 'approved' ? 'Approve' : status === 'rejected' ? 'Reject' : 'Merge'} this suggestion?`))) return;
    const note = reviewerNote.trim() || null;
    // During rollout an older API clears the note when the field is omitted.
    const sendNote = note !== item.reviewer_note || (!preservesReviewerNote && note !== null);
    await mutate(item, 'PATCH', { status, ...(sendNote ? { reviewer_note: note } : {}), ...(mergedInto ? { merged_into: mergedInto } : {}) }, t(`${action}했습니다.`, status === 'approved' ? 'Suggestion approved.' : status === 'rejected' ? 'Suggestion rejected.' : 'Suggestions merged.'));
  }

  async function remove(item: Suggestion) {
    if (!window.confirm(t(`“${item.title}” 제안을 삭제할까요? 이 작업은 되돌릴 수 없습니다.`, `Delete “${item.title}”? This cannot be undone.`))) return;
    await mutate(item, 'DELETE', undefined, t('제안을 삭제했습니다.', 'Suggestion deleted.'));
  }

  async function mutate(item: Suggestion, method: 'PATCH' | 'DELETE', payload: (Partial<Record<DraftField, string | null>> & { status?: SuggestionStatus; merged_into?: string; public_listing_enabled?: boolean }) | undefined, success: string) {
    if (busy || disposed) return;
    busy = true;
    statusSelect.disabled = true;
    refreshButton.disabled = true;
    moreButton.disabled = true;
    state.textContent = t('변경 사항을 저장하는 중…', 'Saving changes…');
    const controller = beginRequest();
    let shouldReload = false;
    try {
      const response = await fetch(`${base.replace(/\/$/, '')}/api/v1/admin/suggestions/${encodeURIComponent(item.id)}`, {
        method,
        headers: { Authorization: `Bearer ${adminToken}`, Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) throw new Error(response.status === 401 ? t('관리자 토큰을 확인해 주세요.', 'Check the administrator token.') : response.status === 404 ? t('제안을 찾을 수 없습니다.', 'Suggestion not found.') : response.status === 400 ? t('상태 변경 조건을 확인해 주세요.', 'Check the requirements for this change.') : t(`변경을 저장하지 못했습니다. (${response.status})`, `Could not save changes. (${response.status})`));
      if (disposed || controller.signal.aborted) return;
      if (method === 'DELETE') { drafts.delete(item.id); listingDrafts.delete(item.id); }
      else if (payload) {
        clearSavedDrafts(item.id, payload);
        if (payload.public_listing_enabled === listingDrafts.get(item.id)) listingDrafts.delete(item.id);
      }
      state.textContent = success;
      shouldReload = true;
    } catch (error) {
      if (!disposed && !controller.signal.aborted) state.textContent = error instanceof Error ? error.message : t('변경을 저장하지 못했습니다.', 'Could not save changes.');
    } finally {
      controllers.delete(controller);
      busy = false;
      if (!disposed) { refreshButton.disabled = false; moreButton.disabled = false; statusSelect.disabled = false; }
    }
    if (shouldReload && !disposed) await load(pageCursor, 'same', success);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    selectedStatus = statusSelect.value as SuggestionStatus | '';
    cursor = null;
    visibleItems = [];
    void load();
  });
  moreButton.addEventListener('click', () => { if (cursor) void load(cursor, 'next'); });
  previousButton.addEventListener('click', () => { if (previousCursors.length) void load(previousCursors[previousCursors.length - 1], 'previous'); });
  void load();

  return () => {
    if (disposed) return;
    disposed = true;
    for (const controller of controllers) controller.abort();
    controllers.clear();
    adminToken = '';
    drafts.clear();
    visibleItems = [];
    cursor = null;
    container.replaceChildren();
  };
}
