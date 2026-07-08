// ── State ─────────────────────────────────────────────────────────────────────

const S = {
  step: 1,
  structure: 'alpha',
  dims: [4, 4, 4],
  direction: 'z',
  shape: 'cylinder',
  diameter: 2.0,
  diameter_2: 1.0,
  reservoir: 0,
  hydroIn: 0,
  hydroEx: 0,
  attachments: [],
  jobId: null,
  pollTimer: null,
};

let attIdSeq = 0;

// ── Helpers ───────────────────────────────────────────────────────────────────

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ── Step navigation ───────────────────────────────────────────────────────────

window.goStep = function(n) {
  document.querySelectorAll('.step-section').forEach(el => el.classList.remove('active'));
  document.getElementById(`step-${n}`).classList.add('active');

  document.querySelectorAll('.step-item').forEach((el, i) => {
    el.classList.remove('active', 'done');
    if (i + 1 < n) el.classList.add('done');
    if (i + 1 === n) el.classList.add('active');
  });

  document.querySelectorAll('.step-item.done .step-dot').forEach(dot => {
    if (!dot.dataset.orig) dot.dataset.orig = dot.textContent;
    dot.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M20 6L9 17l-5-5"/></svg>`;
  });
  document.querySelectorAll('.step-item:not(.done) .step-dot').forEach(dot => {
    if (dot.dataset.orig) dot.textContent = dot.dataset.orig;
  });

  S.step = n;
  if (n === 4) buildSummary();
};

// ── Selection grids ───────────────────────────────────────────────────────────

document.getElementById('structure-grid').addEventListener('click', e => {
  const card = e.target.closest('.sel-card');
  if (!card) return;
  document.querySelectorAll('#structure-grid .sel-card').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
  S.structure = card.dataset.val;
});

document.getElementById('shape-grid').addEventListener('click', e => {
  const card = e.target.closest('.sel-card');
  if (!card) return;
  document.querySelectorAll('#shape-grid .sel-card').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
  S.shape = card.dataset.val;
});

document.getElementById('direction-ctrl').addEventListener('click', e => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  document.querySelectorAll('#direction-ctrl .seg-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  S.direction = btn.dataset.val;
});

// ── Dimension inputs ──────────────────────────────────────────────────────────

['x','y','z'].forEach((ax, i) => {
  document.getElementById(`dim-${ax}`).addEventListener('input', e => {
    S.dims[i] = parseFloat(e.target.value) || 4;
  });
});

['reservoir','hydro-in','hydro-ex'].forEach(id => {
  document.getElementById(id).addEventListener('input', e => {
    const v = parseFloat(e.target.value) || 0;
    if (id === 'reservoir') S.reservoir = v;
    if (id === 'hydro-in')  S.hydroIn = v;
    if (id === 'hydro-ex')  S.hydroEx = v;
  });
});

// ── Attachments ───────────────────────────────────────────────────────────────

window.addAttachment = function() {
  const att = {
    id: ++attIdSeq,
    mol_type: 'tms',
    length: 4,
    pos_k: 2,
    atoms: [],
    mount: 0,
    axis: [0, 1],
    amount: 100,
    inp: 'num',
    surface: 'in',
  };
  S.attachments.push(att);
  renderAttachments();
};

window.removeAttachment = function(id) {
  S.attachments = S.attachments.filter(a => a.id !== id);
  renderAttachments();
};

window.openEditorFor = function(id) {
  const att = S.attachments.find(a => a.id === id);
  if (!att) return;
  openEditor(att);
};

function renderAttachments() {
  const list  = document.getElementById('attachment-list');
  const empty = document.getElementById('attachment-empty');

  if (S.attachments.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  list.innerHTML = S.attachments.map(att => `
    <div class="att-card" id="att-card-${att.id}">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <span class="fw-semibold small" style="color:#90CAF9">Attachment #${att.id}</span>
        <div class="d-flex gap-2">
          <button class="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1" onclick="openEditorFor(${att.id})">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            Edit
          </button>
          <button class="btn btn-outline-danger btn-sm" onclick="removeAttachment(${att.id})">Remove</button>
        </div>
      </div>
      <div class="row g-2 mb-2">
        <div class="col-12 col-sm-4">
          <label class="form-label small text-secondary mb-1">Molecule</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'mol_type',this.value)">
            ${['tms','silanol','alkane','alcohol','ketone','custom'].map(t =>
              `<option value="${t}" ${att.mol_type===t?'selected':''}>${t.charAt(0).toUpperCase()+t.slice(1)}</option>`
            ).join('')}
          </select>
        </div>
        ${['alkane','alcohol','ketone'].includes(att.mol_type) ? `
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Length (n)</label>
          <input type="number" class="form-control form-control-sm" value="${att.length}" min="1" max="20" onchange="updateAtt(${att.id},'length',+this.value)">
        </div>` : ''}
        ${att.mol_type==='ketone' ? `
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Keto pos</label>
          <input type="number" class="form-control form-control-sm" value="${att.pos_k}" min="1" max="${att.length-1}" onchange="updateAtt(${att.id},'pos_k',+this.value)">
        </div>` : ''}
      </div>
      <div class="row g-2 mb-2">
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Amount</label>
          <input type="number" class="form-control form-control-sm" value="${att.amount}" min="0" step="10" onchange="updateAtt(${att.id},'amount',+this.value)">
        </div>
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Unit</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'inp',this.value)">
            <option value="num"    ${att.inp==='num'    ?'selected':''}>Count</option>
            <option value="molar"  ${att.inp==='molar'  ?'selected':''}>Molar</option>
            <option value="percent"${att.inp==='percent'?'selected':''}>Percent</option>
          </select>
        </div>
        <div class="col-6 col-sm-4">
          <label class="form-label small text-secondary mb-1">Surface</label>
          <select class="form-select form-select-sm" onchange="updateAtt(${att.id},'surface',this.value)">
            <option value="in" ${att.surface==='in' ?'selected':''}>Interior</option>
            <option value="ex" ${att.surface==='ex' ?'selected':''}>Exterior</option>
            <option value="all"${att.surface==='all'?'selected':''}>All</option>
          </select>
        </div>
      </div>
      <div class="row g-2">
        <div class="col-4">
          <label class="form-label small text-secondary mb-1">Mount</label>
          <input type="number" class="form-control form-control-sm" value="${att.mount}" min="0" onchange="updateAtt(${att.id},'mount',+this.value)">
        </div>
        <div class="col-4">
          <label class="form-label small text-secondary mb-1">Axis 1</label>
          <input type="number" class="form-control form-control-sm" value="${att.axis[0]}" min="0" onchange="updateAttAxis(${att.id},0,+this.value)">
        </div>
        <div class="col-4">
          <label class="form-label small text-secondary mb-1">Axis 2</label>
          <input type="number" class="form-control form-control-sm" value="${att.axis[1]}" min="0" onchange="updateAttAxis(${att.id},1,+this.value)">
        </div>
      </div>
      ${att.mol_type==='custom'&&att.atoms.length>0?`<div class="mt-2 small text-secondary">${att.atoms.length} atoms defined</div>`:''}
    </div>
  `).join('');
}

window.updateAtt = function(id, key, val) {
  const att = S.attachments.find(a => a.id === id);
  if (!att) return;
  att[key] = val;
  renderAttachments();
};

window.updateAttAxis = function(id, idx, val) {
  const att = S.attachments.find(a => a.id === id);
  if (!att) return;
  att.axis[idx] = val;
};

// ── Summary ───────────────────────────────────────────────────────────────────

function buildSummary() {
  const shapeLabel = { cylinder:'Cylinder', slit:'Slit', sphere:'Sphere', cone:'Cone' }[S.shape];
  const structLabel = S.structure === 'alpha' ? 'α-Cristobalite' : 'β-Cristobalite';
  const diamStr = S.shape === 'cone'
    ? `${S.diameter} / ${S.diameter_2} nm`
    : `${S.diameter} nm`;

  const items = [
    { label: 'Structure',     value: structLabel },
    { label: 'Dimensions',    value: `${S.dims.join(' × ')} nm` },
    { label: 'Direction',     value: S.direction.toUpperCase() },
    { label: 'Shape',         value: shapeLabel },
    { label: 'Diameter',      value: diamStr },
    { label: 'Reservoir',     value: S.reservoir > 0 ? `${S.reservoir} nm` : 'None' },
    { label: 'Hydroxyl (in)', value: S.hydroIn > 0 ? `${S.hydroIn} μmol/m²` : 'Default' },
    { label: 'Hydroxyl (ex)', value: S.hydroEx > 0 ? `${S.hydroEx} μmol/m²` : 'Default' },
    { label: 'Attachments',   value: S.attachments.length === 0 ? 'None' : `${S.attachments.length} molecule type${S.attachments.length>1?'s':''}` },
  ];

  document.getElementById('summary-grid').innerHTML = items.map(it =>
    `<dl class="summary-item"><dt>${it.label}</dt><dd>${it.value}</dd></dl>`
  ).join('');

  document.getElementById('gen-idle').classList.remove('hidden');
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-results').classList.add('hidden');
  document.getElementById('gen-error').classList.add('hidden');
}

// ── Generate ──────────────────────────────────────────────────────────────────

window.startGenerate = function() {
  const diamVal = getShapeDiameter();

  const payload = {
    structure: S.structure,
    dims: S.dims,
    direction: S.direction,
    shape: S.shape,
    diameter: diamVal.d1,
    diameter_2: diamVal.d2,
    reservoir: S.reservoir,
    hydro_in: S.hydroIn,
    hydro_ex: S.hydroEx,
    attachments: S.attachments.map(a => ({
      mol_type: a.mol_type,
      length: a.length,
      pos_k: a.pos_k,
      atoms: a.atoms,
      mount: a.mount,
      axis: a.axis,
      amount: a.amount,
      inp: a.inp,
      surface: a.surface,
    })),
  };

  document.getElementById('gen-idle').classList.add('hidden');
  document.getElementById('gen-progress').classList.remove('hidden');
  setProgress(0, 'Queuing job…');

  fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  .then(r => r.json())
  .then(data => { S.jobId = data.job_id; pollJob(); })
  .catch(err => showGenError(err.message));
};

function getShapeDiameter() {
  const map = { cylinder: 'diam-cyl', slit: 'diam-slit', sphere: 'diam-sph' };
  if (S.shape === 'cone') {
    return {
      d1: parseFloat(document.getElementById('diam-cone1').value) || 2,
      d2: parseFloat(document.getElementById('diam-cone2').value) || 1,
    };
  }
  const v = parseFloat(document.getElementById(map[S.shape] || 'diam-cyl').value) || 2;
  return { d1: v, d2: 1 };
}

function pollJob() {
  fetch(`/api/jobs/${S.jobId}`)
    .then(r => r.json())
    .then(job => {
      const pct = job.progress || 0;
      const msgs = {
        queued:  'Queued…',
        running: pct < 25 ? 'Building crystal structure…'
                 : pct < 45 ? 'Adding pore shape…'
                 : pct < 65 ? 'Preparing surface…'
                 : pct < 82 ? 'Attaching molecules…'
                 : 'Finalizing…',
        done:  'Done!',
        error: 'Error',
      };
      setProgress(pct, msgs[job.status] || '');
      if (job.status === 'done')       showResults(job);
      else if (job.status === 'error') showGenError(job.error || 'Unknown error');
      else                             S.pollTimer = setTimeout(pollJob, 800);
    })
    .catch(() => { S.pollTimer = setTimeout(pollJob, 1500); });
}

function setProgress(pct, msg) {
  document.getElementById('progress-fill').style.width = `${pct}%`;
  document.getElementById('progress-pct').textContent = `${pct}%`;
  document.getElementById('progress-msg').textContent = msg;
  if (pct >= 100) document.getElementById('progress-fill').classList.remove('pulse');
}

function showResults(job) {
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-results').classList.remove('hidden');

  const rows = job.table || [];
  _saveTableRows(rows);
  if (rows.length > 0) {
    const cols  = Object.keys(rows[0]);                 // ["Property", "Interior", "Exterior"]
    const vCols = cols.slice(1);                        // value columns

    const isSection = r => vCols.every(c => (r[c] ?? '').toString().trim() === '');
    const isSub     = r => (r[cols[0]] ?? '').startsWith('    ');

    // Format a unit string embedded in parentheses at end of property name
    const fmtProp = raw => {
      const s = raw.trimStart();
      const m = s.match(/^(.*?)\s*(\([^)]+\))\s*$/);
      if (!m) return `<span>${s}</span>`;
      const unit = m[2]
        .replace('mumol', 'µmol')
        .replace('^3', '³')
        .replace('^2', '²');
      return `<span>${m[1]}</span><span class="prop-unit">${unit}</span>`;
    };

    const fmtVal = v => {
      const s = (v ?? '').toString().trim();
      if (!s || s === ' ') return `<span class="tbl-empty">—</span>`;
      return s;
    };

    const thead = `<tr>
      <th>Property</th>
      ${vCols.map(c => `<th>${c}</th>`).join('')}
    </tr>`;

    const tbody = rows.map(r => {
      if (isSection(r)) {
        return `<tr class="tbl-section"><td colspan="${cols.length}">${(r[cols[0]] ?? '').trim()}</td></tr>`;
      }
      const sub   = isSub(r);
      const cls   = sub ? ' class="tbl-sub"' : '';
      const cells = vCols.map(c => `<td>${fmtVal(r[c])}</td>`).join('');
      return `<tr${cls}><td>${fmtProp(r[cols[0]])}</td>${cells}</tr>`;
    }).join('');

    document.getElementById('results-table-wrap').innerHTML =
      `<table class="tbl-results"><thead>${thead}</thead><tbody>${tbody}</tbody></table>`;
  }
  document.getElementById('download-btn').href = `/api/download/${S.jobId}`;
  document.getElementById('download-excel-btn').href = `/api/download/${S.jobId}/excel`;
}

// ── Table export helpers ──────────────────────────────────────────────────────

let _tableRows = [];   // saved for export

function _saveTableRows(rows) { _tableRows = rows; }

function _triggerFileDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url  = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  URL.revokeObjectURL(url);
}

window.downloadTableCSV = function() {
  if (!_tableRows.length) return;
  const cols = Object.keys(_tableRows[0]);
  const esc  = v => `"${(v ?? '').toString().replace(/"/g, '""')}"`;
  const lines = [
    cols.map(esc).join(','),
    ..._tableRows.map(r => cols.map(c => esc(r[c] ?? '')).join(',')),
  ];
  _triggerFileDownload(lines.join('\r\n'), 'pore_properties.csv', 'text/csv');
};

window.downloadTableLatex = function() {
  if (!_tableRows.length) return;
  const cols  = Object.keys(_tableRows[0]);
  const vCols = cols.slice(1);
  const isSection = r => vCols.every(c => (r[c] ?? '').toString().trim() === '');

  const escTex = s => (s ?? '').toString()
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%$#_{}~^])/g, '\\$1')
    .replace('mumol', '\\textmu{}mol')
    .replace('^2',    '$^{2}$')
    .replace('^3',    '$^{3}$');

  const colSpec = `p{8cm}rr`;
  const header  = cols.map(c => `\\textbf{${escTex(c)}}`).join(' & ');

  const bodyLines = _tableRows.map(r => {
    if (isSection(r)) {
      return `\\midrule\n\\multicolumn{${cols.length}}{l}{\\textit{${escTex((r[cols[0]] ?? '').trim())}}} \\\\`;
    }
    const prop = escTex((r[cols[0]] ?? '').trim());
    const vals = vCols.map(c => {
      const v = (r[c] ?? '').toString().trim();
      return v && v !== ' ' ? escTex(v) : '---';
    });
    return `${prop} & ${vals.join(' & ')} \\\\`;
  });

  const tex = [
    '\\begin{longtable}{' + colSpec + '}',
    '\\toprule',
    header + ' \\\\',
    '\\midrule',
    '\\endfirsthead',
    '\\toprule',
    header + ' \\\\',
    '\\midrule',
    '\\endhead',
    '\\bottomrule',
    '\\endfoot',
    ...bodyLines,
    '\\bottomrule',
    '\\end{longtable}',
  ].join('\n');

  _triggerFileDownload(tex, 'pore_properties.tex', 'text/plain');
};

function showGenError(msg) {
  document.getElementById('gen-progress').classList.add('hidden');
  document.getElementById('gen-error').classList.remove('hidden');
  document.getElementById('gen-error').innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:middle;margin-right:6px"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
    ${msg}<br><br>
    <button class="btn btn-ghost btn-sm" onclick="document.getElementById('gen-idle').classList.remove('hidden');document.getElementById('gen-error').classList.add('hidden')">Try again</button>
  `;
}

// ── Molecule Editor ───────────────────────────────────────────────────────────

let editorAttId    = null;
let viewer3d       = null;
let pickMode       = null;   // 'mount' | 'axis0' | 'axis1' | null
let _currentAtoms  = [];     // last-rendered atom array (for arrow / GRO export)

const _debouncedPreview = debounce(_triggerPreview, 280);

// Live-update: atom table changes; auto-switch to custom if a preset was active
document.getElementById('atom-tbody').addEventListener('input', () => {
  const activeBtn = document.querySelector('.preset-btn.active');
  if (activeBtn && activeBtn.dataset.preset !== 'custom') {
    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
    document.querySelector('.preset-btn[data-preset="custom"]').classList.add('active');
    document.getElementById('preset-params').classList.add('hidden');
  }
  _debouncedPreview();
});

// Live-update: preset param changes
document.getElementById('pp-length').addEventListener('input', _debouncedPreview);
document.getElementById('pp-pos').addEventListener('input',    _debouncedPreview);

// Mount / axis changes → re-highlight + arrow + bracket
document.getElementById('ed-mount').addEventListener('input',  _onAxisInput);
document.getElementById('ed-axis0').addEventListener('input',  _onAxisInput);
document.getElementById('ed-axis1').addEventListener('input',  _onAxisInput);

function _onAxisInput() {
  updateAxisDisplay();
  if (viewer3d && _currentAtoms.length) {
    _applyStyles();
    _drawAxisArrow();
    viewer3d.render();
  }
}

function _triggerPreview() {
  const activeBtn = document.querySelector('.preset-btn.active');
  const preset    = activeBtn?.dataset.preset;
  if (preset && preset !== 'custom') {
    loadPresetAtoms(preset);
  } else {
    previewMolecule();
  }
}

function openEditor(att) {
  editorAttId = att.id;
  document.getElementById('editor-mol-label').textContent =
    `— Attachment #${att.id} (${att.mol_type})`;

  const atoms = att.atoms.length > 0 ? att.atoms : defaultAtoms(att.mol_type);
  setAtomTable(atoms);

  document.getElementById('ed-mount').value = att.mount;
  document.getElementById('ed-axis0').value = att.axis[0];
  document.getElementById('ed-axis1').value = att.axis[1];

  document.querySelectorAll('.preset-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.preset === att.mol_type);
  });
  syncPresetParamsUI(att.mol_type, att.length, att.pos_k);
  setPickMode(null);
  updateAxisDisplay();

  const card = document.getElementById('editor-card');
  card.classList.add('visible');
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  // Give the browser one frame to paint the card, then init viewer + preview
  setTimeout(() => {
    initViewerIfNeeded();
    if (viewer3d) viewer3d.resize();
    _triggerPreview();
  }, 60);
}

function defaultAtoms(mol_type) {
  if (mol_type === 'custom')
    return [{ type: 'Si', bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null }];
  return [];
}

window.closeEditor = function() {
  setPickMode(null);
  document.getElementById('editor-card').classList.remove('visible');
};

window.saveEditor = function() {
  const att = S.attachments.find(a => a.id === editorAttId);
  if (att) {
    const activeBtn = document.querySelector('.preset-btn.active');
    const preset    = activeBtn?.dataset.preset || att.mol_type;
    att.mol_type    = preset;
    if (['alkane','alcohol','ketone'].includes(preset)) {
      att.length = parseInt(document.getElementById('pp-length').value) || 4;
      if (preset === 'ketone') att.pos_k = parseInt(document.getElementById('pp-pos').value) || 2;
    }
    att.atoms  = preset === 'custom' ? readAtomTable() : [];
    att.mount  = parseInt(document.getElementById('ed-mount').value) || 0;
    att.axis   = [
      parseInt(document.getElementById('ed-axis0').value) || 0,
      parseInt(document.getElementById('ed-axis1').value) || 1,
    ];
  }
  closeEditor();
  renderAttachments();
};

// ── Preset buttons ────────────────────────────────────────────────────────────

document.querySelectorAll('.preset-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const preset = btn.dataset.preset;
    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    syncPresetParamsUI(preset, 4, 2);
    if (preset !== 'custom') {
      loadPresetAtoms(preset);
    }
  });
});

function syncPresetParamsUI(preset, length, pos_k) {
  const pp    = document.getElementById('preset-params');
  const ppLen = document.getElementById('pp-length-wrap');
  const ppPos = document.getElementById('pp-pos-wrap');
  if (['alkane','alcohol','ketone'].includes(preset)) {
    pp.classList.remove('hidden');
    ppLen.classList.remove('hidden');
    document.getElementById('pp-length').value = length || 4;
    ppPos.classList.toggle('hidden', preset !== 'ketone');
    if (preset === 'ketone') document.getElementById('pp-pos').value = pos_k || 2;
  } else {
    pp.classList.add('hidden');
  }
}

window.loadPresetAtoms = function(preset) {
  const activeBtn = document.querySelector('.preset-btn.active');
  const name   = preset || (activeBtn ? activeBtn.dataset.preset : 'tms');
  const length = parseInt(document.getElementById('pp-length').value) || 4;
  const pos    = parseInt(document.getElementById('pp-pos').value) || 2;

  if (name === 'custom') {
    setAtomTable([{ type: 'Si', bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null }]);
    return;
  }

  fetch(`/api/molecule/template?name=${name}&length=${length}&pos=${pos}`)
    .then(r => r.json())
    .then(data => {
      showCanvasStatus(`${name} · ${data.atoms.length} atoms`);

      // Populate atom table using internal coordinates returned by API
      const tableAtoms = data.atoms.map((a, i) => {
        const ic = data.internal?.[i];
        return {
          type:    a.type,
          bond_to: ic?.bond_to ?? null,
          pos:     ic?.bond_to == null ? [0, 0, 0] : null,
          r:       ic?.r    ?? null,
          theta:   ic?.theta ?? 0,
          phi:     ic?.phi   ?? 0,
        };
      });

      setAtomTable(tableAtoms);
      renderMolecule(data.atoms, data.bonds);
    })
    .catch(() => showCanvasStatus('Error loading preset'));
};

// ── GRO file upload ───────────────────────────────────────────────────────────

window.loadGroFile = function(input) {
  const file = input.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  fetch('/api/molecule/from-gro', { method: 'POST', body: fd })
    .then(r => r.json())
    .then(data => {
      setAtomTable(data.atoms);
      showCanvasStatus(`Loaded ${file.name} · ${data.atoms.length} atoms`);
      // Switch to custom preset
      document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
      document.querySelector('.preset-btn[data-preset="custom"]').classList.add('active');
      document.getElementById('preset-params').classList.add('hidden');
      previewMolecule();
    })
    .catch(err => showCanvasStatus(`Error: ${err.message}`));
  input.value = '';  // allow re-upload of same file
};

// ── GRO file download ─────────────────────────────────────────────────────────

window.downloadMoleculeGro = function() {
  const att = S.attachments.find(a => a.id === editorAttId);
  if (!att) return;

  const activeBtn = document.querySelector('.preset-btn.active');
  const preset    = activeBtn?.dataset.preset || att.mol_type;
  const payload   = {
    mol_type: preset,
    length:   parseInt(document.getElementById('pp-length').value) || 4,
    pos_k:    parseInt(document.getElementById('pp-pos').value) || 2,
    atoms:    preset === 'custom' ? readAtomTable() : [],
    mount: 0, axis: [0,1], amount: 100, inp: 'num', surface: 'in',
  };

  fetch('/api/molecule/gro', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  .then(async r => {
    const blob = await r.blob();
    const cd   = r.headers.get('content-disposition') || '';
    const name = (cd.match(/filename="([^"]+)"/) || [])[1] || 'molecule.gro';
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    URL.revokeObjectURL(url);
  })
  .catch(err => showCanvasStatus(`GRO error: ${err.message}`));
};

// ── Atom table ────────────────────────────────────────────────────────────────

window.addAtomRow = function() {
  const activeBtn = document.querySelector('.preset-btn.active');
  if (activeBtn && activeBtn.dataset.preset !== 'custom') {
    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
    document.querySelector('.preset-btn[data-preset="custom"]').classList.add('active');
    document.getElementById('preset-params').classList.add('hidden');
  }
  const tbody = document.getElementById('atom-tbody');
  const idx   = tbody.rows.length;
  appendAtomRow({ type: 'C', bond_to: Math.max(0, idx-1), pos: null, r: 0.1530, theta: 30.0, phi: 0.0 }, idx);
  _debouncedPreview();
};

window.deleteAtomRow = function(btn) {
  const activeBtn = document.querySelector('.preset-btn.active');
  if (activeBtn && activeBtn.dataset.preset !== 'custom') {
    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
    document.querySelector('.preset-btn[data-preset="custom"]').classList.add('active');
    document.getElementById('preset-params').classList.add('hidden');
  }
  btn.closest('tr').remove();
  renumberAtomTable();
  _debouncedPreview();
};

function appendAtomRow(atom, idx) {
  const tbody   = document.getElementById('atom-tbody');
  const isFirst = idx === 0;
  const tr      = document.createElement('tr');
  tr.innerHTML = `
    <td class="idx-cell">${idx}</td>
    <td><input type="text"   class="atom-type"   value="${atom.type || 'C'}" maxlength="3"></td>
    <td>${isFirst
      ? `<span style="font-size:11px;padding:0 4px;color:#637a96">—</span>`
      : `<input type="number" class="atom-bondto" value="${atom.bond_to ?? Math.max(0,idx-1)}" min="0" max="${idx-1}">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-r"     value="${(atom.r ?? 0.1530).toFixed(4)}" step="0.0001" min="0">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-angle" value="${(atom.theta ?? 0).toFixed(3)}" step="0.001">`}</td>
    <td>${isFirst ? '—' : `<input type="number" class="atom-angle" value="${(atom.phi ?? 0).toFixed(3)}" step="0.001">`}</td>
    <td><button class="del-atom-btn" onclick="deleteAtomRow(this)" title="Remove"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button></td>
  `;
  tbody.appendChild(tr);
}

function setAtomTable(atoms) {
  document.getElementById('atom-tbody').innerHTML = '';
  atoms.forEach((atom, i) => appendAtomRow(atom, i));
}

function renumberAtomTable() {
  document.querySelectorAll('#atom-tbody tr').forEach((tr, i) => {
    tr.querySelector('.idx-cell').textContent = i;
  });
}

function readAtomTable() {
  const atoms = [];
  document.querySelectorAll('#atom-tbody tr').forEach((tr, i) => {
    const type = tr.querySelector('.atom-type').value.trim() || 'C';
    if (i === 0) {
      atoms.push({ type, bond_to: null, pos: [0, 0, 0], r: null, theta: null, phi: null });
    } else {
      const bondTo = parseInt(tr.querySelector('.atom-bondto')?.value) ?? i - 1;
      const r      = parseFloat(tr.querySelectorAll('input[type=number]')[1]?.value) || 0.153;
      const angles = tr.querySelectorAll('.atom-angle');
      atoms.push({
        type, bond_to: bondTo, pos: null, r,
        theta: parseFloat(angles[0]?.value) || 0,
        phi:   parseFloat(angles[1]?.value) || 0,
      });
    }
  });
  return atoms;
}

// ── Molecule preview (manual trigger) ────────────────────────────────────────

window.previewMolecule = function() {
  const activeBtn = document.querySelector('.preset-btn.active');
  const preset    = activeBtn?.dataset.preset;
  if (preset && preset !== 'custom') { loadPresetAtoms(preset); return; }

  const atoms = readAtomTable();
  if (atoms.length === 0) return;

  fetch('/api/molecule/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(atoms),
  })
  .then(r => r.json())
  .then(data => {
    showCanvasStatus(`${data.atoms.length} atoms`);
    renderMolecule(data.atoms, data.bonds);
  })
  .catch(() => showCanvasStatus('Preview error'));
};

function showCanvasStatus(msg) {
  const el = document.getElementById('canvas-status');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2500);
}

// ── Axis display ──────────────────────────────────────────────────────────────

function updateAxisDisplay() {
  const a0 = parseInt(document.getElementById('ed-axis0').value) || 0;
  const a1 = parseInt(document.getElementById('ed-axis1').value) || 1;
  document.getElementById('axis-display').textContent = `[${a0}, ${a1}]`;
}

// ── 3Dmol viewer ──────────────────────────────────────────────────────────────

function initViewerIfNeeded() {
  if (viewer3d) return;
  if (typeof $3Dmol === 'undefined') { showCanvasStatus('3Dmol not loaded'); return; }
  const container = document.getElementById('mol-viewer');
  viewer3d = $3Dmol.createViewer(container, { backgroundColor: '#080d18' });
  new ResizeObserver(() => { if (viewer3d) viewer3d.resize(); }).observe(container);
}

function renderMolecule(atoms, bonds) {
  if (!viewer3d) return;
  _currentAtoms = atoms;
  viewer3d.clear();
  if (atoms.length === 0) { viewer3d.render(); return; }

  // Build XYZ string — backend already gives positions in Å (×10 from nm)
  const lines = [`${atoms.length}`, 'mol'];
  atoms.forEach(a => lines.push(`${a.type}  ${a.pos[0].toFixed(4)}  ${a.pos[1].toFixed(4)}  ${a.pos[2].toFixed(4)}`));
  viewer3d.addModel(lines.join('\n'), 'xyz');

  _applyStyles();
  _drawAxisArrow();

  viewer3d.setClickable({}, true, function(atom) {
    if (pickMode === null) return;
    const idx = atom.serial;
    if (pickMode === 'mount') document.getElementById('ed-mount').value = idx;
    if (pickMode === 'axis0') document.getElementById('ed-axis0').value = idx;
    if (pickMode === 'axis1') document.getElementById('ed-axis1').value = idx;
    setPickMode(null);
    updateAxisDisplay();
    _applyStyles();
    _drawAxisArrow();
    viewer3d.render();
  });

  viewer3d.zoomTo();
  viewer3d.render();
}

function _applyStyles() {
  if (!viewer3d) return;
  const mount = parseInt(document.getElementById('ed-mount').value) || 0;
  const axis0 = parseInt(document.getElementById('ed-axis0').value) || 0;
  const axis1 = parseInt(document.getElementById('ed-axis1').value) || 1;

  viewer3d.setStyle({}, {
    sphere: { colorscheme: 'Jmol', scale: 0.25 },
    stick:  { colorscheme: 'Jmol', radius: 0.08 },
  });
  viewer3d.setStyle({ serial: mount }, {
    sphere: { color: '#FFD600', scale: 0.35 },
    stick:  { colorscheme: 'Jmol', radius: 0.08 },
  });
  const seen = new Set([mount]);
  [axis0, axis1].forEach(idx => {
    if (seen.has(idx)) return;
    seen.add(idx);
    viewer3d.setStyle({ serial: idx }, {
      sphere: { color: '#00BCD4', scale: 0.30 },
      stick:  { colorscheme: 'Jmol', radius: 0.08 },
    });
  });
}

function _drawAxisArrow() {
  if (!viewer3d || _currentAtoms.length === 0) return;
  const axis0 = parseInt(document.getElementById('ed-axis0').value) || 0;
  const axis1 = parseInt(document.getElementById('ed-axis1').value) || 1;
  if (axis0 >= _currentAtoms.length || axis1 >= _currentAtoms.length || axis0 === axis1) return;

  viewer3d.removeAllShapes();
  const a0 = _currentAtoms[axis0];
  const a1 = _currentAtoms[axis1];

  // Unit vector along axis direction (positions are in Å)
  const dx = a1.pos[0] - a0.pos[0];
  const dy = a1.pos[1] - a0.pos[1];
  const dz = a1.pos[2] - a0.pos[2];
  const len = Math.sqrt(dx*dx + dy*dy + dz*dz) || 1;
  const nx = dx / len, ny = dy / len, nz = dz / len;

  // Extend 4 Å beyond a1 to show the attachment direction clearly
  const EXTEND = 4.0;
  viewer3d.addArrow({
    start:       { x: a0.pos[0], y: a0.pos[1], z: a0.pos[2] },
    end:         { x: a1.pos[0] + nx * EXTEND, y: a1.pos[1] + ny * EXTEND, z: a1.pos[2] + nz * EXTEND },
    radius:      0.07,
    radiusRatio: 2.0,
    mid:         0.88,
    color:       '#FF9800',
  });
}

// ── Pick mode ─────────────────────────────────────────────────────────────────

window.startPick = function(mode) {
  pickMode = mode;
  ['mount', 'axis0', 'axis1'].forEach(m => {
    document.getElementById(`pick-${m}`)?.classList.toggle('picking', m === mode);
  });
  const hint  = document.querySelector('.canvas-hint');
  const label = { mount: 'mount point', axis0: 'axis atom 1', axis1: 'axis atom 2' }[mode];
  if (hint) { hint.textContent = `Click an atom to set ${label}`; hint.classList.add('pick-active'); }
};

function setPickMode(mode) {
  pickMode = mode;
  ['mount', 'axis0', 'axis1'].forEach(m => {
    document.getElementById(`pick-${m}`)?.classList.remove('picking');
  });
  const hint = document.querySelector('.canvas-hint');
  if (hint) { hint.textContent = 'Scroll · Drag · Click atom to pick'; hint.classList.remove('pick-active'); }
}
