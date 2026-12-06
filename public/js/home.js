// Public home page (no personal link).
import { getApi, isDemo } from './data.js';
import { DEFAULT_SETTINGS, esc, heroHTML, coachCardHTML, smsHref, ICON } from './common.js';

const app = document.getElementById('app');

function render(s) {
  const textHref = s.coachPhone ? smsHref(s.coachPhone, "Hi KJ, I'd like to book a tennis lesson. My name is ") : '';
  app.innerHTML = `
${isDemo ? '<p class="demo">Demo mode — nothing here is real yet</p>' : ''}
${heroHTML('Tennis lessons · All levels')}
<main class="main">
  <section class="card">
    <h2 class="h2">Book in under a minute</h2>
    <p class="muted">Coach KJ texts every player their own booking link. Open it to pick a time and pay by Venmo, cash or check.</p>
    ${textHref ? `<a class="btn btn-ball" href="${esc(textHref)}">${ICON.msg}Text KJ to get your link</a>` : ''}
  </section>
  ${coachCardHTML(s)}
  <section class="stack">
    <h2 class="label">Lessons</h2>
    ${s.lessonTypes.map(l => `<div class="item"><div class="item-top"><span class="name">${esc(l.name)}</span><span class="muted small">${esc(l.minutes)} min</span></div></div>`).join('')}
  </section>
  ${s.location || s.hoursText ? `<section class="card dark">
    <div class="row" style="align-items:flex-start"><span style="color:var(--ball)">${ICON.pin}</span>
      <div class="stack-sm">${s.location ? `<p style="font-weight:600">${esc(s.location)}</p>` : ''}${s.hoursText ? `<p class="muted small">${esc(s.hoursText)}</p>` : ''}</div></div>
  </section>` : ''}
</main>
<p class="foot">Pay by Venmo, cash or check · <a href="/coach">Coach login</a></p>`;
}

render(DEFAULT_SETTINGS);
getApi().then(api => api.getSettings()).then(render).catch(() => {});
