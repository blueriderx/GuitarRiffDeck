// Small control helpers shared by the main page (app.js) and the pop-out metronome/tuner windows.

// A range showing its value as "%" (text and screen readers).
export function showPct(input, out) {
  out.textContent = input.value + '%';
  input.setAttribute('aria-valuetext', input.value + '%');
  // Only ranges with a speaker button; track ranges are built detached (no parent yet) and have none.
  const box = input.closest('.vol');
  box?.classList.toggle('muted', input.value === '0');
  box?.querySelector('.vol-mute')?.setAttribute('aria-pressed', String(input.value === '0'));
}

// The speaker icon toggles mute: 0 and back to the level before.
export function muteButton(btn) {
  const range = btn.parentElement.querySelector('input[type=range]');
  btn.addEventListener('click', () => {
    if (range.value !== '0') {
      btn.dataset.prev = range.value;
      range.value = '0';
    } else range.value = btn.dataset.prev || '100';
    range.dispatchEvent(new Event('input'));
  });
}

// Theme of a pop-out window: the saved choice, else the OS (as index.html's first-paint script and app.js applyTheme).
export function applyTheme(choice) {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = choice === 'light' || choice === 'dark' ? choice : dark ? 'dark' : 'light';
}
