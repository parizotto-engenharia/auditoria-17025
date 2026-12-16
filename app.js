/* Auditoria Interna ABNT NBR ISO/IEC 17025:2017 — Parizotto Engenharia
   Dados armazenados somente neste dispositivo (IndexedDB). */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const REQ = window.REQ, CAPS = window.REQ_CAPS, DOCS = window.REQ_DOCS;
const capOf = id => id.startsWith('CG') ? 'CG' : id.split('.')[0];
const ST = {C:'Conforme', NC:'Não conforme', OBS:'Observação', OM:'Oport. de melhoria', NA:'Não aplicável', '':'Não avaliado'};
const FT = {NC:'Não conformidade', OBS:'Observação', OM:'Oportunidade de melhoria'};
const today = () => { const d = new Date(); return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`; };
const fmtSize = n => n > 1048576 ? (n/1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n/1024)) + ' KB';
function toast(m, ms = 2600) { const t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(() => t.style.display = 'none', ms); }

/* ---------------- IndexedDB ---------------- */
let DB;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('auditoria17025', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('audits', {keyPath: 'id'});
      const f = d.createObjectStore('files', {keyPath: 'id'});
      f.createIndex('audit', 'auditId');
      d.createObjectStore('kv');
    };
    r.onsuccess = () => res(DB = r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((res, rej) => {
    const t = DB.transaction(store, mode); const s = t.objectStore(store); let out;
    Promise.resolve(fn(s)).then(v => out = v);
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const dbGet = (s, k) => tx(s, 'readonly', st => req2p(st.get(k)));
const dbAll = s => tx(s, 'readonly', st => req2p(st.getAll()));
const dbPut = (s, v, k) => tx(s, 'readwrite', st => req2p(k === undefined ? st.put(v) : st.put(v, k)));
const dbDel = (s, k) => tx(s, 'readwrite', st => req2p(st.delete(k)));
const filesOf = aid => tx('files', 'readonly', st => req2p(st.index('audit').getAll(aid)));

/* ---------------- state ---------------- */
let A = null;             // current audit
let FILES = [];           // files metadata of current audit (with blob)
let LIB = {texts: {}};    // official texts library
let CFG = {};             // settings
let view = 'home', tab = 'dados', curReq = REQ[0].id, ckFilter = {q: '', st: 'all'};
const urls = new Map();
const urlOf = f => { if (!f.blob) return ''; if (!urls.has(f.id)) urls.set(f.id, URL.createObjectURL(f.blob)); return urls.get(f.id); };

const DEF_CFG = {auditor: 'Ricardo Henrique Parizotto', titulo: 'Engenheiro de Produção / Eletricista / Segurança do Trabalho', empresa: 'Parizotto Engenharia', email: 'engenharia.parizotto@gmail.com', qualif: '', cidade: '', formCode: ''};
function newAudit() {
  const y = new Date().getFullYear();
  return {
    id: uid(), created: Date.now(), updated: Date.now(),
    h: {num: `RAI ___/${String(y).slice(2)}`, rev: 'R00', emissao: today(), periodo: '', lab: '', endereco: '', cnpj: '', acred: '', escopo: '',
        objetivo: 'Avaliar a conformidade e a eficácia do sistema de gestão do laboratório em relação à ABNT NBR ISO/IEC 17025:2017, aos documentos da Cgcre aplicáveis e aos procedimentos internos.',
        finalidade: 'Programada', opcao: 'Opção A', tecnica: 'Auditoria no local', instalacoes: 'Instalações permanentes',
        criterios: 'ABNT NBR ISO/IEC 17025:2017; documentos normativos e orientativos da Cgcre aplicáveis (NIT-DICLA-012/016, 021, 026, 030, 031, NIE-CGCRE-009, DOQ-CGCRE-087); manual, procedimentos de gestão e procedimentos técnicos do laboratório.',
        docsAud: '', abertura: '', encerramento: '',
        confid: 'O(s) auditor(es) se compromete(m) a manter confidencialidade total sobre os registros e documentos avaliados durante a auditoria, não fornecendo informações a outras partes sem prévia autorização por escrito do laboratório.',
        cumprimento: 'Foram auditados todos os requisitos / serviços previstos no programa de auditoria.', consideracao: 'O sistema encontra-se aderente.',
        comentarios: '', conclusao: '', respSG: '', respTec: '', signat: '', cidade: CFG.cidade || '', formCode: CFG.formCode || ''},
    team: [{nome: CFG.auditor || '', papel: 'Auditor líder', itens: '4, 5, 6, 7, 8 e documentos da Cgcre', qualif: CFG.qualif || ''}],
    people: [], services: [],
    ep: {q1: '', q2: '', q3: '', q4: '', q5: '', q6: '', obs: ''},
    resp: {}
  };
}
const R = id => (A.resp[id] ||= {st: '', notes: '', ev: {}, finds: []});

let saveT;
function save(now) {
  if (!A) return; A.updated = Date.now();
  clearTimeout(saveT);
  const go = () => dbPut('audits', A).catch(e => toast('Erro ao salvar: ' + e.message, 5000));
  if (now) return go(); saveT = setTimeout(go, 400);
}

/* ---------------- stats ---------------- */
function stats(a = A) {
  const c = {C: 0, NC: 0, OBS: 0, OM: 0, NA: 0, '': 0}; const byCap = {};
  for (const r of REQ) {
    const s = (a.resp[r.id] || {}).st || ''; c[s]++;
    const k = capOf(r.id); (byCap[k] ||= {C: 0, NC: 0, OBS: 0, OM: 0, NA: 0, '': 0, n: 0}); byCap[k][s]++; byCap[k].n++;
  }
  const ok = c.C + c.OBS + c.OM, av = ok + c.NC;
  const f = {NC: 0, OBS: 0, OM: 0};
  for (const r of REQ) for (const x of ((a.resp[r.id] || {}).finds || [])) f[x.type]++;
  return {c, byCap, pct: av ? ok / av * 100 : null, prog: (REQ.length - c['']) / REQ.length * 100, f, total: REQ.length};
}
const pctTxt = p => p == null ? '—' : p.toFixed(1).replace('.', ',') + ' %';
function stackBar(o, n) {
  return `<div class="bar">${['C', 'OBS', 'OM', 'NC', 'NA'].map(k => o[k] ? `<i class="st-${k}" style="width:${o[k] / n * 100}%" title="${ST[k]}: ${o[k]}"></i>` : '').join('')}</div>`;
}

/* ---------------- files / images ---------------- */
async function imgFromBlob(blob) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(blob); const im = new Image(); im.onload = () => { res(im); URL.revokeObjectURL(u); }; im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('imagem inválida')); }; im.src = u; });
}
async function shrink(blob, max = 1600, q = .82) {
  const im = await imgFromBlob(blob); let w = im.naturalWidth, h = im.naturalHeight; const k = Math.min(1, max / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
  const out = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); return {blob: out, w, h};
}
async function addFiles(list, ctx) {
  if (!list || !list.length) return;
  let n = 0;
  for (const file of list) {
    try {
      const isImg = /^image\/(png|jpe?g|webp|gif|bmp|heic|heif)/i.test(file.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
      const rec = {id: uid(), auditId: A.id, ctx: ctx.ctx, ref: ctx.ref, name: file.name || ('print-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.png'), type: file.type || 'application/octet-stream', size: file.size, caption: '', rep: true, date: Date.now(), img: false};
      if (isImg) {
        try { const s = await shrink(file); rec.blob = s.blob; rec.w = s.w; rec.h = s.h; rec.img = true; rec.type = 'image/jpeg'; rec.size = s.blob.size; if (!/\.jpe?g$/i.test(rec.name)) rec.name = rec.name.replace(/\.[^.]+$/, '') + '.jpg'; }
        catch (e) { rec.blob = file; }
      } else rec.blob = file;
      await dbPut('files', rec); FILES.push(rec); n++;
    } catch (e) { toast('Não foi possível adicionar ' + file.name + ': ' + e.message, 5000); }
  }
  if (n) { toast(n === 1 ? 'Evidência adicionada.' : n + ' evidências adicionadas.'); save(); render(); }
}
let pickCtx = null;
function pick(kind, ctx) { pickCtx = ctx; const el = kind === 'cam' ? $('fCam') : $('fAny'); el.value = ''; el.click(); }
$('fAny').onchange = e => addFiles([...e.target.files], pickCtx);
$('fCam').onchange = e => addFiles([...e.target.files], pickCtx);
document.addEventListener('paste', e => {
  if (view !== 'audit') return;
  const items = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file');
  if (!items.length) return;
  const ctx = tab === 'check' ? {ctx: 'req', ref: curReq} : tab === 'serv' ? null : null;
  if (!ctx) { toast('Abra um requisito no checklist para colar o print como evidência.'); return; }
  e.preventDefault(); addFiles(items.map(i => i.getAsFile()).filter(Boolean), ctx);
});
async function delFile(id) { await dbDel('files', id); FILES = FILES.filter(f => f.id !== id); for (const r of Object.values(A.resp)) for (const f of r.finds || []) f.ev = (f.ev || []).filter(x => x !== id); for (const s of A.services) s.files = (s.files || []).filter(x => x !== id); if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } save(); render(); }
async function saveBlob(name, blob) {
  try {
    const dl = window.claude && typeof window.claude.use === 'function' ? await window.claude.use('downloads') : null;
    if (dl) { await dl.save({filename: name, data: blob}); toast('Arquivo salvo.'); return; }
  } catch (e) { if (e && e.code === 'declined') { toast('Download cancelado.'); return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); toast('Download iniciado.');
}
function openFile(f) {
  if (f.img) { dialog(`<h3>${esc(f.caption || f.name)}</h3><img src="${urlOf(f)}" alt="" style="max-width:100%;max-height:70vh;display:block;margin:10px auto"><div class="row" style="justify-content:flex-end"><button class="btn" data-x="dl">Baixar</button><button class="btn p" data-x="close">Fechar</button></div>`, {dl: () => saveBlob(f.name, f.blob)}); return; }
  saveBlob(f.name, f.blob);
}

/* ---------------- dialog ---------------- */
function dialog(html, handlers = {}) {
  const d = $('dlg'); d.innerHTML = html; d.showModal();
  d.onclick = e => { const b = e.target.closest('[data-x]'); if (!b) { if (e.target === d) d.close(); return; } const k = b.dataset.x; if (k === 'close') { d.close(); return; } if (handlers[k]) { const r = handlers[k](d); if (r !== false) d.close(); } };
}
function confirmBox(msg, okTxt, fn) { dialog(`<h3>Confirmar</h3><p>${msg}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-x="close">Cancelar</button><button class="btn p" data-x="ok" style="background:var(--red);border-color:var(--red)">${okTxt}</button></div>`, {ok: fn}); }

/* ---------------- rendering ---------------- */
function render() {
  const app = $('app');
  if (view === 'home') return renderHome(app);
  if (view === 'cfg') return renderCfg(app);
  $('hsub').textContent = `${A.h.num || 'Auditoria'} — ${A.h.lab || 'laboratório não informado'}`;
  const T = [['dados', 'Dados da auditoria'], ['check', 'Checklist de requisitos'], ['serv', 'Serviços acompanhados'], ['ep', 'Ensaio de proficiência'], ['find', 'Apontamentos'], ['ind', 'Indicadores'], ['rel', 'Relatório']];
  app.innerHTML = `<div class="tabs" role="tablist">${T.map(([k, v]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${v}</button>`).join('')}</div><div id="pane"></div>`;
  const p = $('pane');
  ({dados: renderDados, check: renderCheck, serv: renderServ, ep: renderEP, find: renderFind, ind: renderInd, rel: renderRel})[tab](p);
}

async function renderHome(app) {
  $('hsub').textContent = 'Checklist, evidências, apontamentos e relatório';
  const list = (await dbAll('audits')).sort((a, b) => b.updated - a.updated);
  app.innerHTML = `<section class="hero"><div><h2>Auditorias internas pela ABNT NBR ISO/IEC 17025:2017</h2>
  <p>${REQ.length} itens de verificação (seções 4 a 8 e documentos da Cgcre), cada um com descrição, evidências esperadas e documentos de referência. Registre o parecer, suas anotações, fotos e arquivos de evidência, e gere o relatório completo.</p>
  <div class="row"><button class="btn p" id="bNew">Nova auditoria</button><button class="btn" id="bImp">Importar backup (.zip)</button></div></div>
  <div class="priv"><b>Confidencialidade:</b> as auditorias, fotos e arquivos ficam gravados somente neste aparelho, no armazenamento do navegador. Nada é enviado para a internet. Para levar uma auditoria para outro aparelho ou guardar uma cópia, use <b>Exportar backup</b>.</div></section>
  <h2 style="font-size:22px;margin-bottom:10px">Minhas auditorias (${list.length})</h2>
  <div class="alist">${list.length ? list.map(a => { const s = stats(a); return `<div class="aitem"><div><h3>${esc(a.h.num)} — ${esc(a.h.lab || 'laboratório não informado')}</h3>
   <div class="small mut">${esc(a.h.periodo || 'período não informado')} · atualizado em ${new Date(a.updated).toLocaleString('pt-BR')}</div>
   <div class="row small" style="margin:6px 0">Avaliado: <b>${pctTxt(s.prog)}</b> · Atendimento: <b>${pctTxt(s.pct)}</b> · NC ${s.f.NC} · OBS ${s.f.OBS} · OM ${s.f.OM}</div>${stackBar(s.c, s.total)}</div>
   <div class="row"><button class="btn p" data-open="${a.id}">Abrir</button><button class="btn s" data-exp="${a.id}">Exportar backup</button><button class="btn s" data-dup="${a.id}">Duplicar</button><button class="btn s r" data-del="${a.id}">Excluir</button></div></div>`; }).join('')
   : `<div class="card mut">Nenhuma auditoria ainda. Clique em <b>Nova auditoria</b> para começar.</div>`}</div>`;
  $('bNew').onclick = async () => { A = newAudit(); FILES = []; await save(true); view = 'audit'; tab = 'dados'; render(); };
  $('bImp').onclick = () => { $('fImp').value = ''; $('fImp').click(); };
  app.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openAudit(b.dataset.open));
  app.querySelectorAll('[data-exp]').forEach(b => b.onclick = () => exportZip(b.dataset.exp));
  app.querySelectorAll('[data-dup]').forEach(b => b.onclick = async () => { const a = await dbGet('audits', b.dataset.dup); const n = JSON.parse(JSON.stringify(a)); n.id = uid(); n.created = n.updated = Date.now(); n.h.num += ' (cópia)'; for (const r of Object.values(n.resp)) { r.finds = (r.finds || []).map(f => ({...f, ev: []})); } n.services = n.services.map(s => ({...s, files: []})); await dbPut('audits', n); toast('Auditoria duplicada (sem os arquivos de evidência).'); render(); });
  app.querySelectorAll('[data-del]').forEach(b => b.onclick = () => confirmBox('Excluir esta auditoria e todas as suas evidências deste aparelho? Esta ação não pode ser desfeita. Se quiser guardar uma cópia, exporte o backup antes.', 'Excluir', async () => { const fs = await filesOf(b.dataset.del); await tx('files', 'readwrite', st => fs.forEach(f => st.delete(f.id))); await dbDel('audits', b.dataset.del); toast('Auditoria excluída.'); render(); }));
}
async function openAudit(id) { A = await dbGet('audits', id); FILES = await filesOf(id); view = 'audit'; tab = 'check'; curReq = REQ[0].id; render(); window.scrollTo(0, 0); }

function renderCfg(app) {
  $('hsub').textContent = 'Configurações';
  app.innerHTML = `<h2 style="margin-bottom:12px">Configurações do auditor e do relatório</h2>
  <div class="card"><div class="grid2">
   ${[['auditor', 'Nome do auditor líder'], ['titulo', 'Formação / titulação'], ['empresa', 'Empresa auditora'], ['email', 'E-mail'], ['cidade', 'Cidade (local de assinatura do relatório)'], ['formCode', 'Código do formulário do relatório (ex.: FG-16 Rev. 03)']].map(([k, l]) => `<div><label class="f" for="c_${k}">${l}</label><input class="i" id="c_${k}" data-c="${k}" value="${esc(CFG[k] || '')}"></div>`).join('')}
  </div><div style="margin-top:12px"><label class="f" for="c_qualif">Qualificação do auditor (aparece no relatório)</label><textarea class="i" id="c_qualif" data-c="qualif" rows="6" placeholder="Formação, cursos de interpretação da 17025, auditoria interna (ABNT NBR ISO 19011), incerteza de medição, experiência…">${esc(CFG.qualif || '')}</textarea></div>
  <div class="row" style="margin-top:12px"><div><b>Logotipo do relatório:</b> <img src="${CFG.logo || $('hlogo').src}" alt="" style="height:44px;vertical-align:middle;margin-left:8px;background:#fff;padding:2px;border-radius:4px"></div><button class="btn s" id="bLogo">Trocar logotipo</button>${CFG.logo ? '<button class="btn s" id="bLogoR">Usar o logotipo padrão</button>' : ''}</div>
  <p class="note">Esses dados preenchem automaticamente as novas auditorias. Ficam gravados só neste aparelho.</p></div>
  <h2 style="margin:20px 0 10px">Textos oficiais da norma</h2>
  <div class="card"><p>Os requisitos do app trazem uma descrição resumida, redigida pela Parizotto Engenharia. O texto oficial da ABNT NBR ISO/IEC 17025 é protegido por direitos autorais da ABNT; você pode colá-lo, a partir do seu exemplar licenciado, no campo <b>Texto oficial</b> de cada requisito no checklist. Ele fica salvo neste aparelho e aparece em todas as auditorias.</p>
  <p class="mut small">Textos oficiais cadastrados: <b>${Object.values(LIB.texts).filter(Boolean).length}</b> de ${REQ.length}.</p>
  <div class="row"><button class="btn s" id="bTxtExp">Exportar textos (.json)</button><button class="btn s" id="bTxtImp">Importar textos (.json)</button></div><input type="file" id="fTxt" accept=".json" hidden></div>`;
  app.querySelectorAll('[data-c]').forEach(el => el.oninput = () => { CFG[el.dataset.c] = el.value; dbPut('kv', CFG, 'cfg'); });
  $('bLogo').onclick = () => { $('fLogo').value = ''; $('fLogo').click(); };
  if ($('bLogoR')) $('bLogoR').onclick = () => { delete CFG.logo; dbPut('kv', CFG, 'cfg'); render(); };
  $('bTxtExp').onclick = () => saveBlob('textos-oficiais-17025.json', new Blob([JSON.stringify(LIB.texts, null, 1)], {type: 'application/json'}));
  $('bTxtImp').onclick = () => { $('fTxt').value = ''; $('fTxt').click(); };
  $('fTxt').onchange = async e => { try { const o = JSON.parse(await e.target.files[0].text()); let n = 0; for (const [k, v] of Object.entries(o)) if (REQ.some(r => r.id === k) && typeof v === 'string') { LIB.texts[k] = v; n++; } await dbPut('kv', LIB, 'lib'); toast(n + ' textos importados.'); render(); } catch (err) { toast('Arquivo inválido: ' + err.message, 5000); } };
}
$('fLogo').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const s = await shrink(f, 600, .9); const r = new FileReader(); r.onload = () => { CFG.logo = r.result; dbPut('kv', CFG, 'cfg'); render(); }; r.readAsDataURL(s.blob); } catch (err) { toast('Imagem inválida.'); } };

/* ---- Dados ---- */
function fld(k, label, type = 'text', opts) {
  const v = A.h[k] ?? '';
  if (type === 'sel') return `<div><label class="f" for="h_${k}">${label}</label><select class="i" id="h_${k}" data-h="${k}">${opts.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
  if (type === 'ta') return `<div style="grid-column:1/-1"><label class="f" for="h_${k}">${label}</label><textarea class="i" id="h_${k}" data-h="${k}" rows="3">${esc(v)}</textarea></div>`;
  return `<div><label class="f" for="h_${k}">${label}</label><input class="i" id="h_${k}" data-h="${k}" value="${esc(v)}"></div>`;
}
function renderDados(p) {
  p.innerHTML = `<div class="card"><h2 style="font-size:20px;margin-bottom:12px">Identificação</h2><div class="grid3">
   ${fld('num', 'Nº do relatório')}${fld('rev', 'Revisão do relatório')}${fld('emissao', 'Data de emissão')}
   ${fld('lab', 'Laboratório (razão social)')}${fld('cnpj', 'CNPJ')}${fld('acred', 'Nº da acreditação (CAL/CRL)')}
   ${fld('endereco', 'Endereço')}${fld('periodo', 'Período da auditoria')}${fld('escopo', 'Escopo / grupo de serviço / área')}
   ${fld('finalidade', 'Finalidade', 'sel', ['Programada', 'Extraordinária'])}${fld('opcao', 'Sistema de gestão', 'sel', ['Opção A', 'Opção B'])}${fld('tecnica', 'Técnica da auditoria', 'sel', ['Auditoria no local', 'Auditoria remota', 'Auditoria no local em conjunto com auditoria remota'])}
   ${fld('instalacoes', 'Instalações auditadas', 'sel', ['Instalações permanentes', 'Instalações do cliente', 'Instalações permanentes e do cliente', 'Instalações móveis / temporárias'])}${fld('abertura', 'Reunião de abertura (data e hora)')}${fld('encerramento', 'Reunião de encerramento (data e hora)')}
   ${fld('objetivo', 'Objetivo', 'ta')}${fld('criterios', 'Critérios da auditoria', 'ta')}${fld('docsAud', 'Documentos do laboratório avaliados (manual, procedimentos, formulários — com revisão)', 'ta')}${fld('confid', 'Termo de confidencialidade', 'ta')}
  </div></div>
  <div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2 style="font-size:20px">Equipe auditora</h2><button class="btn s" id="addT">Adicionar auditor</button></div>
  ${A.team.map((t, i) => `<div class="box"><div class="grid3"><div><label class="f">Nome</label><input class="i" data-arr="team" data-i="${i}" data-k="nome" value="${esc(t.nome)}"></div><div><label class="f">Papel</label><select class="i" data-arr="team" data-i="${i}" data-k="papel">${['Auditor líder', 'Auditor técnico', 'Auditor de gestão', 'Auditor de gestão e técnico', 'Especialista', 'Observador'].map(o => `<option ${o === t.papel ? 'selected' : ''}>${o}</option>`).join('')}</select></div><div><label class="f">Itens auditados</label><input class="i" data-arr="team" data-i="${i}" data-k="itens" value="${esc(t.itens)}"></div></div>
  <label class="f" style="margin-top:8px">Qualificação</label><textarea class="i" rows="4" data-arr="team" data-i="${i}" data-k="qualif">${esc(t.qualif)}</textarea><div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn s r" data-rm="team" data-i="${i}">Remover</button></div></div>`).join('')}</div>
  <div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between"><h2 style="font-size:20px">Colaboradores auditados / entrevistados</h2><button class="btn s" id="addP">Adicionar pessoa</button></div>
  ${A.people.length ? `<div class="tw" style="margin-top:10px"><table class="t"><thead><tr><th>Nome</th><th>Função</th><th></th></tr></thead><tbody>${A.people.map((x, i) => `<tr><td><input class="i" data-arr="people" data-i="${i}" data-k="nome" value="${esc(x.nome)}"></td><td><input class="i" data-arr="people" data-i="${i}" data-k="funcao" value="${esc(x.funcao)}"></td><td><button class="btn s r" data-rm="people" data-i="${i}">Remover</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Nenhuma pessoa cadastrada.</p>'}</div>
  <div class="card" style="margin-top:14px"><h2 style="font-size:20px;margin-bottom:12px">Informações adicionais e conclusão</h2><div class="grid3">
   ${fld('respSG', 'Responsável(is) pelo sistema de gestão')}${fld('respTec', 'Responsável(is) técnico(s)')}${fld('signat', 'Signatários autorizados')}
   ${fld('cumprimento', 'Cumprimento do programa', 'sel', ['Foram auditados todos os requisitos / serviços previstos no programa de auditoria.', 'Não foram auditados todos os requisitos / serviços previstos no programa de auditoria.'])}
   ${fld('consideracao', 'Consideração final dos auditores', 'sel', ['O sistema encontra-se aderente.', 'O sistema não se encontra aderente.'])}${fld('cidade', 'Cidade (assinatura)')}
   ${fld('formCode', 'Código do formulário do relatório')}
   ${fld('comentarios', 'Comentários gerais (ex.: entrevistas, comprometimento da gerência, abrangência)', 'ta')}${fld('conclusao', 'Conclusão da auditoria', 'ta')}
  </div><div class="row" style="margin-top:10px"><button class="btn s" id="sugConc">Sugerir texto de conclusão com base nos resultados</button></div></div>`;
  p.querySelectorAll('[data-h]').forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { A.h[el.dataset.h] = el.value; save(); if (el.dataset.h === 'num' || el.dataset.h === 'lab') $('hsub').textContent = `${A.h.num} — ${A.h.lab}`; }));
  p.querySelectorAll('[data-arr]').forEach(el => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { A[el.dataset.arr][+el.dataset.i][el.dataset.k] = el.value; save(); }));
  p.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { A[b.dataset.rm].splice(+b.dataset.i, 1); save(); render(); });
  $('addT').onclick = () => { A.team.push({nome: '', papel: 'Auditor técnico', itens: '', qualif: ''}); save(); render(); };
  $('addP').onclick = () => { A.people.push({nome: '', funcao: ''}); save(); render(); };
  $('sugConc').onclick = () => { const s = stats(); const t = `Foram avaliados ${REQ.length - s.c['']} dos ${REQ.length} itens de verificação (ABNT NBR ISO/IEC 17025:2017 e documentos da Cgcre), com índice de atendimento de ${pctTxt(s.pct)}. Foram registradas ${s.f.NC} não conformidade(s), ${s.f.OBS} observação(ões) e ${s.f.OM} oportunidade(s) de melhoria. ${s.f.NC ? 'O laboratório deve registrar e tratar as não conformidades conforme seus procedimentos, com análise de causa, avaliação da abrangência, ações corretivas e verificação da eficácia, e avaliar a pertinência de ações para as observações e oportunidades de melhoria.' : 'O laboratório deve avaliar a pertinência de ações para as observações e oportunidades de melhoria registradas.'}`; A.h.conclusao = A.h.conclusao ? A.h.conclusao + '\n\n' + t : t; save(); render(); toast('Texto sugerido inserido. Revise e complete.'); };
}

/* ---- Checklist ---- */
function reqMatches(r) {
  const s = (A.resp[r.id] || {}).st || '';
  if (ckFilter.st !== 'all' && (ckFilter.st === 'pend' ? s !== '' : s !== ckFilter.st)) return false;
  if (ckFilter.q) { const q = ckFilter.q.toLowerCase(); if (!(r.id + ' ' + r.t + ' ' + r.d + ' ' + r.s).toLowerCase().includes(q)) return false; }
  return true;
}
function renderCheck(p) {
  const r = REQ.find(x => x.id === curReq) || REQ[0]; const st = R(r.id);
  const evf = FILES.filter(f => f.ctx === 'req' && f.ref === r.id).sort((a, b) => a.date - b.date);
  const idx = REQ.indexOf(r);
  const groups = {}; for (const x of REQ) if (reqMatches(x)) (groups[capOf(x.id)] ||= []).push(x);
  const nf = id => FILES.filter(f => f.ctx === 'req' && f.ref === id).length;
  p.innerHTML = `<div class="ck"><aside class="side" aria-label="Requisitos">
   <div class="flt"><input class="i" id="ckq" placeholder="Buscar requisito…" value="${esc(ckFilter.q)}"><select class="i" id="cks">${[['all', 'Todos os itens'], ['pend', 'Não avaliados'], ['C', 'Conformes'], ['NC', 'Não conformes'], ['OBS', 'Observações'], ['OM', 'Oport. de melhoria'], ['NA', 'Não aplicáveis']].map(([k, v]) => `<option value="${k}" ${ckFilter.st === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
   ${Object.entries(groups).map(([k, arr]) => `<h4>${k === 'CG' ? '' : k + ' '}${esc(CAPS[k])}</h4>${arr.map(x => { const s = (A.resp[x.id] || {}).st || ''; const n = nf(x.id); return `<button class="ri" data-r="${x.id}" aria-current="${x.id === r.id}"><span class="dot ${s ? 'st-' + s : ''}"></span><b>${esc(x.id)}</b><span>${esc(x.t)}</span>${n ? `<span class="cnt">📎${n}</span>` : ''}</button>`; }).join('')}`).join('') || '<p class="mut small">Nenhum item com esse filtro.</p>'}
  </aside>
  <section class="req">
   <div class="sec">${esc(r.s)} · item ${idx + 1} de ${REQ.length}</div>
   <h2>${esc(r.id)} — ${esc(r.t)}</h2>
   <p class="desc">${esc(r.d)}</p>
   <details class="box" ${LIB.texts[r.id] ? '' : ''}><summary><b>Texto oficial da norma</b> <span class="mut small">${LIB.texts[r.id] ? '(cadastrado)' : '(opcional — cole do seu exemplar licenciado)'}</span></summary><textarea class="i" id="offT" rows="5" style="margin-top:8px" placeholder="Cole aqui o texto do requisito. Fica salvo neste aparelho para todas as auditorias.">${esc(LIB.texts[r.id] || '')}</textarea></details>
   <div class="box ev"><h3>Evidências esperadas (marque as verificadas)</h3>${r.e.map((e, i) => `<label><input type="checkbox" data-ev="${i}" ${st.ev[i] ? 'checked' : ''}> <span>${esc(e)}</span></label>`).join('')}
    ${r.r.length ? `<div style="margin-top:8px"><span class="small mut">Documentos de referência:</span><div class="chips" style="margin-top:4px">${r.r.map(d => `<span class="chip" title="${esc(DOCS[d] || '')}">${esc(d)}${DOCS[d] && DOCS[d].startsWith('Rev') ? ' ' + esc(DOCS[d].split(' — ')[0]) : ''}</span>`).join('')}</div></div>` : ''}</div>
   <div class="box"><h3>Parecer do auditor</h3><div class="verd" role="group" aria-label="Parecer">${['C', 'NC', 'OBS', 'OM', 'NA', ''].map(v => `<button data-v="${v}" aria-pressed="${st.st === v}">${ST[v]}</button>`).join('')}</div></div>
   <div class="box"><h3>Anotações / evidências objetivas</h3><textarea class="i" id="notes" rows="7" placeholder="Documentos avaliados (código, revisão, data), registros amostrados, pessoas entrevistadas, constatações…">${esc(st.notes)}</textarea></div>
   <div class="box"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Arquivos de evidência (${evf.length})</h3><div class="row"><button class="btn s p" id="bCam">Tirar foto</button><button class="btn s" id="bAny">Anexar arquivos</button></div></div>
    <div class="drop" id="drop">Arraste arquivos aqui ou cole um print (Ctrl+V). Fotos e imagens são reduzidas para no máximo 1600 px; outros arquivos (PDF, planilhas, documentos) são guardados como estão.</div>
    <div class="files">${evf.map(fileCard).join('')}</div></div>
   <div class="box"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Apontamentos deste requisito</h3><div class="row"><button class="btn s" data-nf="NC" style="border-color:var(--NC);color:var(--NC)">+ Não conformidade</button><button class="btn s" data-nf="OBS" style="border-color:var(--OBS);color:var(--OBS)">+ Observação</button><button class="btn s" data-nf="OM" style="border-color:var(--OM);color:var(--OM)">+ Oport. de melhoria</button></div></div>
    ${st.finds.map((f, i) => `<div class="find ${f.type}"><div class="row" style="justify-content:space-between"><b>${FT[f.type]}</b><button class="btn s r" data-df="${i}">Remover</button></div>
     <label class="f" style="margin-top:6px">Descrição (o que foi constatado e onde)</label><textarea class="i" rows="3" data-fd="${i}" data-k="desc">${esc(f.desc)}</textarea>
     <label class="f" style="margin-top:6px">Requisito / documento (pode detalhar a alínea ou outro documento)</label><input class="i" data-fd="${i}" data-k="req" value="${esc(f.req || r.id)}">
     ${evf.length ? `<div class="small mut" style="margin-top:6px">Evidências vinculadas (aparecem junto ao apontamento no relatório):</div><div class="row" style="margin-top:4px">${evf.map(x => `<label class="small" style="display:flex;gap:4px;align-items:center"><input type="checkbox" data-fe="${i}" value="${x.id}" ${(f.ev || []).includes(x.id) ? 'checked' : ''}> ${esc(x.caption || x.name)}</label>`).join('')}</div>` : ''}</div>`).join('') || '<p class="mut small" style="margin:8px 0 0">Nenhum apontamento.</p>'}</div>
   <div class="nav2"><button class="btn" id="prv" ${idx === 0 ? 'disabled' : ''}>← Anterior</button><button class="btn p" id="nxt" ${idx === REQ.length - 1 ? 'disabled' : ''}>Próximo →</button></div>
  </section></div>`;
  $('ckq').oninput = e => { ckFilter.q = e.target.value; const pos = e.target.selectionStart; renderCheck(p); const q = $('ckq'); q.focus(); q.setSelectionRange(pos, pos); };
  $('cks').onchange = e => { ckFilter.st = e.target.value; renderCheck(p); };
  p.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { curReq = b.dataset.r; renderCheck(p); if (innerWidth < 900) document.querySelector('.req').scrollIntoView(); });
  $('offT').oninput = e => { LIB.texts[r.id] = e.target.value; clearTimeout(renderCheck._t); renderCheck._t = setTimeout(() => dbPut('kv', LIB, 'lib'), 400); };
  p.querySelectorAll('[data-ev]').forEach(c => c.onchange = () => { st.ev[c.dataset.ev] = c.checked; save(); });
  p.querySelectorAll('.verd button').forEach(b => b.onclick = () => { st.st = b.dataset.v; save(); renderCheck(p); });
  $('notes').oninput = e => { st.notes = e.target.value; save(); };
  $('bCam').onclick = () => pick('cam', {ctx: 'req', ref: r.id});
  $('bAny').onclick = () => pick('any', {ctx: 'req', ref: r.id});
  const dz = $('drop'); dz.ondragover = e => { e.preventDefault(); dz.classList.add('on'); }; dz.ondragleave = () => dz.classList.remove('on'); dz.ondrop = e => { e.preventDefault(); dz.classList.remove('on'); addFiles([...e.dataTransfer.files], {ctx: 'req', ref: r.id}); };
  bindFileCards(p);
  p.querySelectorAll('[data-nf]').forEach(b => b.onclick = () => { st.finds.push({id: uid(), type: b.dataset.nf, desc: '', req: r.id, ev: []}); if (b.dataset.nf === 'NC' && st.st !== 'NC') st.st = 'NC'; if (b.dataset.nf !== 'NC' && !st.st) st.st = b.dataset.nf; save(); renderCheck(p); });
  p.querySelectorAll('[data-df]').forEach(b => b.onclick = () => { st.finds.splice(+b.dataset.df, 1); save(); renderCheck(p); });
  p.querySelectorAll('[data-fd]').forEach(el => el.oninput = () => { st.finds[+el.dataset.fd][el.dataset.k] = el.value; save(); });
  p.querySelectorAll('[data-fe]').forEach(c => c.onchange = () => { const f = st.finds[+c.dataset.fe]; f.ev ||= []; if (c.checked) f.ev.push(c.value); else f.ev = f.ev.filter(x => x !== c.value); save(); });
  $('prv').onclick = () => { curReq = REQ[idx - 1].id; renderCheck(p); window.scrollTo({top: 0}); };
  $('nxt').onclick = () => { curReq = REQ[idx + 1].id; renderCheck(p); window.scrollTo({top: 0}); };
}
function fileCard(f) {
  const ext = (f.name.split('.').pop() || 'arq').toUpperCase().slice(0, 5);
  return `<div class="fc"><div class="th" data-of="${f.id}" title="Abrir">${f.img ? `<img src="${urlOf(f)}" alt="">` : esc(ext)}</div><div class="bd"><div class="nm">${esc(f.name)}</div><div class="mut">${fmtSize(f.size)}</div>
   <input class="i" data-cap="${f.id}" placeholder="Legenda para o relatório" value="${esc(f.caption)}">
   <div class="ac"><label><input type="checkbox" data-rp="${f.id}" ${f.rep ? 'checked' : ''}> No relatório</label><button class="btn s r" data-dfl="${f.id}" style="margin-left:auto">Excluir</button></div></div></div>`;
}
function bindFileCards(p) {
  p.querySelectorAll('[data-of]').forEach(b => b.onclick = () => openFile(FILES.find(f => f.id === b.dataset.of)));
  p.querySelectorAll('[data-cap]').forEach(i => i.oninput = () => { const f = FILES.find(x => x.id === i.dataset.cap); f.caption = i.value; clearTimeout(i._t); i._t = setTimeout(() => dbPut('files', f), 400); });
  p.querySelectorAll('[data-rp]').forEach(c => c.onchange = () => { const f = FILES.find(x => x.id === c.dataset.rp); f.rep = c.checked; dbPut('files', f); });
  p.querySelectorAll('[data-dfl]').forEach(b => b.onclick = () => confirmBox('Excluir este arquivo de evidência?', 'Excluir', () => delFile(b.dataset.dfl)));
}

/* ---- Serviços acompanhados ---- */
const SVF = [['area', 'Área / grupo de serviço'], ['item', 'Item calibrado / ensaiado (e pontos)'], ['proc', 'Procedimento (código e revisão)'], ['inst', 'Tipo de instalação'], ['tec', 'Técnicos envolvidos'], ['equip', 'Padrões / equipamentos utilizados (identificação e validade)'], ['regs', 'Registros gerados (certificado/relatório, planilha)'], ['data', 'Data'], ['aud', 'Auditado por']];
function renderServ(p) {
  p.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:10px"><div><h2 style="font-size:22px">Serviços / métodos acompanhados</h2><p class="note">Registre as calibrações ou ensaios testemunhados, com fotos do arranjo, dos padrões e dos registros.</p></div><button class="btn p" id="addS">Adicionar serviço acompanhado</button></div>
  ${A.services.map((s, i) => { const fs = FILES.filter(f => f.ctx === 'svc' && f.ref === s.id); return `<div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><h3>Serviço ${i + 1}${s.item ? ' — ' + esc(s.item) : ''}</h3><button class="btn s r" data-rs="${i}">Remover</button></div>
   <div class="grid3" style="margin-top:10px">${SVF.map(([k, l]) => `<div><label class="f">${l}</label><input class="i" data-s="${i}" data-k="${k}" value="${esc(s[k] || '')}"></div>`).join('')}</div>
   <label class="f" style="margin-top:8px">Observações do acompanhamento</label><textarea class="i" rows="3" data-s="${i}" data-k="obs">${esc(s.obs || '')}</textarea>
   <div class="row" style="margin-top:10px"><button class="btn s p" data-sc="${s.id}">Tirar foto</button><button class="btn s" data-sa="${s.id}">Anexar arquivos</button></div>
   <div class="files">${fs.map(fileCard).join('')}</div></div>`; }).join('') || '<div class="card mut">Nenhum serviço acompanhado registrado.</div>'}`;
  $('addS').onclick = () => { A.services.push({id: uid(), area: A.h.escopo || '', item: '', proc: '', inst: 'Permanente', tec: '', equip: '', regs: '', data: today(), aud: CFG.auditor || '', obs: ''}); save(); render(); };
  p.querySelectorAll('[data-s]').forEach(el => el.oninput = () => { A.services[+el.dataset.s][el.dataset.k] = el.value; save(); });
  p.querySelectorAll('[data-rs]').forEach(b => b.onclick = () => confirmBox('Remover este serviço acompanhado e suas fotos?', 'Remover', async () => { const s = A.services[+b.dataset.rs]; for (const f of FILES.filter(f => f.ctx === 'svc' && f.ref === s.id)) await dbDel('files', f.id); FILES = FILES.filter(f => !(f.ctx === 'svc' && f.ref === s.id)); A.services.splice(+b.dataset.rs, 1); save(); render(); }));
  p.querySelectorAll('[data-sc]').forEach(b => b.onclick = () => pick('cam', {ctx: 'svc', ref: b.dataset.sc}));
  p.querySelectorAll('[data-sa]').forEach(b => b.onclick = () => pick('any', {ctx: 'svc', ref: b.dataset.sa}));
  bindFileCards(p);
}

/* ---- EP ---- */
const EPQ = [['q1', 'O laboratório definiu e documentou as partes significativas do seu escopo?'], ['q2', 'O laboratório estabeleceu um plano de participação em atividades de EP?'], ['q3', 'O plano de participação considerou o nível de risco associado às atividades de laboratório?'], ['q4', 'O plano está implementado conforme a NIT-DICLA-026?'], ['q5', 'A participação em atividades de EP está conforme o mínimo previsto na NIT-DICLA-026?'], ['q6', 'Caso não tenha participado na quantidade e frequência mínimas, o laboratório evidenciou a indisponibilidade ou inadequação de EP ou razões válidas, conforme a NIT-DICLA-026?']];
function renderEP(p) {
  p.innerHTML = `<h2 style="font-size:22px;margin-bottom:4px">Participação em ensaios de proficiência (NIT-DICLA-026 Rev. 15)</h2><p class="note" style="margin-bottom:12px">Perguntas no modelo usado em relatórios de auditoria. Detalhe as evidências no item CG-026 do checklist.</p>
  <div class="card">${EPQ.map(([k, q]) => `<div style="padding:10px 0;border-bottom:1px solid var(--line)"><div style="font-weight:700">${esc(q)}</div><div class="row" style="margin-top:6px">${['Sim', 'Não', 'Não aplicável'].map(o => `<label style="display:flex;gap:6px;align-items:center;min-height:40px"><input type="radio" name="${k}" value="${o}" ${A.ep[k] === o ? 'checked' : ''} style="width:20px;height:20px"> ${o}</label>`).join('')}</div></div>`).join('')}
  <label class="f" style="margin-top:12px">Evidências coletadas e conclusões sobre EP</label><textarea class="i" id="epo" rows="5">${esc(A.ep.obs)}</textarea></div>`;
  p.querySelectorAll('input[type=radio]').forEach(r => r.onchange = () => { A.ep[r.name] = r.value; save(); });
  $('epo').oninput = e => { A.ep.obs = e.target.value; save(); };
}

/* ---- Apontamentos ---- */
function allFinds() {
  const out = {NC: [], OBS: [], OM: []};
  for (const r of REQ) for (const f of ((A.resp[r.id] || {}).finds || [])) out[f.type].push({...f, rid: r.id, rt: r.t});
  return out;
}
function renderFind(p) {
  const F = allFinds();
  p.innerHTML = `<h2 style="font-size:22px;margin-bottom:4px">Apontamentos da auditoria</h2><p class="note" style="margin-bottom:12px">Os apontamentos são registrados em cada requisito do checklist. Clique no requisito para editar.</p>
  ${['NC', 'OBS', 'OM'].map(k => `<h3 style="margin:16px 0 8px;color:var(--${k})">${FT[k]}s (${F[k].length})</h3>${F[k].length ? `<div class="tw"><table class="t"><thead><tr><th style="width:60px">Nº</th><th>Descrição</th><th style="width:150px">Requisito</th><th style="width:90px">Evidências</th></tr></thead><tbody>${F[k].map((f, i) => `<tr><td><b>${String(i + 1).padStart(2, '0')}</b></td><td>${esc(f.desc) || '<span class="mut">(sem descrição)</span>'}</td><td><button class="btn s" data-go="${f.rid}">${esc(f.req || f.rid)}</button></td><td>${(f.ev || []).length}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Nenhum registro.</p>'}`).join('')}`;
  p.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { curReq = b.dataset.go; tab = 'check'; render(); window.scrollTo(0, 0); });
}

/* ---- Indicadores ---- */
function renderInd(p) {
  const s = stats();
  p.innerHTML = `<div class="kpis"><div class="kpi big"><b>${pctTxt(s.pct)}</b><span>Atendimento aos requisitos avaliados</span></div><div class="kpi"><b>${pctTxt(s.prog)}</b><span>Itens avaliados (${REQ.length - s.c['']} de ${REQ.length})</span></div><div class="kpi"><b style="color:var(--NC)">${s.f.NC}</b><span>Não conformidades</span></div><div class="kpi"><b>${s.f.OBS} · ${s.f.OM}</b><span>Observações · Oport. de melhoria</span></div></div>
  <div class="card"><h3 style="margin-bottom:6px">Atendimento por seção</h3><div class="legend">${['C', 'OBS', 'OM', 'NC', 'NA'].map(k => `<span><i class="dot st-${k}"></i>${ST[k]}</span>`).join('')}<span><i class="dot"></i>Não avaliado</span></div>
  ${Object.entries(s.byCap).map(([k, o]) => { const ok = o.C + o.OBS + o.OM, av = ok + o.NC; return `<div class="chrow"><div><b>${k === 'CG' ? '' : k + ' — '}${esc(CAPS[k])}</b><div class="small mut">${o.n} itens · ${o[''] } não avaliados</div></div>${stackBar(o, o.n)}<div style="text-align:right;font-weight:800">${av ? pctTxt(ok / av * 100) : '—'}</div></div>`; }).join('')}
  <p class="note">Atendimento = (Conforme + Observação + Oportunidade de melhoria) ÷ (itens avaliados, exceto Não aplicável). Observações e oportunidades de melhoria não caracterizam descumprimento do requisito.</p></div>
  <div class="card" style="margin-top:14px"><h3 style="margin-bottom:8px">Distribuição dos pareceres</h3><div class="tw"><table class="t"><thead><tr><th>Parecer</th><th>Itens</th><th>%</th></tr></thead><tbody>${['C', 'NC', 'OBS', 'OM', 'NA', ''].map(k => `<tr><td><span class="row"><i class="dot ${k ? 'st-' + k : ''}"></i>${ST[k]}</span></td><td>${s.c[k]}</td><td>${pctTxt(s.c[k] / s.total * 100)}</td></tr>`).join('')}</tbody></table></div></div>`;
}

/* ---------------- report model ---------------- */
function reportModel(opt) {
  const h = A.h, s = stats(), F = allFinds(), B = [];
  const fileById = id => FILES.find(f => f.id === id);
  const imgsOf = (fs) => fs.filter(f => f && f.img && f.rep).map(f => ({f, cap: f.caption || f.name}));
  B.push({t: 'cover'});
  B.push({t: 'h', x: '1. Identificação da auditoria'});
  B.push({t: 'kv', rows: [['Laboratório', h.lab], ['CNPJ', h.cnpj], ['Endereço', h.endereco], ['Acreditação', h.acred], ['Escopo / grupo de serviço', h.escopo], ['Período da auditoria', h.periodo], ['Finalidade', h.finalidade], ['Sistema de gestão', h.opcao], ['Técnica da auditoria', h.tecnica], ['Instalações', h.instalacoes], ['Reunião de abertura', h.abertura], ['Reunião de encerramento', h.encerramento]].filter(r => r[1])});
  B.push({t: 'h3', x: 'Objetivo'}, {t: 'p', x: h.objetivo});
  B.push({t: 'h3', x: 'Critérios da auditoria'}, {t: 'p', x: h.criterios});
  if (h.docsAud) B.push({t: 'h3', x: 'Documentos do laboratório avaliados'}, {t: 'p', x: h.docsAud});
  B.push({t: 'h', x: '2. Equipe auditora'});
  B.push({t: 'table', head: ['Auditor', 'Papel', 'Itens auditados'], rows: A.team.map(t => [t.nome, t.papel, t.itens]), w: [35, 25, 40]});
  for (const t of A.team) if (t.qualif) B.push({t: 'h3', x: 'Qualificação — ' + t.nome}, {t: 'p', x: t.qualif});
  B.push({t: 'h3', x: 'Termo de confidencialidade'}, {t: 'p', x: h.confid});
  B.push({t: 'h', x: '3. Resumo dos resultados'});
  B.push({t: 'kv', rows: [['Itens de verificação', `${REQ.length} (ABNT NBR ISO/IEC 17025:2017 e documentos da Cgcre)`], ['Itens avaliados', `${REQ.length - s.c['']} (${pctTxt(s.prog)})`], ['Índice de atendimento', pctTxt(s.pct)], ['Conformes / Não conformes', `${s.c.C} / ${s.c.NC}`], ['Com observação / oportunidade de melhoria', `${s.c.OBS} / ${s.c.OM}`], ['Não aplicáveis', String(s.c.NA)], ['Não conformidades registradas', String(s.f.NC)], ['Observações registradas', String(s.f.OBS)], ['Oportunidades de melhoria registradas', String(s.f.OM)], ['Cumprimento do programa', h.cumprimento], ['Consideração final', h.consideracao]]});
  B.push({t: 'table', head: ['Seção', 'Itens', 'C', 'NC', 'OBS', 'OM', 'NA', 'Não aval.', 'Atendimento'], rows: Object.entries(s.byCap).map(([k, o]) => { const ok = o.C + o.OBS + o.OM, av = ok + o.NC; return [(k === 'CG' ? '' : k + ' ') + CAPS[k], o.n, o.C, o.NC, o.OBS, o.OM, o.NA, o[''], av ? pctTxt(ok / av * 100) : '—']; }), w: [30, 8, 7, 7, 8, 7, 7, 10, 16], bars: s.byCap});
  if (h.comentarios) B.push({t: 'h3', x: 'Comentários'}, {t: 'p', x: h.comentarios});
  B.push({t: 'h3', x: 'Conclusão'}, {t: 'p', x: h.conclusao || '(conclusão não informada)'});
  if (A.people.length) { B.push({t: 'h', x: '4. Colaboradores auditados'}); B.push({t: 'table', head: ['Nome', 'Função'], rows: A.people.map(x => [x.nome, x.funcao]), w: [50, 50]}); }
  if (h.respSG || h.respTec || h.signat) B.push({t: 'kv', rows: [['Responsável(is) pelo sistema de gestão', h.respSG], ['Responsável(is) técnico(s)', h.respTec], ['Signatários autorizados', h.signat]].filter(r => r[1])});
  if (A.services.length) {
    B.push({t: 'h', x: '5. Serviços e métodos acompanhados'});
    A.services.forEach((sv, i) => { B.push({t: 'h3', x: `5.${i + 1} ${sv.item || 'Serviço ' + (i + 1)}`}); B.push({t: 'kv', rows: SVF.map(([k, l]) => [l, sv[k]]).filter(r => r[1]).concat(sv.obs ? [['Observações', sv.obs]] : [])}); const im = imgsOf(FILES.filter(f => f.ctx === 'svc' && f.ref === sv.id)); if (im.length) B.push({t: 'imgs', items: im}); const ot = FILES.filter(f => f.ctx === 'svc' && f.ref === sv.id && !f.img && f.rep); if (ot.length) B.push({t: 'p', x: 'Arquivos anexos: ' + ot.map(f => f.name).join('; ')}); });
  }
  B.push({t: 'h', x: '6. Participação em ensaios de proficiência (NIT-DICLA-026)'});
  B.push({t: 'table', head: ['Questão', 'Resposta'], rows: EPQ.map(([k, q]) => [q, A.ep[k] || '—']), w: [80, 20]});
  if (A.ep.obs) B.push({t: 'p', x: A.ep.obs});
  B.push({t: 'h', x: '7. Apontamentos'});
  let fig = 0;
  for (const k of ['NC', 'OBS', 'OM']) {
    B.push({t: 'h3', x: `7.${['NC', 'OBS', 'OM'].indexOf(k) + 1} ${FT[k]}s`});
    if (!F[k].length) { B.push({t: 'p', x: `Não foi registrada nenhuma ${FT[k].toLowerCase()}.`}); continue; }
    B.push({t: 'table', head: ['Nº', 'Descrição', 'Requisito'], rows: F[k].map((f, i) => [k + ' ' + String(i + 1).padStart(2, '0'), f.desc, f.req || f.rid]), w: [11, 69, 20], kind: k});
    F[k].forEach((f, i) => { const im = imgsOf((f.ev || []).map(fileById)); if (im.length) B.push({t: 'p', x: `Evidências de ${k} ${String(i + 1).padStart(2, '0')}:`, b: true}, {t: 'imgs', items: im}); });
  }
  B.push({t: 'p', x: 'NC = não conformidade; OBS = observação; OM = oportunidade de melhoria. O laboratório deve registrar e tratar as não conformidades conforme seus procedimentos (correção, análise de causa, abrangência, ação corretiva e verificação da eficácia).', small: true});
  B.push({t: 'h', x: '8. Evidências coletadas por requisito'});
  for (const cap of Object.keys(CAPS)) {
    const items = REQ.filter(r => capOf(r.id) === cap);
    B.push({t: 'h3', x: (cap === 'CG' ? '' : cap + ' — ') + CAPS[cap]});
    const rows = [];
    for (const r of items) {
      const st = A.resp[r.id] || {}; if (!opt.pend && !st.st) continue;
      const ev = r.e.filter((e, i) => (st.ev || {})[i]);
      rows.push({r, st: st.st || '', notes: st.notes || '', ev, imgs: imgsOf(FILES.filter(f => f.ctx === 'req' && f.ref === r.id)), others: FILES.filter(f => f.ctx === 'req' && f.ref === r.id && !f.img && f.rep), off: opt.off ? (LIB.texts[r.id] || '') : ''});
    }
    if (!rows.length) { B.push({t: 'p', x: 'Nenhum item avaliado nesta seção.'}); continue; }
    for (const x of rows) B.push({t: 'req', ...x, desc: opt.desc});
  }
  const anex = FILES.filter(f => f.rep);
  if (anex.length) { B.push({t: 'h', x: '9. Relação de arquivos de evidência'}); B.push({t: 'table', head: ['Arquivo', 'Tipo', 'Tamanho', 'Vínculo', 'Legenda'], rows: anex.map(f => [f.name, f.img ? 'Imagem' : (f.name.split('.').pop() || '').toUpperCase(), fmtSize(f.size), f.ctx === 'req' ? 'Requisito ' + f.ref : 'Serviço acompanhado', f.caption]), w: [30, 10, 10, 20, 30]}); }
  B.push({t: 'sign'});
  return B;
}

/* ---- HTML renderer ---- */
async function blobToDataURL(b) { return new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); }
async function renderReportHTML(opt, inline) {
  const B = reportModel(opt); const h = A.h; let fig = 0; let out = '';
  const logo = CFG.logo || (inline ? await blobToDataURL(await (await fetch($('hlogo').src)).blob()) : $('hlogo').src);
  const src = async f => inline ? await blobToDataURL(f.blob) : urlOf(f);
  const P = t => esc(t).replace(/\n/g, '<br>');
  for (const b of B) {
    if (b.t === 'cover') out += `<div class="rh"><img src="${logo}" alt=""><div>${esc(h.formCode || '')}<br>Relatório nº <b>${esc(h.num)}</b> ${esc(h.rev)}<br>Emissão: ${esc(h.emissao)}</div></div><h1>Relatório de Auditoria Interna</h1><p style="text-align:center;margin:0 0 6px"><b>ABNT NBR ISO/IEC 17025:2017</b> — ${esc(h.lab)}</p>`;
    else if (b.t === 'h') out += `<h2>${esc(b.x)}</h2>`;
    else if (b.t === 'h3') out += `<h3>${esc(b.x)}</h3>`;
    else if (b.t === 'p') out += `<p style="${b.small ? 'font-size:12px;color:#444' : ''}">${b.b ? '<b>' : ''}${P(b.x)}${b.b ? '</b>' : ''}</p>`;
    else if (b.t === 'kv') out += `<table class="kv"><tbody>${b.rows.map(r => `<tr><td>${esc(r[0])}</td><td>${P(r[1])}</td></tr>`).join('')}</tbody></table>`;
    else if (b.t === 'table') out += `<table><thead><tr>${b.head.map(x => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${b.rows.map(r => `<tr>${r.map((c, i) => `<td style="${b.kind && i === 0 ? 'white-space:nowrap;font-weight:700' : ''}">${P(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    else if (b.t === 'imgs') { let s = '<div class="imgs">'; for (const it of b.items) { fig++; s += `<figure><img src="${await src(it.f)}" alt=""><figcaption>Figura ${fig} — ${esc(it.cap)}</figcaption></figure>`; } out += s + '</div>'; }
    else if (b.t === 'req') {
      const col = {C: '#0f8a5f', NC: '#d8232a', OBS: '#c98a00', OM: '#2b6fd6', NA: '#7b8499', '': '#7b8499'}[b.st];
      out += `<table style="margin-top:10px"><tbody><tr><th style="width:22%">${esc(b.r.id)}</th><th>${esc(b.r.t)}</th><th style="width:22%;background:${col};color:#fff">${ST[b.st]}</th></tr>`;
      if (b.desc) out += `<tr><td colspan="3" style="font-size:12.5px;color:#333">${esc(b.r.d)}</td></tr>`;
      if (b.off) out += `<tr><td colspan="3" style="font-size:12.5px;color:#333"><i>${P(b.off)}</i></td></tr>`;
      out += `<tr><td colspan="3">${b.notes ? P(b.notes) : '<span style="color:#777">Sem anotações.</span>'}${b.ev.length ? `<div style="margin-top:4px;font-size:12.5px"><b>Evidências verificadas:</b> ${esc(b.ev.join('; '))}</div>` : ''}${b.others.length ? `<div style="margin-top:4px;font-size:12.5px"><b>Arquivos:</b> ${esc(b.others.map(f => f.caption ? f.caption + ' (' + f.name + ')' : f.name).join('; '))}</div>` : ''}</td></tr></tbody></table>`;
      if (b.imgs.length) { let s = '<div class="imgs">'; for (const it of b.imgs) { fig++; s += `<figure><img src="${await src(it.f)}" alt=""><figcaption>Figura ${fig} — ${esc(b.r.id)}: ${esc(it.cap)}</figcaption></figure>`; } out += s + '</div>'; }
    }
    else if (b.t === 'sign') out += `<p style="margin-top:30px">${esc(h.cidade || '')}${h.cidade ? ', ' : ''}${esc(h.emissao)}.</p><div class="sig"><div>${esc((A.team[0] || {}).nome || '')}<br><span style="font-size:12px">${esc((A.team[0] || {}).papel || 'Auditor líder')}</span></div><div>${esc(h.respSG || '')}<br><span style="font-size:12px">Representante do laboratório</span></div></div>`;
  }
  return out;
}

/* ---- DOCX renderer ---- */
async function logoPNG() {
  const srcUrl = CFG.logo || $('hlogo').src; const blob = await (await fetch(srcUrl)).blob(); const im = await imgFromBlob(blob);
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0);
  const b = await new Promise(r => c.toBlob(r, 'image/png')); return {data: new Uint8Array(await b.arrayBuffer()), w: im.naturalWidth, h: im.naturalHeight};
}
async function buildDocx(opt) {
  const D = window.docx; if (!D) throw new Error('biblioteca de Word não carregada');
  const {Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ImageRun, Header, Footer, AlignmentType, PageNumber, BorderStyle, ShadingType, TableLayoutType} = D;
  const B = reportModel(opt); const h = A.h; const NAVY = '0A2A7A'; let fig = 0;
  const FONT = 'Calibri';
  const tr = (t, o = {}) => new TextRun({text: String(t ?? ''), font: FONT, size: o.size || 21, bold: o.bold, italics: o.it, color: o.color});
  const para = (t, o = {}) => { const lines = String(t ?? '').split('\n'); return new Paragraph({alignment: o.align, spacing: {after: o.after ?? 100}, children: lines.flatMap((l, i) => i ? [new TextRun({break: 1}), tr(l, o)] : [tr(l, o)])}); };
  const border = {style: BorderStyle.SINGLE, size: 4, color: '9AA3B5'}; const borders = {top: border, bottom: border, left: border, right: border};
  const TW = 9906; const dxa = pct => Math.round(pct * TW / 100);
  const cell = (t, o = {}) => new TableCell({borders, width: o.w ? {size: dxa(o.w), type: WidthType.DXA} : undefined, columnSpan: o.span, shading: o.fill ? {type: ShadingType.CLEAR, color: 'auto', fill: o.fill} : undefined, margins: {top: 60, bottom: 60, left: 90, right: 90}, children: Array.isArray(t) ? t : [para(t, {size: o.size || 19, bold: o.bold, color: o.color, after: 0})]});
  const table = (rows, widths) => new Table({width: {size: TW, type: WidthType.DXA}, layout: TableLayoutType.FIXED, columnWidths: widths ? widths.map(dxa) : undefined, rows});
  const imgRun = (f, maxW = 300, maxH = 230) => { const k = Math.min(maxW / f.w, maxH / f.h, 1); return f._buf ? new ImageRun({type: 'jpg', data: f._buf, transformation: {width: Math.round(f.w * k), height: Math.round(f.h * k)}}) : null; };
  // preload image buffers
  const need = new Set(); for (const b of B) { if (b.t === 'imgs') b.items.forEach(i => need.add(i.f)); if (b.t === 'req') b.imgs.forEach(i => need.add(i.f)); }
  for (const f of need) f._buf = new Uint8Array(await f.blob.arrayBuffer());
  const imgGrid = (items, prefix) => {
    const rows = []; for (let i = 0; i < items.length; i += 2) {
      const pair = items.slice(i, i + 2);
      rows.push(new TableRow({cantSplit: true, children: pair.map(it => { fig++; return new TableCell({borders, width: {size: dxa(50), type: WidthType.DXA}, margins: {top: 80, bottom: 80, left: 80, right: 80}, children: [new Paragraph({alignment: AlignmentType.CENTER, children: [imgRun(it.f)]}), para(`Figura ${fig} — ${prefix ? prefix + ': ' : ''}${it.cap}`, {size: 17, align: AlignmentType.CENTER, after: 0})]}); }).concat(pair.length === 1 ? [new TableCell({borders, width: {size: dxa(50), type: WidthType.DXA}, children: [new Paragraph('')]})] : [])}));
    }
    return table(rows, [50, 50]);
  };
  const lg = await logoPNG(); const lk = 46 / lg.h;
  const children = [];
  const H = (t, lvl) => new Paragraph({spacing: {before: lvl === 1 ? 300 : 180, after: 100}, keepNext: true, border: lvl === 1 ? {bottom: {style: BorderStyle.SINGLE, size: 12, color: NAVY, space: 2}} : undefined, children: [tr(t, {bold: true, size: lvl === 1 ? 26 : 22, color: NAVY})]});
  for (const b of B) {
    if (b.t === 'cover') { children.push(para('Relatório de Auditoria Interna', {size: 36, bold: true, color: NAVY, align: AlignmentType.CENTER, after: 40}), para('ABNT NBR ISO/IEC 17025:2017', {size: 24, bold: true, align: AlignmentType.CENTER, after: 40}), para(h.lab || '', {size: 24, align: AlignmentType.CENTER, after: 200})); }
    else if (b.t === 'h') children.push(H(b.x, 1));
    else if (b.t === 'h3') children.push(H(b.x, 2));
    else if (b.t === 'p') children.push(para(b.x, {size: b.small ? 17 : 21, bold: b.b, color: b.small ? '444444' : undefined}));
    else if (b.t === 'kv') { if (b.rows.length) children.push(table(b.rows.map(r => new TableRow({children: [cell(r[0], {w: 32, fill: 'F3F5FA', bold: true}), cell(r[1], {w: 68})]})), [32, 68]), para('', {after: 60})); }
    else if (b.t === 'table') children.push(table([new TableRow({tableHeader: true, children: b.head.map((x, i) => cell(x, {w: b.w && b.w[i], fill: 'E6EAF3', bold: true, color: NAVY}))})].concat(b.rows.map(r => new TableRow({cantSplit: true, children: r.map((c, i) => cell(String(c ?? ''), {w: b.w && b.w[i], bold: b.kind && i === 0}))}))), b.w), para('', {after: 60}));
    else if (b.t === 'imgs') children.push(imgGrid(b.items), para('', {after: 60}));
    else if (b.t === 'req') {
      const col = {C: '0F8A5F', NC: 'D8232A', OBS: 'C98A00', OM: '2B6FD6', NA: '7B8499', '': '7B8499'}[b.st];
      const rows = [new TableRow({cantSplit: true, children: [cell(b.r.id, {w: 16, fill: 'E6EAF3', bold: true, color: NAVY}), cell(b.r.t, {w: 60, fill: 'E6EAF3', bold: true, color: NAVY}), cell(ST[b.st], {w: 24, fill: col, bold: true, color: 'FFFFFF'})]})];
      if (b.desc) rows.push(new TableRow({children: [cell(b.r.d, {span: 3, size: 17, color: '333333'})]}));
      if (b.off) rows.push(new TableRow({children: [cell(b.off, {span: 3, size: 17, color: '333333'})]}));
      const body = [para(b.notes || 'Sem anotações.', {size: 19, after: 40, color: b.notes ? undefined : '777777'})];
      if (b.ev.length) body.push(para('Evidências verificadas: ' + b.ev.join('; '), {size: 17, after: 20}));
      if (b.others.length) body.push(para('Arquivos: ' + b.others.map(f => f.caption ? f.caption + ' (' + f.name + ')' : f.name).join('; '), {size: 17, after: 20}));
      rows.push(new TableRow({children: [cell(body, {span: 3})]}));
      children.push(table(rows, [16, 60, 24])); if (b.imgs.length) children.push(imgGrid(b.imgs, b.r.id)); children.push(para('', {after: 60}));
    }
    else if (b.t === 'sign') { children.push(para(`${h.cidade ? h.cidade + ', ' : ''}${h.emissao}.`, {after: 600})); children.push(table([new TableRow({children: [new TableCell({width: {size: dxa(42), type: WidthType.DXA}, borders: {top: border, bottom: {style: BorderStyle.NONE}, left: {style: BorderStyle.NONE}, right: {style: BorderStyle.NONE}}, children: [para((A.team[0] || {}).nome || '', {align: AlignmentType.CENTER, after: 0}), para((A.team[0] || {}).papel || 'Auditor líder', {align: AlignmentType.CENTER, size: 17})]}), new TableCell({borders: {top: {style: BorderStyle.NONE}, bottom: {style: BorderStyle.NONE}, left: {style: BorderStyle.NONE}, right: {style: BorderStyle.NONE}}, children: [para('')]}), new TableCell({borders: {top: border, bottom: {style: BorderStyle.NONE}, left: {style: BorderStyle.NONE}, right: {style: BorderStyle.NONE}}, children: [para(h.respSG || '', {align: AlignmentType.CENTER, after: 0}), para('Representante do laboratório', {align: AlignmentType.CENTER, size: 17})]})]})], [42, 16, 42])); }
  }
  const header = new Header({children: [new Table({width: {size: TW, type: WidthType.DXA}, layout: TableLayoutType.FIXED, columnWidths: [dxa(45), dxa(55)], rows: [new TableRow({children: [new TableCell({borders: {top: {style: BorderStyle.NONE}, left: {style: BorderStyle.NONE}, right: {style: BorderStyle.NONE}, bottom: {style: BorderStyle.SINGLE, size: 12, color: NAVY}}, width: {size: dxa(45), type: WidthType.DXA}, children: [new Paragraph({children: [new ImageRun({type: 'png', data: lg.data, transformation: {width: Math.round(lg.w * lk), height: 46}})]})]}), new TableCell({borders: {top: {style: BorderStyle.NONE}, left: {style: BorderStyle.NONE}, right: {style: BorderStyle.NONE}, bottom: {style: BorderStyle.SINGLE, size: 12, color: NAVY}}, width: {size: dxa(55), type: WidthType.DXA}, children: [para('Relatório de Auditoria Interna — ABNT NBR ISO/IEC 17025:2017', {size: 16, bold: true, color: NAVY, align: AlignmentType.RIGHT, after: 0}), para(`Relatório nº ${h.num} ${h.rev}${h.formCode ? ' · ' + h.formCode : ''}`, {size: 16, align: AlignmentType.RIGHT, after: 0})]})]})]})]});
  const footer = new Footer({children: [new Paragraph({alignment: AlignmentType.CENTER, children: [new TextRun({font: FONT, size: 16, children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES]}), new TextRun({font: FONT, size: 16, text: `   ·   ${CFG.empresa || ''} — documento confidencial`})]})]});
  const doc = new Document({creator: CFG.auditor || 'Auditor', title: `Relatório de Auditoria Interna ${h.num}`, styles: {default: {document: {run: {font: FONT, size: 21}}}}, sections: [{properties: {page: {size: {width: 11906, height: 16838}, margin: {top: 1300, bottom: 1000, left: 1000, right: 1000, header: 500, footer: 400}}}, headers: {default: header}, footers: {default: footer}, children}]});
  return Packer.toBlob(doc);
}

/* ---- Relatório tab ---- */
const ROPT = {desc: true, off: false, pend: false};
async function renderRel(p) {
  const s = stats();
  p.innerHTML = `<div class="card noprint"><div class="row" style="justify-content:space-between"><div><h2 style="font-size:22px">Relatório da auditoria</h2><p class="note">Pré-visualização abaixo. O Word (.docx) traz cabeçalho com logotipo, numeração de páginas, tabelas, apontamentos e fotos; o HTML abre em qualquer navegador e pode ser salvo em PDF pela impressão.</p></div>
  <div class="row"><button class="btn p" id="bDocx">Baixar Word (.docx)</button><button class="btn" id="bHtml">Baixar HTML</button><button class="btn" id="bPrint">Imprimir / salvar PDF</button></div></div>
  <div class="row small" style="margin-top:10px"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="oDesc" ${ROPT.desc ? 'checked' : ''}> Incluir a descrição de cada requisito</label><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="oOff" ${ROPT.off ? 'checked' : ''}> Incluir o texto oficial cadastrado</label><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="oPend" ${ROPT.pend ? 'checked' : ''}> Incluir itens não avaliados</label></div>
  ${s.c[''] ? `<p class="note" style="color:var(--NC)">${s.c['']} item(ns) ainda não avaliado(s).</p>` : ''}${!A.h.conclusao ? '<p class="note" style="color:var(--NC)">A conclusão da auditoria ainda não foi preenchida (aba Dados da auditoria).</p>' : ''}</div>
  <div style="margin-top:16px"><div class="rep" id="rep"><p>Montando a pré-visualização…</p></div></div>`;
  $('oDesc').onchange = e => { ROPT.desc = e.target.checked; renderRel(p); };
  $('oOff').onchange = e => { ROPT.off = e.target.checked; renderRel(p); };
  $('oPend').onchange = e => { ROPT.pend = e.target.checked; renderRel(p); };
  $('rep').innerHTML = await renderReportHTML(ROPT, false);
  const fname = ('Relatorio de Auditoria ' + (A.h.num || '') + ' ' + (A.h.lab || '')).replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/\s+/g, ' ').trim();
  $('bDocx').onclick = async () => { const b = $('bDocx'); b.disabled = true; b.textContent = 'Gerando Word…'; try { const blob = await buildDocx(ROPT); await saveBlob(fname + '.docx', blob); } catch (e) { toast('Erro ao gerar o Word: ' + e.message, 6000); console.error(e); } b.disabled = false; b.textContent = 'Baixar Word (.docx)'; };
  $('bHtml').onclick = async () => { const body = await renderReportHTML(ROPT, true); const css = [...document.querySelectorAll('style')].map(s => s.textContent).filter(t => t.includes('.rep')).join('\n'); const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(fname)}</title><style>body{margin:0;background:#eef1f6}@page{size:A4;margin:16mm}${css}</style></head><body><div class="rep">${body}</div></body></html>`; await saveBlob(fname + '.html', new Blob([html], {type: 'text/html'})); };
  $('bPrint').onclick = () => { try { window.print(); } catch (e) { toast('A impressão não é permitida nesta visualização. Use Baixar HTML e imprima pelo navegador.', 6000); } };
}

/* ---------------- backup ---------------- */
async function exportZip(id) {
  if (!window.JSZip) { toast('Biblioteca de compactação ainda carregando, tente de novo.'); return; }
  const a = await dbGet('audits', id); const fs = await filesOf(id); const z = new JSZip();
  z.file('auditoria.json', JSON.stringify({app: 'auditoria17025', v: 1, audit: a, files: fs.map(f => ({...f, blob: undefined, path: 'arquivos/' + f.id + '_' + f.name.replace(/[\\/:*?"<>|]/g, '_')}))}, null, 1));
  for (const f of fs) z.file('arquivos/' + f.id + '_' + f.name.replace(/[\\/:*?"<>|]/g, '_'), f.blob);
  const blob = await z.generateAsync({type: 'blob'});
  await saveBlob(('Backup ' + a.h.num + ' ' + (a.h.lab || '')).replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/\s+/g, ' ').trim() + '.zip', blob);
}
$('fImp').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const z = await JSZip.loadAsync(file); const meta = JSON.parse(await z.file('auditoria.json').async('string'));
    if (meta.app !== 'auditoria17025') throw new Error('não é um backup deste app');
    const a = meta.audit; const exists = await dbGet('audits', a.id); if (exists) { a.id = uid(); a.h.num += ' (importada)'; }
    for (const f of meta.files) { const zf = z.file(f.path); const blob = zf ? await zf.async('blob') : new Blob([]); const rec = {...f, auditId: a.id, blob: f.img ? new Blob([blob], {type: 'image/jpeg'}) : new Blob([blob], {type: f.type})}; delete rec.path; await dbPut('files', rec); }
    await dbPut('audits', a); toast('Backup importado.'); render();
  } catch (err) { toast('Não foi possível importar: ' + err.message, 6000); }
};

/* ---------------- nav & boot ---------------- */
$('app').addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; render(); } });
$('bHome').onclick = () => { save(true); view = 'home'; A = null; render(); };
$('bCfg').onclick = () => { save(true); view = 'cfg'; render(); };
(async () => {
  try { await openDB(); } catch (e) { $('app').innerHTML = `<div class="card">Este navegador não permite armazenamento local (IndexedDB): ${esc(e.message)}. Abra o app no Chrome, Edge ou Safari fora da navegação anônima.</div>`; return; }
  CFG = {...DEF_CFG, ...((await dbGet('kv', 'cfg')) || {})};
  LIB = (await dbGet('kv', 'lib')) || {texts: {}};
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  render();
})();
window.addEventListener('beforeunload', () => { if (A) dbPut('audits', A); });
})();
