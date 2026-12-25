import * as solo from './solo.js';
import { SUITS, NO_TRUMP, PFEFFER, teamOf, partnerOf, trickWinner, sortHand } from './cards.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// U+FE0E stops phones drawing the suits as emoji.
const GLYPH = { S: '♠\uFE0E', H: '♥\uFE0E', C: '♣\uFE0E', D: '♦\uFE0E' };
const SUIT_NAME = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds', NT: 'no trump' };
const RANK_NAME = { 9: '9', T: '10', J: 'jack', Q: 'queen', K: 'king', A: 'ace' };
const cardName = (c) => `${RANK_NAME[c[0]]} of ${SUIT_NAME[c[1]]}`;
const bidName = (b) => (b === 0 ? 'Pass' : b === PFEFFER ? 'Pfeffer' : String(b));

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

let state = null;        // last state from the server
let session = null;      // { code, token } while we have a seat
let online = false;
let pollTimer;
let changedAt = 0;       // when the table last changed, to check less often when it's quiet
let busy = false;        // sent a move, waiting to hear back
let shownTrick = [];     // cards already on the table, so only new ones animate
let shownHand = 0;
let form = {
  name: store.get('pfeffer.name') ?? '',
  code: (new URLSearchParams(location.search).get('room') ?? '').toUpperCase().slice(0, 4),
};

/* ---------- connection ---------- */

async function api(body) {
  if (body.code === solo.CODE) return solo.api(body);
  const r = body.type
    ? await fetch('/api/game', { method: 'POST', body: JSON.stringify(body) })
    : await fetch(`/api/game?code=${body.code}&rev=${state?.rev ?? ''}`, { headers: { 'x-token': body.token } });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { server: true, gone: j.gone });
  return j;
}

function take(next) {
  if (state && next.rev < state.rev) return; // an older answer arrived late
  if (next.rev !== state?.rev) changedAt = Date.now();
  state = next;
  render();
}

/** Address of a table, so a refresh comes back to it. */
const linkTo = (code) => (code === solo.CODE ? '?solo' : `?room=${code}`);

function sitDown({ token, state: next }) {
  session = { code: next.code, token };
  online = true;
  store.set(`pfeffer.${next.code}`, token);
  history.replaceState(null, '', linkTo(next.code));
  take(next);
  schedule(next.wait);
}

/** Check in again soon: right when a bot is due to move, less often when nothing is happening. */
function schedule(wait) {
  clearTimeout(pollTimer);
  if (!session) return;
  const quiet = Date.now() - changedAt;
  let ms = quiet > 20 * 60_000 ? 20_000 : quiet > 3 * 60_000 ? 5000 : myTurn() ? 4000 : 1200;
  if (document.hidden) ms = Math.max(ms, 5000);
  // The random part stops every browser asking at the same instant.
  else if (wait != null) ms = Math.min(ms, wait + 40 + Math.random() * 200);
  pollTimer = setTimeout(poll, ms);
}

async function poll() {
  clearTimeout(pollTimer);
  const mine = session;
  if (!mine) return;
  let wait = null;
  try {
    const j = await api(mine);
    if (mine !== session) return;
    wait = j.state ? j.state.wait : j.wait;
    const back = !online;
    online = true;
    if (j.state) take(j.state);
    else if (back) render();
  } catch (e) {
    if (mine !== session) return;
    if (e.gone) { dropSeat(e.message); return; }
    if (online || !state) { online = false; render(); }
  }
  schedule(wait);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
addEventListener('online', poll);

function dropSeat(msg) {
  store.del(`pfeffer.${session.code}`);
  const { code } = session;
  goHome();
  if (code !== solo.CODE) form.code = code;
  render();
  toast(msg);
}

async function send(msg) {
  const mine = session;
  try {
    const j = await api({ ...msg, ...mine });
    if (mine !== session) return;
    busy = false;
    take(j.state);
    schedule(j.state.wait);
  } catch (e) {
    if (mine !== session) return;
    busy = false;
    if (e.gone) { dropSeat(e.message); return; }
    toast(e.server ? e.message : "That didn't go through. Check your connection.");
    render();
    poll();
  }
}

const myTurn = () => Boolean(state?.game && state.game.turn === state.seat
  && ['bidding', 'trump', 'playing'].includes(state.game.phase));

function goHome() {
  clearTimeout(pollTimer);
  session = null;
  state = null;
  online = false;
  busy = false;
  shownTrick = [];
  shownHand = 0;
  form.code = '';
  history.replaceState(null, '', location.pathname);
  render();
}

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4000);
}

/* ---------- pieces ---------- */

function cardHTML(c, { tag = 'div', cls = '', attrs = '' } = {}) {
  const rank = c[0] === 'T' ? '10' : c[0];
  const red = 'HD'.includes(c[1]) ? 'red' : '';
  const label = tag === 'button' ? `aria-label="${cardName(c)}"` : `role="img" aria-label="${cardName(c)}"`;
  return `<${tag} class="card ${red} ${cls}" ${label} ${attrs}>
    <span class="rank">${rank}</span><span class="pip">${GLYPH[c[1]]}</span></${tag}>`;
}

const suitHTML = (s) => (s === NO_TRUMP ? 'no trump'
  : `<span class="suit ${'HD'.includes(s) ? 'red' : ''}" role="img" aria-label="${SUIT_NAME[s]}">${GLYPH[s]}</span>`);

const nameOf = (seat) => (seat === state.seat ? 'You' : state.players[seat].name);

/* ---------- screens ---------- */

function home() {
  const invited = form.code.length === 4;
  return `<div class="home">
    <div class="fan" aria-hidden="true">${['AH', 'KH', 'JD', 'JH', 'QH'].map((c) => cardHTML(c)).join('')}</div>
    <h1>Pfeffer</h1>
    <p class="lede">Bid your tricks, name your trump. Four seats, two teams, and bots for any chair you can't fill.</p>
    <form class="panel" data-form="join">
      <label for="name">Your name</label>
      <input id="name" data-k="name" maxlength="14" autocomplete="nickname" value="${esc(form.name)}">
      <label for="code">Room code</label>
      <div class="row">
        <input id="code" data-k="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(form.code)}">
        <button class="btn ${invited ? 'main' : ''}" ${busy ? 'disabled' : ''}>Join table</button>
      </div>
      <p class="or">or</p>
      <button type="button" class="btn ${invited ? '' : 'main'} wide" data-act="create" ${busy ? 'disabled' : ''}>Start a new table</button>
    </form>
    <section class="solo">
      <h2>Play solo</h2>
      <p>You and three bots, on this device. Works without a connection.</p>
      ${solo.saved() ? `<button class="btn wide" data-act="soloResume" data-k="solo">Continue solo game</button>
      <button class="link" data-act="soloNew">Start over</button>`
    : '<button class="btn wide" data-act="soloNew" data-k="solo">Play with bots</button>'}
    </section>
    <button class="link" data-act="rules">How to play</button>
  </div>`;
}

function lobby() {
  const { players, seat: me, code } = state;
  const isHost = players[me].host;
  const bots = players.filter((p) => p.bot).length;
  const chair = (i) => {
    const p = players[i];
    if (p.bot) {
      return `<button class="chair open" data-act="sit" data-v="${i}" data-k="sit${i}"><b>Empty</b><span>Sit here</span></button>`;
    }
    const notes = [i === me && 'You', p.host && 'Host', p.away && 'Away'].filter(Boolean).join(', ');
    return `<div class="chair ${i === me ? 'me' : ''} ${p.away ? 'away' : ''}"><b>${esc(p.name)}</b><span>${notes || 'Ready'}</span></div>`;
  };
  const choice = (act, label, options, current) => `<div class="targets" role="group" aria-label="${label}">
      <span>${label}</span>
      ${options.map((n) => `<button class="btn ${n === current ? 'on' : ''}" aria-pressed="${n === current}"
        data-act="${act}" data-v="${n}" data-k="${act}${n}" ${isHost ? '' : 'disabled'}>${n}</button>`).join('')}
    </div>`;
  return `<div class="lobby">
    ${code === solo.CODE ? `<h1>Solo game</h1>
    <p class="lede">You and three bots. Pick a seat and the scoring.</p>` : `<p class="lede">Room code</p>
    <h1 class="code">${code}</h1>
    <button class="btn" data-act="share" data-k="share">Invite friends</button>`}
    <div class="teams">
      ${[0, 1].map((t) => `<section><h2>Team ${t + 1}</h2>${chair(t)}${chair(t + 2)}</section>`).join('')}
    </div>
    ${choice('target', 'Play to', state.targets, state.target)}
    ${choice('pfeffer', 'Pfeffer scores', state.pfefferOptions, state.pfeffer)}
    ${isHost
    ? `<button class="btn main wide" data-act="start" data-k="start">${bots ? `Start with ${bots} bot${bots > 1 ? 's' : ''}` : 'Start game'}</button>`
    : '<p class="lede">Waiting for the host to start.</p>'}
    <div class="row links"><button class="link" data-act="rules">How to play</button><button class="link" data-act="leave">Leave table</button></div>
  </div>`;
}

function statusText(g) {
  const who = nameOf(g.turn);
  const mine = g.turn === g.seat;
  switch (g.phase) {
    case 'bidding': return mine ? (g.mayPass ? 'Your bid' : 'Everyone passed, so you must bid 4 or more') : `${who} is bidding`;
    case 'trump': return mine ? `You won the bid with ${bidName(g.contract.bid)}. Name trump` : `${who} is naming trump`;
    case 'playing':
      if (mine) return g.trick.length ? 'Your turn' : 'Your lead';
      return g.sittingOut === g.seat ? `Sitting out while ${who} plays` : `Waiting for ${who}`;
    case 'trickDone': {
      const w = trickWinner(g.trick, g.trump).seat;
      return w === g.seat ? 'You take the trick' : `${nameOf(w)} takes the trick`;
    }
    default: return '';
  }
}

function resultHTML(g) {
  const us = teamOf(g.seat);
  const { team, made, points } = g.result;
  const signed = (n) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));
  const over = g.phase === 'gameOver';
  const title = over ? (g.winner === us ? 'You win!' : 'They win')
    : `${team === us ? 'You' : 'They'} ${made ? 'made' : 'missed'} it`;
  return `<div class="result panel">
    <h2>${title}</h2>
    <p>${esc(nameOf(g.contract.seat))} bid ${bidName(g.contract.bid)}${g.trump === NO_TRUMP ? ' with ' : ' in '}${suitHTML(g.trump)} and took ${g.tricks[team]}.</p>
    <table><thead><tr><td></td><th scope="col">Tricks</th><th scope="col">Hand</th><th scope="col">Total</th></tr></thead><tbody>
      ${[us, 1 - us].map((t) => `<tr><th scope="row">${t === us ? 'Us' : 'Them'}</th><td>${g.tricks[t]}</td><td>${signed(points[t])}</td><td><b>${signed(g.scores[t]).replace('+', '')}</b></td></tr>`).join('')}
    </tbody></table>
    ${over ? '<button class="btn main wide" data-act="lobby" data-k="next">Back to table</button>'
    : '<button class="btn main wide" data-act="next" data-k="next">Next hand</button>'}
  </div>`;
}

function actionsHTML(g) {
  if (g.turn !== g.seat || !online) return '';
  if (g.phase === 'bidding') {
    const b = (v, label, ok) => `<button class="btn ${v === PFEFFER ? 'pf' : ''} ${v ? '' : 'pass'}" data-act="bid" data-v="${v}" data-k="b${v}" ${ok && !busy ? '' : 'disabled'}>${label}</button>`;
    return `<div class="bids">${[4, 5, 6].map((v) => b(v, v, v >= g.minBid)).join('')}
      ${b(0, 'Pass', g.mayPass)}${b(PFEFFER, 'Pfeffer', true)}</div>`;
  }
  if (g.phase === 'trump') {
    return `<div class="trumps">${[...SUITS, NO_TRUMP].map((s) => `<button class="btn ${s === NO_TRUMP ? '' : 'big'}" aria-label="${SUIT_NAME[s]}" data-act="trump" data-v="${s}" data-k="s${s}" ${busy ? 'disabled' : ''}>${s === NO_TRUMP ? 'No trump' : suitHTML(s)}</button>`).join('')}</div>`;
  }
  return '';
}

function table() {
  const g = state.game;
  const me = g.seat;
  const us = teamOf(me);
  const over = g.phase === 'handOver' || g.phase === 'gameOver';
  const place = (seat) => ['south', 'west', 'north', 'east'][(seat - me + 4) % 4];
  const winning = g.phase === 'trickDone' ? trickWinner(g.trick, g.trump).seat : null;
  const active = ['bidding', 'trump', 'playing'].includes(g.phase) ? g.turn : null;

  const player = (seat) => {
    const p = state.players[seat];
    const out = g.sittingOut === seat;
    const bid = g.phase === 'bidding' && g.bids[seat] !== null
      ? `<span class="said">${bidName(g.bids[seat])}</span>` : '';
    const note = out ? 'Sitting out' : p.away ? 'Away' : seat === partnerOf(me) ? 'Partner' : '';
    const backs = seat === me || out ? '' : `<span class="backs" role="img" aria-label="${g.counts[seat]} cards">${'<i></i>'.repeat(g.counts[seat])}</span>`;
    return `<div class="player ${place(seat)} ${active === seat ? 'turn' : ''} ${out || p.away ? 'dim' : ''}">
      ${backs}
      <div class="plate"><b>${esc(nameOf(seat))}</b>${seat === g.dealer ? '<span class="dealer" title="Dealer" role="img" aria-label="Dealer">D</span>' : ''}</div>
      ${bid || (note ? `<span class="note">${note}</span>` : '')}
    </div>`;
  };

  const score = (t) => `<div class="score"><span>${t === us ? 'Us' : 'Them'}</span><b>${String(g.scores[t]).replace('-', '−')}</b>
    <span class="pips" role="img" aria-label="${g.tricks[t]} tricks">${[0, 1, 2, 3, 4, 5].map((i) => `<i class="${i < g.tricks[t] ? 'won' : ''}"></i>`).join('')}</span></div>`;

  const contract = g.trump
    ? `<b>${bidName(g.contract.bid)}</b> ${suitHTML(g.trump)}<small>${esc(nameOf(g.contract.seat))}</small>`
    : g.contract ? `<b>${bidName(g.contract.bid)}</b><small>${esc(nameOf(g.contract.seat))}</small>`
      : `<small>Playing to ${g.target}</small>`;

  const playing = g.phase === 'playing' && g.turn === me && online && !busy;
  const hand = sortHand(g.hand, g.trump).map((c, i) => {
    const ok = playing && g.legal.includes(c);
    return cardHTML(c, {
      tag: 'button',
      cls: `${playing && !ok ? 'no' : ''} ${ok ? 'ok' : ''} ${shownHand !== g.handNo ? 'deal' : ''}`,
      attrs: `data-act="play" data-v="${c}" data-k="c${c}" style="--i:${i}" ${ok ? '' : 'disabled'}`,
    });
  }).join('');

  const html = `<div class="game">
    <header>${score(us)}<div class="contract">${contract}</div>${score(1 - us)}</header>
    <div class="felt">
      ${[0, 1, 2, 3].filter((s) => s !== me).map(player).join('')}
      ${over ? resultHTML(g) : `<div class="trick">${g.trick.map((p) => `<div class="slot ${place(p.seat)} ${winning === p.seat ? 'win' : ''} ${shownTrick.includes(p.card) ? '' : 'new'}">${cardHTML(p.card)}</div>`).join('')}</div>`}
    </div>
    <div class="mine ${active === me ? 'turn' : ''}">
      ${over ? '' : `<p class="status">${online ? esc(statusText(g)) : 'Reconnecting…'}${g.dealer === me ? '<span class="dealer" title="You are the dealer" role="img" aria-label="You are the dealer">D</span>' : ''}</p>`}
      ${actionsHTML(g)}
      <div class="hand ${g.sittingOut === me ? 'dim' : ''}">${hand}</div>
    </div>
    <footer><button class="link" data-act="rules">Rules</button><button class="link" data-act="leave">Leave</button>
      ${state.code === solo.CODE ? '' : `<span><span class="wide-only">Room </span><b>${state.code}</b></span>`}</footer>
  </div>`;
  shownTrick = g.trick.map((p) => p.card);
  shownHand = g.handNo;
  return html;
}

function render() {
  const focused = app.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  app.innerHTML = !state ? (session ? '<p class="finding">Finding your seat…</p>' : home()) : state.game ? table() : lobby();
  if (focused) app.querySelector(`[data-k="${focused}"]`)?.focus({ preventScroll: true });
  const status = state?.game ? statusText(state.game) : '';
  if ($('live').textContent !== status) $('live').textContent = status;
  document.title = myTurn() ? 'Your turn · Pfeffer' : 'Pfeffer';
}

/* ---------- input ---------- */

async function enter(type) {
  if (busy) return;
  form.name = form.name.trim();
  if (!form.name) { toast('Enter your name first.'); $('name').focus(); return; }
  if (type === 'join' && form.code.length !== 4) { toast('Enter the four-letter room code.'); $('code').focus(); return; }
  store.set('pfeffer.name', form.name);
  if (type === 'join' && resume(form.code)) return;
  busy = true;
  render();
  try {
    const j = await api({ type, name: form.name, code: form.code });
    busy = false;
    sitDown(j);
  } catch (e) {
    busy = false;
    render();
    toast(e.server ? e.message : "Can't reach the online game. Check your connection, or play solo.");
  }
}

/** Go back to a seat this browser already has. */
function resume(code) {
  const token = store.get(`pfeffer.${code}`);
  if (!token) return false;
  session = { code, token };
  history.replaceState(null, '', linkTo(code));
  render();
  poll();
  return true;
}

async function share() {
  const url = `${location.origin}/?room=${state.code}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'Pfeffer', text: `Join my Pfeffer table, code ${state.code}`, url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Invite link copied.'); }
  catch { toast(`Send your friends this link: ${url}`); }
}

const move = (msg) => { if (!busy && online) { busy = true; send(msg); } };

const actions = {
  create: () => enter('create'),
  rules: () => $('rules').showModal(),
  share,
  soloResume: () => resume(solo.CODE),
  soloNew: async () => sitDown(await solo.api({ type: 'create', code: solo.CODE, name: form.name })),
  leave: () => {
    if (state.code === solo.CODE) { goHome(); return; } // saved, to continue later
    if (state.game && state.game.phase !== 'gameOver' && !confirm('Leave this game? A bot will take your seat.')) return;
    store.del(`pfeffer.${state.code}`);
    api({ type: 'leave', ...session }).catch(() => {}); // if this fails, they'll show as away
    goHome();
  },
  sit: (v) => move({ type: 'sit', value: +v }),
  target: (v) => move({ type: 'target', value: +v }),
  pfeffer: (v) => move({ type: 'pfeffer', value: +v }),
  start: () => move({ type: 'start' }),
  bid: (v) => move({ type: 'bid', value: +v }),
  trump: (v) => move({ type: 'trump', value: v }),
  play: (v) => move({ type: 'play', value: v }),
  next: () => move({ type: 'next', value: state.game.handNo }),
  lobby: () => move({ type: 'lobby' }),
};

app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) actions[b.dataset.act](b.dataset.v);
});
app.addEventListener('submit', (e) => { e.preventDefault(); enter('join'); });
app.addEventListener('input', (e) => {
  if (e.target.id === 'code') e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
  if (e.target.id in form) form[e.target.id] = e.target.value;
});

render();
// Refreshing the page goes straight back to your seat.
if (new URLSearchParams(location.search).has('solo')) resume(solo.CODE);
else if (form.code.length === 4) resume(form.code);

// Keeps a copy of the site on this device, so it opens without a connection.
navigator.serviceWorker?.register('/sw.js').catch(() => {});
