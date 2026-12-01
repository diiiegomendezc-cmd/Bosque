/* Google Calendar y Google Tasks, leídos directamente desde tu navegador.
   El permiso de Google (token) dura ~1 hora y solo se guarda en la sesión de esta pestaña (sessionStorage).
   Los eventos y tareas NO se guardan en ninguna base de datos: se piden a Google cada vez. */
export const CLIENT_ID = '103151184105-1ghc0e66uffn9vpmjlgf77k0nkot49s7.apps.googleusercontent.com';
const CAL = 'https://www.googleapis.com/auth/calendar.readonly', TASKS = 'https://www.googleapis.com/auth/tasks', SCOPES = CAL + ' ' + TASKS;
export const granted = { calendar: false, tasks: false };
let token = null, tokenExp = 0;
/* Vuelve a esta misma página tras dar permiso en Google (sin ventanas emergentes ni pestañas nuevas).
   Requiere esta dirección en «URI de redireccionamiento autorizados» del cliente web de Google Cloud. */
const REDIRECT = location.origin + location.pathname;
export function authorize(loginHint){
  const st = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  try { sessionStorage.setItem('g-oauth-state', st); sessionStorage.setItem('g-oauth-return', location.hash || '#hoy'); } catch (e) {}
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  const p = { client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: 'token', scope: SCOPES, include_granted_scopes: 'true', state: st };
  if (loginHint) p.login_hint = loginHint;
  Object.entries(p).forEach(([k, v]) => u.searchParams.set(k, v)); location.assign(u.toString());
}
/* Lee el permiso que Google deja en la dirección al volver, y limpia la dirección */
export function consumeRedirect(){
  const h = location.hash || ''; if (!/(^|[#&])(access_token|error)=/.test(h)) return null;
  const q = new URLSearchParams(h.replace(/^#/, '')); let st = null, ret = '#hoy';
  try { st = sessionStorage.getItem('g-oauth-state'); ret = sessionStorage.getItem('g-oauth-return') || '#hoy'; sessionStorage.removeItem('g-oauth-state'); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.search + (/^#[a-z]+$/.test(ret) ? ret : '#hoy'));
  if (!st || q.get('state') !== st) return { error: 'state' };
  if (q.get('error')) return { error: q.get('error') };
  token = q.get('access_token'); tokenExp = Date.now() + ((+q.get('expires_in') || 3600) - 120)*1000;
  const sc = q.get('scope') || ''; granted.calendar = sc.includes('calendar'); granted.tasks = sc.includes('/auth/tasks');
  try { sessionStorage.setItem('g-token', JSON.stringify({ token, tokenExp, granted })); } catch (e) {}
  return { ok: true };
}
export function restoreToken(){ try { const d = JSON.parse(sessionStorage.getItem('g-token') || 'null'); if (d && d.tokenExp > Date.now()) { token = d.token; tokenExp = d.tokenExp; Object.assign(granted, d.granted || {}); } } catch (e) {} }
export const hasToken = () => !!token && Date.now() < tokenExp;
export function disconnect(){ const t = token; token = null; tokenExp = 0; try { sessionStorage.removeItem('g-token'); } catch (e) {}
  if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST', mode: 'no-cors' }).catch(() => {}); }

async function api(url, opts = {}){
  if (!hasToken()) throw Object.assign(new Error('Sin permiso de Google'), { code: 'no_token' });
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (r.status === 401) { token = null; try { sessionStorage.removeItem('g-token'); } catch (e) {} throw Object.assign(new Error('El permiso de Google caducó'), { code: 'no_token' }); }
  if (r.status === 403) { const j = await r.json().catch(() => ({})); const reason = JSON.stringify(j); throw Object.assign(new Error(/accessNotConfigured|SERVICE_DISABLED|has not been used/.test(reason) ? 'api_disabled' : 'Google rechazó la petición'), { code: /accessNotConfigured|SERVICE_DISABLED|has not been used/.test(reason) ? 'api_disabled' : 'forbidden', api: /tasks/.test(url) ? 'tasks' : 'calendar' }); }
  if (!r.ok) throw Object.assign(new Error('Google respondió ' + r.status), { code: 'http' });
  return r.status === 204 ? null : r.json();
}
const okColor = (c) => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#8ab4f8';

/* Eventos entre dos fechas de todos los calendarios visibles en tu Google Calendar (incluye los suscritos por enlace: iCloud, Outlook…) */
const localDay = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export async function eventsBetween(from, to){
  const cals = ((await api('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=50')).items || []).filter(c => c.selected !== false && !c.hidden && !c.deleted);
  const q = `timeMin=${encodeURIComponent(new Date(from).toISOString())}&timeMax=${encodeURIComponent(new Date(to).toISOString())}&singleEvents=true&orderBy=startTime&maxResults=250`;
  const lists = await Promise.all(cals.map(c => api(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${q}`).then(r => (r.items || []).filter(e => e.status !== 'cancelled' && e.start).map(e => {
    const allDay = !!e.start.date, s = allDay ? localDay(e.start.date) : Date.parse(e.start.dateTime), en = allDay ? localDay((e.end && e.end.date) || e.start.date) : Date.parse((e.end && e.end.dateTime) || e.start.dateTime);
    return { id: c.id + '|' + e.id, title: String(e.summary || '(Sin título)'), start: s, end: Math.max(en, s), allDay, cal: String(c.summaryOverride || c.summary || ''), calId: c.id, color: okColor(c.backgroundColor) };
  })).catch(() => [])));
  return { events: lists.flat().sort((a, b) => (b.allDay - a.allDay) || a.start - b.start), calendars: cals.map(c => ({ id: c.id, name: String(c.summaryOverride || c.summary || ''), color: okColor(c.backgroundColor) })) };
}
export function todayEvents(){ const d0 = new Date(); d0.setHours(0, 0, 0, 0); const d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
  return eventsBetween(d0.getTime(), d1.getTime()).then(r => ({ ...r, events: r.events.filter(e => !e.allDay || (e.start <= d0.getTime() && e.end > d0.getTime()) || (e.start >= d0.getTime() && e.start < d1.getTime())) })); }

/* Tareas pendientes de tus listas de Google Tasks */
export async function openTasks(){
  const lists = ((await api('https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=20')).items || []).slice(0, 10);
  const all = await Promise.all(lists.map(l => api(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(l.id)}/tasks?showCompleted=false&showHidden=false&maxResults=100`).then(r => (r.items || []).filter(t => t.status !== 'completed' && (t.title || '').trim()).map(t => ({ id: t.id, list: l.id, listName: String(l.title || ''), title: String(t.title), due: t.due ? Date.parse(t.due) : 0, parent: !!t.parent })))));
  const now = new Date(); now.setHours(23, 59, 59, 999);
  return all.flat().filter(t => !t.parent).sort((a, b) => (a.due && a.due <= now ? 0 : 1) - (b.due && b.due <= now ? 0 : 1) || (a.due || 9e15) - (b.due || 9e15)).slice(0, 30);
}
export const completeTask = (t) => api(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(t.list)}/tasks/${encodeURIComponent(t.id)}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) });
