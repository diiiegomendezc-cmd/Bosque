/* Google Calendar y Google Tasks, leídos directamente desde tu navegador.
   El permiso de Google (token) vive solo en la memoria de esta pestaña y dura ~1 hora.
   Los eventos y tareas NO se guardan en ninguna base de datos: se piden a Google cada vez. */
export const CLIENT_ID = '103151184105-1ghc0e66uffn9vpmjlgf77k0nkot49s7.apps.googleusercontent.com';
const CAL = 'https://www.googleapis.com/auth/calendar.readonly', TASKS = 'https://www.googleapis.com/auth/tasks', SCOPES = CAL + ' ' + TASKS;
export const granted = { calendar: false, tasks: false };
let tokenClient = null, token = null, tokenExp = 0, pending = null, loading = null, hint = '';

export function prepare(loginHint){
  hint = loginHint || hint;
  if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve(init());
  if (!loading) loading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = () => res(init()); s.onerror = () => { loading = null; rej(new Error('No se pudo cargar Google')); }; document.head.append(s); });
  return loading;
}
function init(){
  if (tokenClient) return tokenClient;
  tokenClient = window.google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPES, login_hint: hint || undefined, prompt: '',
    callback: (r) => { const p = pending; pending = null; const o = window.google.accounts.oauth2;
      if (r && r.access_token) { granted.calendar = o.hasGrantedAllScopes(r, CAL); granted.tasks = o.hasGrantedAllScopes(r, TASKS); }
      if (r && r.access_token && (granted.calendar || granted.tasks)) { token = r.access_token; tokenExp = Date.now() + ((r.expires_in || 3600) - 120)*1000; p && p.res(); }
      else p && p.rej(new Error(r && r.error ? r.error : 'No diste permiso a Calendar ni a Tasks')); },
    error_callback: (e) => { const p = pending; pending = null; p && p.rej(new Error(e && e.type === 'popup_closed' ? 'Cerraste la ventana de Google' : 'Google no respondió')); } });
  return tokenClient;
}
export const ready = () => !!tokenClient;
export const hasToken = () => !!token && Date.now() < tokenExp;
/* Debe llamarse directamente desde un toque del usuario (Safari bloquea ventanas que no vienen de un toque) */
export function authorize(){
  if (!tokenClient) return Promise.reject(new Error('Google aún está cargando, vuelve a tocar en un segundo'));
  return new Promise((res, rej) => { pending = { res, rej }; tokenClient.requestAccessToken(); });
}
export function disconnect(){ const t = token; token = null; tokenExp = 0; if (t && window.google) try { window.google.accounts.oauth2.revoke(t, () => {}); } catch (e) {} }

async function api(url, opts = {}){
  if (!hasToken()) throw Object.assign(new Error('Sin permiso de Google'), { code: 'no_token' });
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (r.status === 401) { token = null; throw Object.assign(new Error('El permiso de Google caducó'), { code: 'no_token' }); }
  if (r.status === 403) { const j = await r.json().catch(() => ({})); const reason = JSON.stringify(j); throw Object.assign(new Error(/accessNotConfigured|SERVICE_DISABLED|has not been used/.test(reason) ? 'api_disabled' : 'Google rechazó la petición'), { code: /accessNotConfigured|SERVICE_DISABLED|has not been used/.test(reason) ? 'api_disabled' : 'forbidden', api: /tasks/.test(url) ? 'tasks' : 'calendar' }); }
  if (!r.ok) throw Object.assign(new Error('Google respondió ' + r.status), { code: 'http' });
  return r.status === 204 ? null : r.json();
}
const okColor = (c) => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#8ab4f8';

/* Eventos de hoy de todos los calendarios visibles en tu Google Calendar (incluye los suscritos por enlace: iCloud, Outlook…) */
export async function todayEvents(){
  const d0 = new Date(); d0.setHours(0, 0, 0, 0); const d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
  const cals = ((await api('https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=50')).items || []).filter(c => c.selected !== false && !c.hidden && !c.deleted);
  const q = `timeMin=${encodeURIComponent(d0.toISOString())}&timeMax=${encodeURIComponent(d1.toISOString())}&singleEvents=true&orderBy=startTime&maxResults=50`;
  const lists = await Promise.all(cals.map(c => api(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${q}`).then(r => (r.items || []).filter(e => e.status !== 'cancelled').map(e => {
    const allDay = !!(e.start && e.start.date), s = allDay ? d0.getTime() : Date.parse(e.start.dateTime), en = allDay ? d1.getTime() : Date.parse(e.end && e.end.dateTime || e.start.dateTime);
    return { id: c.id + '|' + e.id, title: String(e.summary || '(Sin título)'), start: s, end: en, allDay, cal: String(c.summaryOverride || c.summary || ''), calId: c.id, color: okColor(c.backgroundColor) };
  })).catch(() => [])));
  return { events: lists.flat().sort((a, b) => (b.allDay - a.allDay) || a.start - b.start), calendars: cals.map(c => ({ id: c.id, name: String(c.summaryOverride || c.summary || ''), color: okColor(c.backgroundColor) })) };
}

/* Tareas pendientes de tus listas de Google Tasks */
export async function openTasks(){
  const lists = ((await api('https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=20')).items || []).slice(0, 10);
  const all = await Promise.all(lists.map(l => api(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(l.id)}/tasks?showCompleted=false&showHidden=false&maxResults=100`).then(r => (r.items || []).filter(t => t.status !== 'completed' && (t.title || '').trim()).map(t => ({ id: t.id, list: l.id, listName: String(l.title || ''), title: String(t.title), due: t.due ? Date.parse(t.due) : 0, parent: !!t.parent })))));
  const now = new Date(); now.setHours(23, 59, 59, 999);
  return all.flat().filter(t => !t.parent).sort((a, b) => (a.due && a.due <= now ? 0 : 1) - (b.due && b.due <= now ? 0 : 1) || (a.due || 9e15) - (b.due || 9e15)).slice(0, 30);
}
export const completeTask = (t) => api(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(t.list)}/tasks/${encodeURIComponent(t.id)}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) });
