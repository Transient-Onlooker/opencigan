<script lang="ts">
  import { onDestroy } from 'svelte';
  import { newRecoveryCode, readCloudSettings, saveCloudSettings, deleteCloudSettings } from './cloud-settings';
  export let schoolName: string;
  export let schoolId: string;
  export let scope: string;
  export let getBackup: () => string;
  type Summary = ReturnType<typeof import('./cloud-restore-summary').summarizeCloudRestore>;
  export let validateBackup: (text: string) => Summary;
  export let applyBackup: (text: string) => void;

  let code = '';
  let message = '';
  let busy = false;
  let preview: { text: string; revision: number; updatedAt: number; summary: Summary; local: string } | null = null;
  let previewCode = '';
  let previewSchool = '';
  let showCode = false;
  let confirmingRestore = false;
  const lifetime = new AbortController();
  onDestroy(() => lifetime.abort());
  $: invalidateOnSelection(schoolId, scope);
  function invalidateOnSelection(_school: string, _scope: string) { resetPreview(); }
  function resetPreview() { preview = null; previewCode = ''; previewSchool = ''; confirmingRestore = false; }
  function createCode() {
    if (code && !confirm('입력된 복구 코드를 새 코드로 바꿀까요? 기존 코드는 별도로 보관해 주세요.')) return;
    code = newRecoveryCode(); resetPreview(); message = '복구 코드를 안전한 곳에 저장하세요. 다른 기기에서 설정을 불러올 때 필요해요.';
  }
  async function inspect() {
    busy = true; message = ''; resetPreview();
    try {
      const selected = schoolId, currentCode = code.trim(), selectedScope = scope;
      const result = await readCloudSettings(currentCode, lifetime.signal);
      if (schoolId !== selected || scope !== selectedScope || code.trim() !== currentCode) throw new Error('학교, 학급 또는 복구 코드가 변경됐어요. 다시 확인해 주세요.');
      if (!result) { message = '저장된 설정이 없어요. 현재 설정을 저장할 수 있어요.'; return; }
      preview = { ...result, summary: validateBackup(result.text), local: getBackup() };
      previewCode = currentCode; previewSchool = selected;
    } catch (error) { message = error instanceof Error ? error.message : '설정을 확인하지 못했어요.'; }
    finally { busy = false; }
  }
  async function save() {
    busy = true; message = '';
    try {
      const currentCode = code.trim(), selected = schoolId, selectedName = schoolName, selectedScope = scope;
      const data = getBackup();
      const current = await readCloudSettings(currentCode, lifetime.signal);
      const checkCurrent = () => {
        lifetime.signal.throwIfAborted();
        if (schoolId !== selected || scope !== selectedScope || code.trim() !== currentCode || getBackup() !== data)
          throw new Error('학교, 학급 또는 설정이 변경됐어요. 다시 저장해 주세요.');
      };
      checkCurrent();
      if (current) {
        validateBackup(current.text);
        if (!confirm(`${selectedName}에 저장된 설정 (${new Date(current.updatedAt * 1000).toLocaleString()})을 현재 설정으로 바꿀까요?`)) return;
      }
      await saveCloudSettings(currentCode, data, current?.revision ?? 0, checkCurrent);
      if (!lifetime.signal.aborted && schoolId === selected && scope === selectedScope && code.trim() === currentCode) {
        resetPreview(); message = '현재 학교 설정을 클라우드에 저장했어요.';
      }
    } catch (error) { message = error instanceof Error ? error.message : '설정을 저장하지 못했어요.'; }
    finally { busy = false; }
  }
  async function remove() {
    if (busy || !preview || previewCode !== code.trim() || previewSchool !== schoolId) return;
    const pending = preview, selectedCode = previewCode, selectedSchool = schoolId, selectedScope = scope;
    if (!confirm('저장된 설정을 삭제할까요? 이 복구 코드는 다시 사용할 수 없어요.')) return;
    busy = true; message = '';
    try {
      const sameSelection = () => preview === pending && code.trim() === selectedCode && schoolId === selectedSchool && scope === selectedScope;
      await deleteCloudSettings(selectedCode, pending.revision, () => {
        lifetime.signal.throwIfAborted();
        if (!sameSelection())
          throw new Error('학교, 학급 또는 복구 코드가 변경됐어요. 다시 확인해 주세요.');
      });
      if (!lifetime.signal.aborted && sameSelection()) {
        resetPreview(); message = '클라우드 설정을 삭제했어요.';
      }
    }
    catch (error) { message = error instanceof Error ? error.message : '설정을 삭제하지 못했어요.'; }
    finally { busy = false; }
  }
  async function restore() {
    if (busy || !preview || previewCode !== code.trim() || previewSchool !== schoolId) return;
    try {
      const local = getBackup();
      if (local !== preview.local) {
        confirmingRestore = false;
        preview = { ...preview, local, summary: validateBackup(preview.text) };
        message = '이 기기의 설정이 바뀌었어요. 변경 사항을 다시 확인해 주세요.';
        return;
      }
      if (!confirmingRestore) {
        message = '';
        confirmingRestore = true;
        return;
      }
      confirmingRestore = false;
      busy = true;
      const pending = preview, selectedScope = scope;
      const latest = await readCloudSettings(previewCode, lifetime.signal);
      lifetime.signal.throwIfAborted();
      if (preview !== pending || previewCode !== code.trim() || previewSchool !== schoolId || scope !== selectedScope || getBackup() !== local) {
        resetPreview();
        message = '이 기기의 설정이 바뀌었어요. 저장된 설정을 다시 확인해 주세요.';
        return;
      }
      if (!latest || latest.revision !== pending.revision || latest.text !== pending.text) {
        resetPreview();
        message = '다른 기기에서 변경됐어요. 저장된 설정을 다시 확인해 주세요.';
        return;
      }
      applyBackup(pending.text); message = '저장된 설정을 이 기기에 적용했어요.'; resetPreview();
    }
    catch (error) { message = error instanceof Error ? error.message : '설정을 적용하지 못했어요.'; }
    finally { busy = false; }
  }
</script>

<div class="cloud-settings">
  <p>불러오기 전에 저장할 때와 같은 학교·학년·반을 선택하세요.</p>
  <p>현재 학교의 표시 설정과 교시 시각, 별도로 설정한 현재 학급 표시 설정을 암호화해 저장합니다. 알레르기와 개인 일정은 포함되지 않아요.</p>
  <p>복구 코드를 잃으면 저장된 설정을 복원할 수 없어요. 코드를 가진 사람은 설정을 읽고 변경할 수 있어요.</p>
  <label>복구 코드 <input type={showCode ? 'text' : 'password'} autocomplete="off" spellcheck="false" bind:value={code} oninput={resetPreview} /></label>
  <div class="actions">
    <button type="button" class="secondary-button" onclick={() => showCode = !showCode}>{showCode ? '복구 코드 숨기기' : '복구 코드 보기'}</button>
    <button type="button" class="secondary-button" disabled={busy} onclick={createCode}>새 코드 만들기</button>
    <button type="button" class="secondary-button" disabled={busy || !code} onclick={async () => { try { await navigator.clipboard.writeText(code); message = '복구 코드를 복사했어요.'; } catch { message = '복구 코드를 복사하지 못했어요.'; } }}>코드 복사</button>
    <button type="button" class="secondary-button" disabled={busy || !code} onclick={inspect}>저장된 설정 확인</button>
    <button type="button" class="secondary-button" disabled={busy || !code} onclick={save}>현재 설정 저장</button>
  </div>
  {#if preview && previewCode === code.trim() && previewSchool === schoolId}
    <p>학교: {schoolName} · 저장 시각: {new Date(preview.updatedAt * 1000).toLocaleString()}</p>
    {#if preview.summary.length}
      {#each preview.summary as group (group.name)}
        <details open><summary>{group.name} · {group.changes.length}개 변경</summary>
          <ul>{#each group.changes as change}<li>{change.name} · {change.action}</li>{/each}</ul>
        </details>
      {/each}
    {:else}<p>변경 사항이 없어요.</p>{/if}
    {#if confirmingRestore}
      <p role="status">{schoolName}의 이 기기 설정을 저장된 설정으로 바꿀까요?</p>
      <div class="actions">
        <button type="button" class="secondary-button" disabled={busy} onclick={() => { confirmingRestore = false; message = '불러오기를 취소했어요.'; }}>취소</button>
        <button type="button" class="secondary-button" disabled={busy} onclick={restore}>저장된 설정 적용</button>
      </div>
    {:else}
      <div class="actions"><button type="button" class="secondary-button" disabled={busy} onclick={restore}>이 기기에 불러오기</button><button type="button" class="secondary-button" disabled={busy} onclick={remove}>서버 설정 삭제</button></div>
    {/if}
  {/if}
  {#if message}<p role="status">{message}</p>{/if}
</div>

<style>
  .cloud-settings { border-top: 1px solid var(--line); margin-top: 1rem; padding-top: .5rem; }
  label { display: grid; gap: .4rem; }
  input:not([type=checkbox]) { min-width: 0; width: 100%; }
  .actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .7rem; }
  li { overflow-wrap: anywhere; }
</style>
