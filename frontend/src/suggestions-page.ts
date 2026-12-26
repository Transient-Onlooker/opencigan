import { mount } from 'svelte';
import SuggestionsPage from './SuggestionsPage.svelte';
import './standalone-theme';
import './suggestions-page.css';
import './disclosures.css';

function applyMotionPreference() {
  try { document.documentElement.dataset.motion = localStorage.getItem('opensigan-animations') === 'off' ? 'off' : 'on'; }
  catch { document.documentElement.dataset.motion = 'on'; }
}
applyMotionPreference();
window.addEventListener('storage', event => { if (event.key === 'opensigan-animations' || event.key === null) applyMotionPreference(); });

mount(SuggestionsPage, { target: document.getElementById('suggestions-app')! });
