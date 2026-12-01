/** The prank panel page: no external resources; all text is inserted with textContent. */
export const RARE_DELETE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Linky prank panel</title>
<style>
:root{color-scheme:dark;--bg:#1e1f22;--panel:#2b2d31;--line:#3f4147;--text:#dbdee1;--muted:#949ba4;--accent:#5865f2;--danger:#da373c;--ok:#23a55a}
*{box-sizing:border-box}
body{margin:0;font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
main{max-width:960px;margin:0 auto;padding:24px 16px}
h1{font-size:22px;margin:0 0 4px}
.sub{color:var(--muted);margin:0 0 20px}
section{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px;margin-bottom:16px}
h2{font-size:13px;margin:0 0 12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
label{display:block;font-size:13px;color:var(--muted);margin-bottom:4px}
select,input{width:100%;padding:8px 10px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--text);font:inherit}
input[type=checkbox]{width:18px;height:18px}
.row{display:grid;grid-template-columns:2fr 2fr 1fr auto;gap:12px;align-items:end}
button{padding:8px 14px;border:0;border-radius:6px;background:var(--accent);color:#fff;font:inherit;cursor:pointer}
button.danger{background:var(--danger)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.chip{background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:4px 10px;font-size:13px;color:var(--text)}
.chip.on{border-color:var(--accent);background:#3c45a5}
.hint{color:var(--muted);font-size:13px;margin-top:14px}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);font-size:14px;vertical-align:middle}
th{color:var(--muted);font-weight:500}
td input[type=number]{width:80px}
.muted{color:var(--muted)}.ok{color:var(--ok)}.bad{color:var(--danger)}
#status{min-height:20px;font-size:13px;margin-top:10px}
@media (max-width:700px){.row{grid-template-columns:1fr}}
</style>
</head>
<body>
<main>
<h1>Prank panel</h1>
<p class="sub">Linky silently deletes a share of each chosen person's messages in one server. This page runs on your computer only.</p>
<section>
<h2>Add a person</h2>
<div class="row">
<div><label for="guild">Server</label><select id="guild"></select></div>
<div><label for="user">Member ID</label><input id="user" inputmode="numeric" autocomplete="off" placeholder="Pick below or paste an ID"></div>
<div><label for="percent">Chance %</label><input id="percent" type="number" min="1" max="100" value="1"></div>
<button id="add" type="button">Add</button>
</div>
<div class="hint">Posted in this server since Linky started</div>
<div class="chips" id="recent"></div>
<div id="status" role="status"></div>
</section>
<section>
<h2>Targets</h2>
<table><thead><tr><th>Server</th><th>Person</th><th>Chance %</th><th>On</th><th></th></tr></thead><tbody id="targets"></tbody></table>
</section>
<section>
<h2>Recent deletions</h2>
<table><thead><tr><th>Time</th><th>Server</th><th>Person</th><th>Result</th></tr></thead><tbody id="log"></tbody></table>
</section>
</main>
<script>
const token = new URLSearchParams(location.search).get('token') || '';
const $ = id => document.getElementById(id);
let state = { guilds: [], targets: [], recent: {}, log: [] };
// Rebuild a section only when its data changed, so the five-second refresh never swaps a button mid-click.
const rendered = {};
function changed(name, value) {
  const key = JSON.stringify(value);
  if (rendered[name] === key) return false;
  rendered[name] = key;
  return true;
}

async function api(method, path, body) {
  const headers = { 'x-panel-token': token };
  if (body) headers['content-type'] = 'application/json';
  const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed (' + response.status + ')');
  return data;
}
function say(text, bad) { $('status').textContent = text; $('status').className = bad ? 'bad' : 'ok'; }
function cell(content, cls) {
  const td = document.createElement('td');
  if (content instanceof Node) td.append(content); else td.textContent = content;
  if (cls) td.className = cls;
  return td;
}
function row(...cells) { const tr = document.createElement('tr'); tr.append(...cells); return tr; }
function empty(span, text) { const td = cell(text, 'muted'); td.colSpan = span; return row(td); }

function renderGuilds() {
  if (!changed('guilds', state.guilds)) return;
  const select = $('guild'), chosen = select.value;
  select.replaceChildren(...state.guilds.map(guild => new Option(guild.name, guild.id)));
  if (state.guilds.some(guild => guild.id === chosen)) select.value = chosen;
}
function renderRecent() {
  // Alphabetical, so new posts do not reorder the buttons under the pointer.
  const people = [...(state.recent[$('guild').value] || [])].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  if (!changed('recent', [people, $('user').value])) return;
  if (!people.length) {
    const none = document.createElement('span');
    none.className = 'muted'; none.textContent = 'Nobody yet. Ask them to send a message, or paste their ID.';
    return $('recent').replaceChildren(none);
  }
  $('recent').replaceChildren(...people.map(person => {
    const chip = document.createElement('button');
    chip.type = 'button'; chip.className = 'chip' + ($('user').value === person.id ? ' on' : '');
    chip.textContent = person.name; chip.title = person.id;
    chip.onclick = () => { $('user').value = person.id; renderRecent(); };
    return chip;
  }));
}
function targetRow(target) {
  const percent = document.createElement('input');
  percent.type = 'number'; percent.min = '1'; percent.max = '100'; percent.value = String(target.percent);
  percent.onchange = () => { percent.blur(); save({ ...target, percent: Number(percent.value) }); };
  const on = document.createElement('input');
  on.type = 'checkbox'; on.checked = target.enabled;
  on.onchange = () => save({ ...target, enabled: on.checked });
  const remove = document.createElement('button');
  remove.type = 'button'; remove.className = 'danger'; remove.textContent = 'Remove';
  remove.onclick = async () => {
    try { await api('DELETE', '/api/targets', { guildId: target.guildId, userId: target.userId }); say('Removed ' + target.userName + '.'); }
    catch (error) { say(error.message, true); }
    await refresh();
  };
  return row(cell(target.guildName), cell(target.userName), cell(percent), cell(on), cell(remove));
}
function render() {
  renderGuilds();
  renderRecent();
  // Hold the table only while a chance field is being typed in.
  const typing = document.activeElement && document.activeElement.type === 'number' && $('targets').contains(document.activeElement);
  if (!typing && changed('targets', state.targets)) {
    $('targets').replaceChildren(...(state.targets.length ? state.targets.map(targetRow) : [empty(5, 'Nobody yet.')]));
  }
  if (changed('log', state.log)) $('log').replaceChildren(...(state.log.length ? state.log.map(event => row(cell(new Date(event.at).toLocaleTimeString()),
    cell(event.guildName), cell(event.userName), cell(event.result, event.result === 'deleted' ? 'ok' : 'bad'))) : [empty(4, 'No deletions yet.')]));
}
async function refresh() {
  try { state = await api('GET', '/api/state'); render(); }
  catch (error) { say(error.message, true); }
}
async function save(target) {
  const { guildId, userId, percent, enabled } = target;
  try {
    const saved = await api('PUT', '/api/targets', { guildId, userId, percent, enabled });
    say('Saved ' + saved.name + ' at ' + percent + '%' + (enabled ? '.' : ', paused.'));
  } catch (error) {
    say(error.message, true);
    // Show the saved values again instead of the refused edit.
    delete rendered.targets;
    if ($('targets').contains(document.activeElement)) document.activeElement.blur();
  }
  await refresh();
}
$('guild').onchange = renderRecent;
$('user').oninput = renderRecent;
$('add').onclick = () => save({ guildId: $('guild').value, userId: $('user').value.trim(), percent: Number($('percent').value), enabled: true });
refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>
`;
