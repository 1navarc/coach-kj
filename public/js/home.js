// Public home page (no personal link).
import { getApi, isDemo } from './data.js';
import { DEFAULT_SETTINGS, esc, heroHTML, coachCardHTML, smsHref, ICON, DEMO_QS, demoBanner } from './common.js';

const app = document.getElementById('app');

function render(s) {
  const textHref = s.coachPhone ? smsHref(s.coachPhone, "Hi KJ, I'd like to book a tennis lesson. My name is ") : '';
  app.innerHTML = `
${isDemo ? demoBanner('Practice mode — sample data') : ''}
${heroHTML('Tennis lessons · All levels')}
<main class="main">
  <section class="card">
    <h2 class="h2">Book in under a minute</h2>
    <p class="muted">Coach KJ texts every player their own booking link. Open it to pick a time and pay by Venmo, cash or check.</p>
    ${textHref
      ? `<a class="btn btn-ball" href="${esc(textHref)}">${ICON.msg}Text KJ to get your link</a>
         <p class="small muted center">or text ${esc(s.coachPhone)}</p>`
      : `<p class="small" style="font-weight:600">Already a player? Open the link KJ texted you. New players: ask KJ for yours.</p>`}
  </section>
  ${coachCardHTML(s)}
  <section class="card" style="gap:0">
    <h2 class="label" style="margin-bottom:8px">Lessons</h2>
    ${s.lessonTypes.map((l, i) => `${i ? '<div class="divider"></div>' : ''}<div class="kv" style="padding:12px 0"><span style="color:var(--ink);font-weight:600">${esc(l.name)}</span><span class="muted" style="font-weight:500">${esc(l.minutes)} min</span></div>`).join('')}
  </section>
  ${s.location || s.hoursText ? `<section class="card dark">
    <div class="row" style="align-items:flex-start"><span style="color:var(--ball)">${ICON.pin}</span>
      <div class="stack-sm">${s.location ? `<p style="font-weight:600">${esc(s.location)}</p>` : ''}${s.hoursText ? `<p class="muted small">${esc(s.hoursText)}</p>` : ''}</div></div>
  </section>` : ''}
  ${isDemo ? '' : `<section class="card">
    <h2 class="h2">Test drive</h2>
    <p class="muted">Try every part of the site, including the booking page and the coach backend, with sample customers and lessons. Nothing you do there is real.</p>
    <a class="btn btn-line" href="/test">${ICON.ball}Open the test drive</a>
  </section>`}
</main>
<p class="foot">Pay by Venmo, cash or check · <a href="/coach${DEMO_QS}">Coach login</a>${isDemo ? '' : ' · <a href="/test">Test drive</a>'}</p>`;
}

render(DEFAULT_SETTINGS);
getApi().then(api => api.getSettings()).then(render).catch(() => {});
