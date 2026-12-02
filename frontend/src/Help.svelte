<script lang="ts">
  import { onMount } from 'svelte';
  import { mainLocale } from './main-locale';
  export let label: string;
  export let text: string;
  let open = false;
  let dismissed = false;
  let hovered = false;
  $: expanded = open || (hovered && !dismissed);
  let container: HTMLDivElement;
  onMount(() => {
    const target = container;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !target.contains(event.target)) open = false;
    };
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' && window.matchMedia('(hover: hover)').matches) {
        dismissed = false;
        hovered = true;
      }
    };
    const leave = () => { hovered = false; dismissed = false; };
    target.addEventListener('pointerenter', enter);
    target.addEventListener('pointerleave', leave);
    document.addEventListener('pointerdown', dismissOutside);
    return () => {
      target.removeEventListener('pointerenter', enter);
      target.removeEventListener('pointerleave', leave);
      document.removeEventListener('pointerdown', dismissOutside);
    };
  });
</script>

<div class="context-help" class:help-open={expanded} bind:this={container}>
  <button type="button" aria-label={label + ($mainLocale === 'en' ? ' help' : ' 도움말')} aria-expanded={expanded} onclick={() => { open = !open; dismissed = !open; }} onblur={() => open = false} onkeydown={(event) => { if (event.key === 'Escape') { open = false; dismissed = true; } }}>ⓘ</button>
  <p>{text}</p>
</div>
