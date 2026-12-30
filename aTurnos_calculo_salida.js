/*
 * aTurnos – Planificador semanal y cálculo de salida del último día
 * Página: Registro de jornada > Detalle Diario de aTurnos (la URL se aprende al abrir el panel allí)
 *
 * Reglas (configurables con ⚙):
 *  - Jornada diaria = horas semanales / 5 (por defecto 40 h -> 8 h/día).
 *  - Objetivo semanal = jornada diaria × días laborables. No laborables: sin turno planificado (festivo),
 *    vacaciones (barra planned_holidays) o ausencia planificada que cubre todo el turno (barra negra
 *    time-absenteeism: asuntos propios, días adicionales…). Una ausencia parcial se suma como tiempo computado.
 *  - Cada día cuenta como máximo 9 h y solo dentro de la franja flexible (por defecto 07:30–20:30).
 *  - Cada día hay que cubrir el tramo obligatorio (por defecto el del turno, 09:15–14:30).
 *  - Sin pausa descontada.
 * Modo de planificación (⚙):
 *  - Viernes: pones entrada/salida de los días previos y el último día se calcula.
 *  - Flexible: cada día pendiente es Fijo (tus horas), Jornada (jornada normal) o Reparte (absorbe excedente/déficit).
 * Se guarda en localStorage: configuración ("atc-config") y plan por día de la semana ("atc-plan").
 * Solo lee la página; no modifica fichajes. Consulta el número de versión publicado y, salvo que se
 * desactive en ⚙, envía una estadística anónima de uso (versión y modo; nunca datos de fichaje ni la URL)
 * al contador indicado en config.json, junto al instalador.
 * Instalación y actualizaciones: https://davrodfer.github.io/control_turnos/instalar_marcador.html
 */
(function () {
  'use strict';

  // ---------- versión ----------
  // Al publicar una versión nueva, incrementa este número y el del fichero "version" del repositorio.
  const VERSION = 78;
  // única URL fija: la de instalación; el fichero de versión está a su lado
  const URL_INSTALAR = 'https://davrodfer.github.io/control_turnos/instalar_marcador.html';
  const URL_VERSION = new URL('version', URL_INSTALAR).href;
  const URL_CONFIG = new URL('config.json', URL_INSTALAR).href; // { "goatcounter": "https://…/count", "estadisticas": "https://…/" }
  const USTORE = 'atc-url'; // última URL de Detalle Diario validada (donde se encontró la tabla)
  const SEL_FILAS = 'tr.item-user[id^="row-"]';
  // se consulta una vez por carga de página; si falla (red, proxy, CSP) no se muestra nada
  const versionPublicada = (() => {
    try {
      return fetch(URL_VERSION + '?t=' + Date.now(), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
        .then(r => (r.ok ? r.text() : null))
        .then(t => { const v = parseInt(String(t).trim(), 10); return Number.isFinite(v) ? v : null; })
        .catch(() => null);
    } catch (e) { return Promise.resolve(null); }
  })();

  // ---------- almacenamiento ----------
  const STORE = 'atc-config', PSTORE = 'atc-plan';
  const DEF = { horasSemana: 40 * 60, maxDia: 9 * 60, flexIni: 7 * 60 + 30, flexFin: 20 * 60 + 30, oblIni: null, oblFin: null, font: 13, modo: 'viernes', stats: true };

  // ---------- estadística anónima de uso ----------
  // Un evento por carga de página: "panel-v<versión>-<modo>". Sin cookies, sin identificadores,
  // sin referrer y sin datos de la página. Si config.json no existe o falla, no se envía nada.
  let configRemota = null;
  const cargaConfig = () => configRemota || (configRemota = (() => {
    try {
      return fetch(URL_CONFIG + '?t=' + Date.now(), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
        .then(r => (r.ok ? r.json() : null)).catch(() => null);
    } catch (e) { return Promise.resolve(null); }
  })());
  const urlHttps = v => { try { const u = new URL(v); return u.protocol === 'https:' ? u : null; } catch (e) { return null; } };
  let usoEnviado = false;
  function registraUso(modo) {
    if (usoEnviado) return;
    usoEnviado = true;
    cargaConfig().then(c => {
      const u = c && urlHttps(c.goatcounter);
      if (!u) return;
      const q = u.searchParams;
      q.set('p', `panel-v${VERSION}-${modo}`);
      q.set('t', `Panel abierto · v${VERSION} · modo ${modo}`);
      q.set('e', 'true');
      q.set('r', '');
      q.set('rnd', Math.random().toString(36).slice(2));
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = u.href;
    }).catch(() => {});
  }
  let memCfg = null, memPlan = null;
  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* nada */ } },
  };
  const loadCfg = () => memCfg || { ...DEF, ...(ls.get(STORE) || {}) };
  const saveCfg = c => { memCfg = c; return ls.set(STORE, c); };
  const resetCfg = () => { memCfg = null; ls.del(STORE); };
  const loadPlan = () => memPlan || (memPlan = { d: {}, ...(ls.get(PSTORE) || {}) });
  const savePlan = p => { memPlan = p; ls.set(PSTORE, p); };
  const resetPlan = () => { memPlan = null; ls.del(PSTORE); };

  // ---------- utilidades ----------
  const pad = n => String(n).padStart(2, '0');
  const hm = m => { const s = m < 0 ? '-' : ''; m = Math.abs(Math.round(m)); return s + Math.floor(m / 60) + ':' + pad(m % 60); };
  const hora = m => { m = Math.max(0, Math.round(m)); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
  const parseHora = s => { const r = /(\d{1,2}):(\d{2})/.exec(s || ''); return r ? (+r[1]) * 60 + (+r[2]) : null; };
  const parseDur = s => {
    if (!s || !s.trim()) return null;
    const h = /(\d+)\s*h/.exec(s), mi = /(\d+)\s*m/.exec(s);
    return (!h && !mi) ? null : (h ? +h[1] * 60 : 0) + (mi ? +mi[1] : 0);
  };
  const tip = el => { const d = document.createElement('div'); d.innerHTML = el.getAttribute('data-original-title') || el.getAttribute('title') || ''; return d.textContent || ''; };
  const ahoraMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const hoyISO = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const DIAS_L = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

  // reparto con límites: items [{min,max}], total -> Map(item -> minutos)
  function reparte(items, total) {
    const out = new Map();
    let libres = items.slice(), rest = total;
    while (libres.length) {
      const share = rest / libres.length;
      const bajos = libres.filter(i => share < i.min), altos = libres.filter(i => share > i.max);
      const viol = bajos.length ? bajos : altos; // fija primero un lado
      if (!viol.length) {
        let base = Math.floor(share), extra = Math.round(rest - base * libres.length);
        libres.forEach(i => out.set(i, base + (extra-- > 0 ? 1 : 0)));
        break;
      }
      viol.forEach(i => { const v = share < i.min ? i.min : i.max; out.set(i, v); rest -= v; });
      libres = libres.filter(i => !viol.includes(i));
    }
    return out;
  }

  function main() {
    const user = loadCfg();
    const plan = loadPlan();

    // ---------- lectura de la tabla ----------
    const rows = [...document.querySelectorAll(SEL_FILAS)];
    if (rows.length) ls.set(USTORE, { url: location.origin + location.pathname, fecha: hoyISO() });
    if (!rows.length) { alert('aTurnos: no encuentro la tabla de "Detalle Diario". Abre Registro de jornada > Detalle Diario y vuelve a ejecutarlo.'); return; }

    let turnoIni = null, turnoFin = null;
    const hoy = hoyISO();
    const dias = rows.map(tr => {
      const iso = tr.id.replace('row-', '');
      const dow = new Date(iso + 'T12:00:00').getDay();
      const intervalo = t => { const m = /(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/.exec(t); return m ? [parseHora(m[1]), parseHora(m[2])] : null; };
      const planned = tr.querySelector('.progress-bar.planned');
      const vacaciones = tr.querySelector('.progress-bar.planned_holidays, .progress-bar.holidays, .progress-bar.leave_holidays');
      const turno = planned ? intervalo(tip(planned)) : null;
      if (turno && turnoIni === null && turno[1] > turno[0]) [turnoIni, turnoFin] = turno;
      // ausencias planificadas (barra negra): completas si cubren todo el turno, si no parciales
      let ausTotal = null, credito = 0, motivo = '';
      tr.querySelectorAll('.progress-bar.time-absenteeism, .progress-bar.absenteeism, .progress-bar.leave').forEach(b => {
        const t = tip(b);
        const txt = t.split(/\n|9\d{6} -/)[0].replace(/^\s*\[[^\]]*\]\s*/, '').trim();
        const iv = intervalo(t);
        motivo = motivo || txt;
        if (!iv || iv[1] <= iv[0] || !turno || turno[1] <= turno[0] || (iv[0] <= turno[0] && iv[1] >= turno[1])) ausTotal = txt || 'Ausencia';
        else credito += iv[1] - iv[0];
      });
      let noLab = null;
      if (vacaciones) noLab = 'vacaciones';
      else if (ausTotal !== null) noLab = 'ausencia';
      else if (!planned) noLab = 'festivo';
      const laborable = !noLab;
      const tramos = [...tr.querySelectorAll('.progress-bar.time-checkin')]
        .filter(b => !/not-calculate/.test(b.className))
        .map(b => { const m = /(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2}|_+)/.exec(tip(b)); return m ? { ini: parseHora(m[1]), fin: /_/.test(m[2]) ? null : parseHora(m[2]) } : null; })
        .filter(Boolean);
      const abierto = tramos.some(t => t.fin === null);
      const c3 = parseDur(tr.querySelector('.column_detail_employee_3')?.textContent);
      const c4 = parseDur(tr.querySelector('.column_detail_employee_4')?.textContent);
      return { iso, dow, laborable, noLab, motivo: ausTotal || motivo, credito: laborable ? credito : 0, tramos, abierto, c3, c4 };
    });

    const CFG = {
      horasSemana: user.horasSemana,
      horasDia: user.horasSemana / 5,
      maxDia: user.maxDia,
      flexIni: user.flexIni,
      flexFin: user.flexFin,
      oblIni: user.oblIni ?? turnoIni ?? 9 * 60 + 15,
      oblFin: user.oblFin ?? turnoFin ?? 14 * 60 + 30,
      font: user.font,
      modo: user.modo === 'flexible' ? 'flexible' : 'viernes',
    };
    const FLEX = CFG.modo === 'flexible';
    const clip = (a, b) => Math.max(0, Math.min(b, CFG.flexFin) - Math.max(a, CFG.flexIni));

    dias.forEach(d => {
      d.trabajado = 0;
      if (!d.laborable) d.estado = (d.dow === 0 || d.dow === 6) && d.noLab === 'festivo' ? 'finde' : d.noLab;
      else if (d.abierto) d.estado = d.iso === hoy ? 'encurso' : 'sincerrar';
      else if (d.c3 !== null || d.c4 !== null) { d.estado = 'hecho'; d.trabajado = (d.c3 || 0) + (d.c4 || 0); }
      else if (d.tramos.length) { d.estado = 'hecho'; d.trabajado = Math.min(CFG.maxDia, d.tramos.reduce((s, t) => s + clip(t.ini, t.fin), 0)); }
      else d.estado = d.iso < hoy ? 'sinfichar' : 'pendiente';
      if (d.estado === 'encurso') d.entrada = Math.max(CFG.flexIni, Math.min(...d.tramos.map(t => t.ini)));
    });

    const laborables = dias.filter(d => d.laborable);
    if (!laborables.length) { alert('aTurnos: esta semana no tiene días laborables planificados.'); return; }
    const ultimo = laborables[laborables.length - 1];
    const objetivo = laborables.length * CFG.horasDia;
    // en modo viernes el último día no se planifica: es el resultado
    const restantes = dias.filter(d => (d.estado === 'pendiente' || d.estado === 'encurso') && (FLEX || d !== ultimo));
    restantes.forEach(d => {
      const p = plan.d[d.dow] || {};
      d.modo = !FLEX ? 'fijo' : (p.mode || (d === ultimo ? 'reparte' : (p.in && p.out ? 'fijo' : 'jornada')));
    });
    const UL = DIAS_L[ultimo.dow];

    // ---------- panel ----------
    document.getElementById('atc-panel')?.remove();
    const P = document.createElement('div');
    P.id = 'atc-panel';
    P.style.fontSize = CFG.font + 'px';
    P.innerHTML = `
<style>
#atc-panel{position:fixed;top:70px;right:20px;z-index:99999;width:38em;max-width:96vw;max-height:90vh;overflow:auto;background:#fff;color:#222;
 font-family:Segoe UI,Arial,sans-serif;line-height:1.4;border:1px solid #ccc;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.25)}
#atc-panel *{box-sizing:border-box}
#atc-panel header{position:sticky;top:0;background:#ffcc00;color:#003;padding:.6em .9em;font-weight:600;display:flex;justify-content:space-between;align-items:center;cursor:move}
#atc-panel header button,#atc-panel header a{border:0;background:none;font-size:1.2em;cursor:pointer;text-decoration:none;color:#003;margin-left:.3em}
#atc-panel .b{padding:.8em .9em}
#atc-panel table{width:100%;border-collapse:collapse;margin-bottom:.6em}
#atc-panel{overflow-x:hidden}
#atc-panel table{table-layout:auto}
#atc-panel td{padding:.2em .3em;border-bottom:1px solid #eee;white-space:nowrap;vertical-align:middle}
#atc-panel td.r{text-align:right;font-variant-numeric:tabular-nums;white-space:normal}
#atc-panel .tc{display:inline-flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:.25em}
#atc-panel .tc>span{white-space:nowrap}
#atc-panel .now{border:1px solid #bbb;background:#fff;border-radius:4px;padding:0 .25em;cursor:pointer;line-height:1.3}
#atc-panel input{width:7em;padding:.15em .3em;border:1px solid #bbb;border-radius:4px;font:inherit}
#atc-panel select{font:inherit;padding:.1em;border:1px solid #bbb;border-radius:4px}
#atc-panel input.sug{background:#f3f3f3;color:#666;font-style:italic}
#atc-panel input[readonly]{background:#f3f3f3}
#atc-panel .tag{font-size:.85em;padding:.05em .5em;border-radius:1em;background:#eee}
#atc-panel .festivo{background:#fde2e2}#atc-panel .vacaciones{background:#e0f2f1}#atc-panel .ausencia{background:#333;color:#fff}#atc-panel .ultimo{background:#d8ecff}#atc-panel .encurso{background:#fff3c4}#atc-panel .pendiente{background:#eee}#atc-panel .hecho{background:#dff5e1}#atc-panel .sincerrar,#atc-panel .sinfichar{background:#f9c}
#atc-panel tr.ult td:first-child{font-weight:700}
#atc-panel .res{margin:.6em 0;padding:.6em;border-radius:6px;background:#f4f7fb}
#atc-panel .big{font-size:1.5em;font-weight:700}
#atc-panel .warn{color:#b00020;font-size:.9em;margin-top:.3em}
#atc-panel .row{display:flex;justify-content:space-between;align-items:center;margin:.3em 0;gap:.5em}
#atc-panel .muted{color:#666;font-size:.9em}
#atc-panel .dur{display:inline-block;min-width:3em;text-align:right;font-weight:600}
#atc-panel .bad{color:#b00020}#atc-panel .ok{color:#1b7f2a}#atc-panel .plus{color:#b36b00}
#atc-panel .mini{border:1px solid #bbb;background:#fff;border-radius:4px;padding:0 .4em;cursor:pointer;font-size:.85em}
#atc-panel .cfg{background:#fffbe6;border-bottom:1px solid #eee}
#atc-panel .cfg input[type=number]{width:5.5em}
#atc-panel .btn1,#atc-panel .btn2{border:1px solid #bbb;border-radius:4px;padding:.15em .6em;cursor:pointer;font:inherit}
#atc-panel .btn1{background:#003;color:#fff;border-color:#003}#atc-panel .btn2{background:#fff}
#atc-panel h4{margin:.6em 0 .2em;font-size:1em}
#atc-panel header a#atc-upd{background:#e65100;color:#fff;font-size:.8em;font-weight:700;padding:.1em .5em;border-radius:1em;animation:atcpulse 1.5s ease-in-out 3}
@keyframes atcpulse{50%{transform:scale(1.15)}}
</style>
<header><span>⏱ Salida ${UL} ${ultimo.iso.slice(8)}/${ultimo.iso.slice(5, 7)}</span><span><a id="atc-upd" href="${URL_INSTALAR}" target="_blank" rel="noopener noreferrer" style="display:none"></a><a href="https://buymeacoffee.com/davidrf" target="_blank" rel="noopener noreferrer" title="Invítame a un café">☕</a><button id="atc-g" title="Configuración">⚙</button><button id="atc-x" title="Cerrar">✕</button></span></header>
<div class="b cfg" id="atc-cfg" style="display:none">
  <div class="row"><span>Modo de planificación</span><select id="atc-mo">
    <option value="viernes">Viernes (el último día se calcula)</option>
    <option value="flexible">Flexible (fijar y repartir por día)</option></select></div>
  <div class="row"><span>Horas semanales</span><input type="number" id="atc-hs" min="1" max="60" step="0.25" value="${+(CFG.horasSemana / 60).toFixed(2)}"></div>
  <div class="row"><span class="muted">Jornada diaria (semanales ÷ 5)</span><b id="atc-hd"></b></div>
  <div class="row"><span>Máximo computable por día (h)</span><input type="number" id="atc-md" min="1" max="13" step="0.25" value="${+(CFG.maxDia / 60).toFixed(2)}"></div>
  <div class="row"><span>Tramo obligatorio</span><span><input type="time" id="atc-oi" value="${hora(CFG.oblIni)}"> – <input type="time" id="atc-of" value="${hora(CFG.oblFin)}"></span></div>
  <div class="row"><span>Franja horaria (cuenta)</span><span><input type="time" id="atc-fi" value="${hora(CFG.flexIni)}"> – <input type="time" id="atc-ff" value="${hora(CFG.flexFin)}"></span></div>
  <div class="row"><label for="atc-st">Enviar estadística anónima de uso <span class="muted">(versión y modo, nada más)</span></label><span><a id="atc-verstats" target="_blank" rel="noopener noreferrer" style="display:none;margin-right:.6em" title="Estadísticas públicas de uso">📊 ver</a><input type="checkbox" id="atc-st" style="width:auto" ${user.stats !== false ? 'checked' : ''}></span></div>
  <div class="row"><span>Tamaño de letra (px)</span><input type="number" id="atc-fs" min="10" max="24" step="1" value="${CFG.font}"></div>
  <div class="row"><span class="muted" id="atc-cfgmsg">Se guarda en este navegador.</span><span><button id="atc-reset" class="btn2">Restablecer</button> <button id="atc-save" class="btn1">Guardar</button></span></div>
  <div class="row"><span class="muted">Plan de entradas/salidas guardado por día de la semana</span><button id="atc-delplan" class="btn2">Borrar plan</button></div>
  <div class="row"><span class="muted">Versión ${VERSION} · <a href="${URL_INSTALAR}" target="_blank" rel="noopener noreferrer">página de instalación</a></span><span class="muted" id="atc-verinfo"></span></div>
</div>
<div class="b">
  <table id="atc-t"></table>
  ${FLEX ? `<div class="muted" style="margin-bottom:.4em">📌 Fijo: tus horas · = Jornada: ${hm(CFG.horasDia)} · ⚖ Reparte: absorbe lo que falte o sobre</div>` : ''}
  <div class="row"><span>Objetivo semanal (${laborables.length} × ${hm(CFG.horasDia)})</span><b>${hm(objetivo)}</b></div>
  <div class="row"><span>${FLEX ? 'Hecho + planificado' : `Hecho + previsto antes del ${UL}`}</span><b id="atc-tot"></b></div>
  <div class="row"><span>${FLEX ? 'Saldo al final de la semana' : 'Saldo a favor acumulado'}</span><b id="atc-saldo"></b></div>
  <div class="row"><span>Necesitas el ${UL}</span><b id="atc-need"></b></div>
  <div class="row"><span title="Total de la semana (hecho + previsto) por encima del objetivo semanal">Horas extra:</span><b id="atc-extra"></b></div>
  <h4>${FLEX ? `Cálculo rápido del ${UL} <span class="muted">(con el resto de días como arriba)</span>` : `Último día: ${UL}`}</h4>
  <div class="res">
    <div class="row"><span>Si entro a las</span><input type="time" id="atc-in"></div>
    <div class="row"><span>puedo salir a las</span><span class="big" id="atc-out"></span></div>
    <div class="warn" id="atc-w1"></div>
  </div>
  <div class="res">
    <div class="row"><span>Quiero salir a las</span><input type="time" id="atc-want"></div>
    <div class="row"><span>tengo que entrar a las</span><span class="big" id="atc-entry"></span></div>
    <div class="warn" id="atc-w2"></div>
  </div>
  <div class="muted">Obligatorio ${hora(CFG.oblIni)}–${hora(CFG.oblFin)} · franja ${hora(CFG.flexIni)}–${hora(CFG.flexFin)} · máx. ${hm(CFG.maxDia)}/día · jornada ${hm(CFG.horasSemana)} sem.</div>
</div>`;
    document.body.appendChild(P);
    if (user.stats !== false) registraUso(CFG.modo);
    // enlace a las estadísticas públicas (URL en config.json)
    cargaConfig().then(c => {
      const u = c && urlHttps(c.estadisticas);
      const a = P.querySelector('#atc-verstats');
      if (u && a) { a.href = u.href; a.style.display = 'inline'; }
    });
    const $ = id => P.querySelector('#' + id);
    $('atc-x').onclick = () => P.remove();
    versionPublicada.then(v => {
      if (!document.body.contains(P)) return;
      const info = $('atc-verinfo');
      if (v === null) { info.textContent = 'no se pudo comprobar actualizaciones'; return; }
      if (v === VERSION) { info.textContent = 'al día ✓'; return; }
      if (v < VERSION) { info.textContent = `publicada la ${v} (esta es más nueva)`; return; }
      const a = $('atc-upd');
      a.textContent = '⬆ v' + v;
      a.title = `Hay una versión nueva (${v}); tienes la ${VERSION}. Pulsa para abrir la página de instalación y vuelve a arrastrar el marcador.`;
      a.style.display = 'inline-block';
      info.innerHTML = `<b style="color:#e65100">nueva versión ${v} disponible</b>`;
    });
    $('atc-mo').value = CFG.modo;

    // arrastrar
    (() => {
      const h = P.querySelector('header'); let ox, oy, drag = false;
      h.addEventListener('mousedown', e => { if (e.target.closest('button,a')) return; drag = true; ox = e.clientX - P.offsetLeft; oy = e.clientY - P.offsetTop; e.preventDefault(); });
      document.addEventListener('mousemove', e => { if (!drag) return; P.style.left = (e.clientX - ox) + 'px'; P.style.top = (e.clientY - oy) + 'px'; P.style.right = 'auto'; });
      document.addEventListener('mouseup', () => drag = false);
    })();

    // ---------- filas ----------
    const ETQ = { hecho: 'hecho', festivo: 'festivo', vacaciones: 'vacaciones', ausencia: 'ausencia', sincerrar: 'sin cerrar', sinfichar: 'sin fichar', pendiente: 'previsto', encurso: 'en curso', ultimo: 'último día' };
    const T = $('atc-t');
    dias.filter(d => d.estado !== 'finde').forEach(d => {
      const tr = document.createElement('tr');
      if (d === ultimo) tr.className = 'ult';
      const nombre = `${DIAS[d.dow]} ${d.iso.slice(8)}${d.estado === 'encurso' ? ' (hoy)' : ''}`
        + (d.credito ? ` <span class="tag ausencia" title="${(d.motivo || 'Ausencia parcial').replace(/"/g, '&quot;')}: se suma como tiempo computado">+${hm(d.credito)} aus.</span>` : '');
      if (restantes.includes(d)) {
        const p = plan.d[d.dow] || {};
        const inVal = d.estado === 'encurso' ? hora(d.entrada) : (p.in || hora(CFG.flexIni));
        const outVal = p.out || (d.estado === 'encurso' ? hora(Math.min(ahoraMin(), CFG.flexFin))
          : hora(Math.min(CFG.flexFin, Math.max(parseHora(inVal) + CFG.horasDia, CFG.oblFin))));
        const col2 = FLEX ? `<select class="atc-mode" data-iso="${d.iso}">
            <option value="fijo">📌 Fijo</option><option value="jornada">= Jornada</option><option value="reparte">⚖ Reparte</option></select>`
          : `<span class="tag ${d.estado}">${ETQ[d.estado]}</span>`;
        tr.innerHTML = `<td>${nombre}</td>
          <td>${col2}</td>
          <td class="r"><div class="tc">
            <span><input type="time" class="atc-pin" data-iso="${d.iso}" value="${inVal}" ${d.estado === 'encurso' ? 'readonly title="Entrada fichada"' : ''}> →
            <input type="time" class="atc-pout" data-iso="${d.iso}" value="${outVal}"></span>
            ${d.estado === 'encurso' ? `<button class="now atc-now" data-iso="${d.iso}" title="Salir ahora">⏱</button>` : ''}
            <span>= <span class="dur" id="atc-d-${d.iso}"></span></span></div></td>`;
        T.appendChild(tr);
        if (FLEX) tr.querySelector('.atc-mode').value = d.modo;
      } else {
        const esUlt = d === ultimo && d.estado !== 'hecho';
        const cls = esUlt ? 'ultimo' : d.estado;
        const val = d.estado === 'hecho' ? hm(d.trabajado) : (!d.laborable || esUlt ? '—' : '0:00');
        const tt = d.estado === 'ausencia' && d.motivo ? ` title="${d.motivo.replace(/"/g, '&quot;')}"` : '';
        tr.innerHTML = `<td>${nombre}</td><td><span class="tag ${cls}"${tt}>${ETQ[cls]}</span></td><td class="r"><span class="dur">${val}</span></td>`;
        T.appendChild(tr);
      }
    });
    const el = (cls, d) => P.querySelector(`.${cls}[data-iso="${d.iso}"]`);
    const val = e => parseHora(e?.value);

    // último día: valores de los cálculos rápidos
    $('atc-in').value = ultimo.estado === 'encurso' ? hora(ultimo.entrada) : (plan.lastIn || hora(CFG.flexIni));
    if (ultimo.estado === 'encurso') { $('atc-in').readOnly = true; $('atc-in').title = 'Entrada fichada hoy'; }
    $('atc-want').value = plan.want || hora(CFG.oblFin);

    // ---------- cálculo ----------
    function calcula() {
      const avisos = [];
      let hecho = 0;
      dias.forEach(d => {
        if (!d.laborable) return;
        if (d.estado === 'hecho') hecho += d.trabajado;
        hecho += d.credito; // ausencia parcial: cuenta como tiempo computado
        if (d.estado === 'sincerrar' || d.estado === 'sinfichar') avisos.push(`${DIAS[d.dow]} ${d.iso.slice(8)}: ${ETQ[d.estado]} (cuento 0 h)`);
      });

      // límites y entrada de referencia de cada día restante
      const ahora = ahoraMin();
      restantes.forEach(d => {
        if (FLEX) d.modo = el('atc-mode', d).value;
        if (d.estado === 'encurso') {
          d.refIn = d.entrada;
          d.min = Math.max(CFG.oblFin, ahora) - d.entrada;
          d.max = Math.min(CFG.maxDia, CFG.flexFin - d.entrada);
        } else {
          const pin = parseHora(plan.d[d.dow]?.in);
          d.refIn = Math.min(Math.max(pin ?? CFG.flexIni, CFG.flexIni), CFG.oblIni);
          d.min = CFG.oblFin - CFG.oblIni;
          d.max = Math.min(CFG.maxDia, CFG.flexFin - CFG.flexIni);
        }
        d.min = Math.min(d.min, d.max);
      });

      // días fijos
      restantes.filter(d => d.modo === 'fijo').forEach(d => {
        const i = d.estado === 'encurso' ? d.entrada : val(el('atc-pin', d));
        const o = val(el('atc-pout', d));
        d.plan = (i !== null && o !== null && o > i) ? Math.min(CFG.maxDia, d.estado === 'encurso'
          ? d.tramos.reduce((s, t) => s + clip(t.ini, t.fin ?? o), 0) : clip(i, o)) : 0;
        d.malo = i === null || o === null || i > CFG.oblIni || o < CFG.oblFin;
      });
      // jornada normal
      restantes.filter(d => d.modo === 'jornada').forEach(d => { d.plan = Math.max(d.min, Math.min(d.max, CFG.horasDia - d.credito)); });
      // reparto
      const rep = restantes.filter(d => d.modo === 'reparte');
      const asignado = hecho + restantes.filter(d => d.modo !== 'reparte').reduce((s, d) => s + d.plan, 0);
      const mapa = reparte(rep, objetivo - asignado);
      rep.forEach(d => { d.plan = mapa.get(d); });

      // pintar horas sugeridas y duraciones
      restantes.forEach(d => {
        const iIn = el('atc-pin', d), iOut = el('atc-pout', d);
        if (d.modo !== 'fijo') {
          let e = d.refIn, t = d.plan;
          if (d.estado !== 'encurso') {
            if (e + t > CFG.flexFin) e = CFG.flexFin - t;
            if (e + t < CFG.oblFin) e = CFG.oblFin - t;
            e = Math.max(CFG.flexIni, Math.min(e, CFG.oblIni));
            iIn.value = hora(e);
          }
          iOut.value = hora(Math.min(CFG.flexFin, e + t));
          d.malo = false;
        }
        [iIn, iOut].forEach(x => x.classList.toggle('sug', d.modo !== 'fijo' && !x.readOnly));
        const ds = $('atc-d-' + d.iso);
        ds.textContent = hm(d.plan);
        ds.className = 'dur' + (d.malo ? ' bad' : '');
        ds.title = d.malo ? `No cubre el obligatorio ${hora(CFG.oblIni)}–${hora(CFG.oblFin)}` : '';
      });

      // necesidad del último día (resto como está)
      const otros = (ultimo.estado === 'hecho' ? hecho - ultimo.trabajado : hecho) + restantes.filter(d => d !== ultimo).reduce((s, d) => s + d.plan, 0);
      const sEl = $('atc-saldo');
      if (FLEX) {
        const total = hecho + restantes.reduce((s, d) => s + d.plan, 0);
        const saldo = total - objetivo;
        $('atc-tot').textContent = hm(total);
        sEl.textContent = (saldo > 0 ? '+' : '') + hm(saldo);
        sEl.className = Math.abs(saldo) <= 1 ? 'ok' : (saldo < 0 ? 'bad' : 'plus');
        if (saldo < -1 && rep.length) avisos.push(`Aunque los días "Reparte" lleguen al máximo, faltan ${hm(-saldo)}.`);
        if (saldo < -1 && !rep.length) avisos.push(`Faltan ${hm(-saldo)}: marca algún día como "Reparte" o alarga los fijos.`);
      } else {
        const saldo = otros - (laborables.length - 1) * CFG.horasDia;
        $('atc-tot').textContent = hm(otros);
        sEl.textContent = (saldo >= 0 ? '+' : '') + hm(saldo);
        sEl.className = saldo >= 0 ? 'ok' : 'bad';
      }
      const need = objetivo - otros;
      $('atc-need').textContent = hm(Math.max(0, need));

      // A) entro a X -> salgo a
      const w1 = [...avisos];
      let ultimoPrevisto = null; // horas que haría el último día según el cálculo rápido
      let e = val($('atc-in'));
      if (e !== null) {
        if (e < CFG.flexIni) { w1.push(`Antes de las ${hora(CFG.flexIni)} no cuenta; calculo desde las ${hora(CFG.flexIni)}.`); e = CFG.flexIni; }
        if (e > CFG.oblIni) w1.push(`Entras después de las ${hora(CFG.oblIni)}: no cubres el tramo obligatorio.`);
        let out = Math.max(e + need, CFG.oblFin);
        if (need > CFG.maxDia) w1.push(`Necesitas ${hm(need)} y el contador para en ${hm(CFG.maxDia)}: te faltarán ${hm(need - CFG.maxDia)}.`);
        if (out > CFG.flexFin) { w1.push(`Pasaría de las ${hora(CFG.flexFin)}, fin de la franja.`); out = CFG.flexFin; }
        if (e + need < CFG.oblFin) w1.push(`Te sobra tiempo, pero tienes que quedarte hasta las ${hora(CFG.oblFin)}.`);
        $('atc-out').textContent = hora(out);
        ultimoPrevisto = Math.min(CFG.maxDia, ultimo.estado === 'encurso'
          ? ultimo.tramos.reduce((s, t) => s + clip(t.ini, t.fin ?? out), 0) : clip(e, out));
      }
      // horas extra: exceso del total semanal (hecho + previsto) sobre el objetivo
      let totalSemana;
      if (FLEX) totalSemana = hecho + restantes.reduce((s, d) => s + d.plan, 0);
      else if (ultimo.estado === 'hecho') totalSemana = otros + ultimo.trabajado;
      else totalSemana = otros + (ultimoPrevisto ?? Math.max(0, need));
      const extra = Math.max(0, totalSemana - objetivo);
      const xEl = $('atc-extra');
      xEl.textContent = hm(extra);
      xEl.className = extra > 0 ? 'plus' : '';
      $('atc-w1').innerHTML = w1.join('<br>');

      // B) quiero salir a X -> entro a
      const w2 = [];
      let x = val($('atc-want'));
      if (x !== null) {
        if (x < CFG.oblFin) { w2.push(`No puedes salir antes de las ${hora(CFG.oblFin)}; calculo para las ${hora(CFG.oblFin)}.`); x = CFG.oblFin; }
        if (x > CFG.flexFin) { w2.push(`Después de las ${hora(CFG.flexFin)} no cuenta.`); x = CFG.flexFin; }
        let ent = x - need;
        if (need > CFG.maxDia) { w2.push(`Imposible: necesitarías ${hm(need)} y el contador para en ${hm(CFG.maxDia)}.`); $('atc-entry').textContent = '✖'; }
        else if (ent < CFG.flexIni) {
          w2.push(`Haría falta entrar antes de las ${hora(CFG.flexIni)}. Lo antes que puedes salir es a las ${hora(Math.min(CFG.flexFin, CFG.flexIni + need))}.`);
          $('atc-entry').textContent = '✖';
        } else {
          if (ent > CFG.oblIni) { w2.push(`Te basta con entrar como tarde a las ${hora(CFG.oblIni)} (inicio del obligatorio).`); ent = CFG.oblIni; }
          $('atc-entry').textContent = hora(ent);
        }
      }
      $('atc-w2').innerHTML = w2.join('<br>');
    }

    // ---------- eventos ----------
    const diaDe = t => restantes.find(d => d.iso === t.dataset.iso);
    const guardaFijo = d => {
      const o = el('atc-pout', d).value;
      plan.d[d.dow] = { ...plan.d[d.dow], ...(FLEX ? { mode: 'fijo' } : {}), out: o, ...(d.estado === 'encurso' ? {} : { in: el('atc-pin', d).value }) };
    };
    P.addEventListener('input', ev => {
      const t = ev.target;
      if (t.closest('#atc-cfg')) return; // la configuración se aplica al guardar
      if (t.classList.contains('atc-mode')) {
        const d = diaDe(t);
        if (t.value === 'fijo') guardaFijo(d); else plan.d[d.dow] = { ...plan.d[d.dow], mode: t.value };
        savePlan(plan);
      } else if (t.classList.contains('atc-pin') || t.classList.contains('atc-pout')) {
        const d = diaDe(t);
        if (FLEX) el('atc-mode', d).value = 'fijo';
        guardaFijo(d); savePlan(plan);
      } else if (t.id === 'atc-in' && !t.readOnly) { plan.lastIn = t.value; savePlan(plan); }
      else if (t.id === 'atc-want') { plan.want = t.value; savePlan(plan); }
      calcula();
    });
    P.querySelectorAll('.atc-now').forEach(b => b.onclick = () => {
      const d = diaDe(b);
      if (FLEX) el('atc-mode', d).value = 'fijo';
      el('atc-pout', d).value = hora(Math.min(ahoraMin(), CFG.flexFin));
      calcula(); // "ahora" no se guarda como patrón
    });

    calcula();
    const timer = setInterval(() => { if (!document.body.contains(P)) return clearInterval(timer); calcula(); }, 60000);

    // ---------- configuración ----------
    $('atc-g').onclick = () => { const c = $('atc-cfg'); c.style.display = c.style.display === 'none' ? 'block' : 'none'; };
    const num = id => { const v = parseFloat(String($(id).value).replace(',', '.')); return isFinite(v) ? v : NaN; };
    const preview = () => { const s = num('atc-hs') * 60; $('atc-hd').textContent = s > 0 ? hm(s / 5) : '—'; };
    $('atc-hs').addEventListener('input', preview);
    preview();
    $('atc-save').onclick = () => {
      const c = {
        horasSemana: Math.round(num('atc-hs') * 60), maxDia: Math.round(num('atc-md') * 60),
        oblIni: parseHora($('atc-oi').value), oblFin: parseHora($('atc-of').value),
        flexIni: parseHora($('atc-fi').value), flexFin: parseHora($('atc-ff').value),
        font: Math.round(num('atc-fs')),
        modo: $('atc-mo').value,
        stats: $('atc-st').checked,
      };
      const msg = [];
      if (!(c.horasSemana > 0 && c.horasSemana <= 3600)) msg.push('horas semanales');
      if (!(c.maxDia > 0 && c.maxDia <= 13 * 60)) msg.push('máximo diario');
      if ([c.oblIni, c.oblFin, c.flexIni, c.flexFin].some(v => v === null) || !(c.flexIni <= c.oblIni && c.oblIni < c.oblFin && c.oblFin <= c.flexFin))
        msg.push('horarios (franja ≤ obligatorio ≤ franja)');
      if (!(c.font >= 10 && c.font <= 24)) msg.push('tamaño de letra (10–24)');
      if (msg.length) { $('atc-cfgmsg').textContent = 'Revisa: ' + msg.join(', ') + '.'; return; }
      saveCfg(c);
      const left = P.style.left, top = P.style.top;
      main();
      const N = document.getElementById('atc-panel');
      if (N && left) { N.style.left = left; N.style.top = top; N.style.right = 'auto'; }
    };
    $('atc-reset').onclick = () => { resetCfg(); main(); };
    $('atc-delplan').onclick = () => { resetPlan(); main(); };
  }

  // ---------- arranque: comprueba que estamos en Detalle Diario ----------
  function aviso(texto) {
    document.getElementById('atc-toast')?.remove();
    const t = document.createElement('div');
    t.id = 'atc-toast';
    t.textContent = texto;
    t.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#ffcc00;color:#003;'
      + 'font:600 15px Segoe UI,Arial,sans-serif;padding:12px 20px;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.3);max-width:90vw;text-align:center';
    (document.body || document.documentElement).appendChild(t);
    return t;
  }
  // URL validada guardada en este navegador (solo legible desde el mismo dominio)
  const guardada = (() => {
    const g = ls.get(USTORE);
    try { const u = new URL(g && g.url); return /^https?:$/.test(u.protocol) ? u : null; } catch (e) { return null; }
  })();
  const enDetalle = !!guardada && location.origin === guardada.origin && location.pathname.replace(/\/$/, '') === guardada.pathname.replace(/\/$/, '');
  if (document.querySelector(SEL_FILAS)) {
    main();
  } else if (!guardada) {
    main(); // sin URL validada: aviso de tabla no encontrada, como siempre
  } else if (!enDetalle) {
    aviso('⏱ Te llevo a Detalle Diario… Cuando cargue, pulsa de nuevo el marcador.');
    setTimeout(() => { location.href = guardada.href; }, 1500);
  } else {
    // en la página validada pero la tabla aún no está: espera hasta 10 s
    const t = aviso('⏱ Esperando a que cargue la tabla de fichajes…');
    let n = 0;
    const iv = setInterval(() => {
      if (document.querySelector(SEL_FILAS)) { clearInterval(iv); t.remove(); main(); }
      else if (++n >= 20) { clearInterval(iv); t.remove(); main(); }
    }, 500);
  }
})();
