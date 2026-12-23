// The colours, layouts and candles the user can pick. The colours themselves are in style.css. Loaded in <head>, so a page opens in the saved look.
const LOOKS = { paper: 'White, grey and black', smoke: 'Smoke black', black: 'Pure black', red: 'Red, white and black', steel: 'Deep sea and silver', navy: 'Navy, grey and orange', green: 'Black, green and white', crimson: 'Charcoal and dark red', slate: 'Midnight and slate blue' };
const LAYOUTS = { tiles: ['Tiles and gauges', 'M2 3h44v4H2zM2 10h30v19H2zM35 10h11v4H35zM35 16h11v4H35zM35 22h11v7H35z'], rail: ['Icon bar', 'M2 3h5v26H2zM10 3h36v4H10zM10 10h22v19H10zM35 10h11v19H35z'], trade: ['Trade desk', 'M2 3h44v4H2zM2 10h29v3H2zM2 16h29v13H2zM34 10h12v19H34z'], focus: ['Big chart', 'M2 3h44v3H2zM2 9h44v20H2z'], left: ['Tools left', 'M2 3h44v5H2zM2 11h10v18H2zM15 11h31v18H15z'],
  top: ['Tools right', 'M2 3h44v5H2zM2 11h31v18H2zM36 11h10v18H36z'], side: ['Side menu', 'M2 3h9v26H2zM14 3h22v26H14zM39 3h7v26h-7z'], wide: ['Tools below', 'M2 3h44v5H2zM2 11h44v12H2zM2 26h13v3H2zM18 26h13v3H18zM34 26h12v3H34z'] };
const CANDLES = { capsule: ['Capsule', 'M10 7a4 4 0 0 1 8 0v18a4 4 0 0 1-8 0zM12 11v10a2 2 0 0 0 4 0V11a2 2 0 0 0-4 0zM29 9a4 4 0 0 1 8 0v12a4 4 0 0 1-8 0zM31 12v6a2 2 0 0 0 4 0v-6a2 2 0 0 0-4 0z'],
  neon: ['Neon', 'M14 2h2v5h5v18h-5v5h-2v-5H9V7h5zM11 9v14h8V9zM32 4h2v5h5v13h-5v5h-2v-5h-5V9h5zM29 11v9h8v-9z'],
  strength: ['Strength', 'M9 5h9v22H9zM22 13h5v7h-5zM31 9h8v14h-8z'],
  smooth: ['Smooth trend', 'M4 21h6v8H4zM12 17h6v9h-6zM20 13h6v9h-6zM28 8h6v9h-6zM36 3h6v9h-6z'],
  classic: ['Classic', 'M14 3h2v5h4v16h-4v5h-2v-5h-4V8h4zM32 5h2v4h4v12h-4v5h-2v-5h-4V9h4z'], hollow: ['Hollow', 'M14 3h2v5h4v16h-4v5h-2v-5h-4V8h4zM12 10v12h6V10zM32 5h2v4h4v12h-4v5h-2v-5h-4V9h4z'],
  bars: ['Bars', 'M14 3h2v5h5v2h-5v19h-2v-6H9v-2h5zM32 5h2v14h5v2h-5v5h-2V11h-5V9h5z'],
  mountain: ['Mountain', 'M3 29V19l10-7 9 6L34 5l11 6v18z'], band: ['High-low band', 'M3 14l12-8 10 6L36 3l9 5v13l-9-4-11 9-10-6-12 8zM3 20l12-7 10 6 11-9 9 4v-2l-9-4-11 9-10-6-12 7z'],
  baseline: ['Up / down line', 'M3 15h42v2H3zM5 14L15 4l8 10zM24 18l10 10 9-10z'] };
const NOTE = { candles: 'Smooth trend shows averages, not real prices. Signals always use the real candles.' };
const root = document.documentElement, narrow = matchMedia('(max-width: 1100px)');
const setMenu = () => { root.dataset.menu = !narrow.matches && ['side', 'rail', 'tiles'].includes(root.dataset.layout) ? root.dataset.layout : 'top'; };
const KEY = { look: 'look-2', layout: 'layout-2', candles: 'candles' }; // renamed when the first look and layout changed, so everyone sees the new ones once
for (const [kind, list] of [['look', LOOKS], ['layout', LAYOUTS], ['candles', CANDLES]]) {
  let kept; try { kept = localStorage.getItem(KEY[kind]); } catch {}
  root.dataset[kind] = Object.hasOwn(list, kept ?? '') ? kept : Object.keys(list)[0];
}
setMenu(); narrow.addEventListener('change', setMenu);

document.addEventListener('DOMContentLoaded', () => {
  const button = document.createElement('button'), box = document.createElement('div');
  button.id = 'lookButton'; button.textContent = 'Change look'; button.setAttribute('popovertarget', 'looks');
  box.id = 'looks'; box.popover = 'auto';
  for (const [kind, title, list] of [['look', 'Colours', LOOKS], ['layout', 'Layout', LAYOUTS], ['candles', 'Candles', CANDLES]]) {
    const group = document.createElement('fieldset'), name = document.createElement('legend');
    name.textContent = title; group.className = kind; group.append(name);
    for (const [id, value] of Object.entries(list)) {
      const label = document.createElement('label'), input = document.createElement('input');
      input.type = 'radio'; input.name = kind; input.checked = root.dataset[kind] === id;
      input.onchange = () => {
        root.classList.add('switching'); root.dataset[kind] = id; setMenu(); // all colours change at once, without fading
        try { localStorage.setItem(KEY[kind], id); } catch {}
        document.dispatchEvent(new CustomEvent('look', { detail: kind }));
        void document.body.offsetWidth; setTimeout(() => root.classList.remove('switching'), 50);
      };
      label.append(input);
      if (kind === 'look') label.insertAdjacentHTML('beforeend', `<span class="swatch" data-look="${id}" aria-hidden="true"><i></i><i></i><i></i></span>${value}`);
      else label.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 48 32" aria-hidden="true"><path d="${value[1]}"/></svg>${value[0]}`);
      group.append(label);
    }
    if (NOTE[kind]) { const note = document.createElement('p'); note.className = 'muted small'; note.textContent = NOTE[kind]; group.append(note); }
    box.append(group);
  }
  for (const a of document.querySelectorAll('#tabs a')) a.title = a.textContent; // the icon bar hides the words
  document.querySelector('.top').append(button); document.body.append(box);
});
