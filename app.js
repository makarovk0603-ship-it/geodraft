/* GeoDraft — интерфейс редактора: холст, команды, слои, файлы. */
(function () {
    'use strict';

    const D = window.GeoDraft;
    const $ = (id) => document.getElementById(id);

    const state = {
        doc: D.newDoc(),
        view: { ox: 0, oy: 0, scale: 1, cx: 0, cy: 0 },
        mouse: null,
        selected: new Set(),
        hoverPt: null,
        ortho: false,
        snap: true,
        running: false,
        undoStack: [],
        redoStack: [],
        clipboard: null,
        cmdHistory: [],
        historyIndex: -1,
        fileName: 'чертёж.geod'
    };

    const canvas = $('canvas');
    const ctx = canvas.getContext('2d');

    const ALIASES = {
        L: 'LINE', ЛИНИЯ: 'LINE', ОТРЕЗОК: 'LINE',
        PL: 'PLINE', ПЛИНИЯ: 'PLINE', ПОЛИЛИНИЯ: 'PLINE', PLINE: 'PLINE',
        REC: 'RECTANG', RECTANG: 'RECTANG', ПРЯМОУГОЛЬНИК: 'RECTANG',
        C: 'CIRCLE', КРУГ: 'CIRCLE', ОКРУЖНОСТЬ: 'CIRCLE',
        A: 'ARC', ДУГА: 'ARC',
        T: 'TEXT', ТЕКСТ: 'TEXT',
        DIM: 'DIMLINEAR', DIMLINEAR: 'DIMLINEAR', РАЗМЕР: 'DIMLINEAR',
        M: 'MOVE', ПЕРЕНЕСТИ: 'MOVE',
        CO: 'COPY', КОПИЯ: 'COPY', КОПИРОВАТЬ: 'COPY',
        RO: 'ROTATE', ПОВЕРНУТЬ: 'ROTATE', ПОВЕРНУТЬСЯ: 'ROTATE',
        SC: 'SCALE', МАСШТАБ: 'SCALE',
        MI: 'MIRROR', ЗЕРКАЛО: 'MIRROR', ОТРАЗИТЬ: 'MIRROR',
        OF: 'OFFSET', СМЕЩЕНИЕ: 'OFFSET',
        TR: 'TRIM', ОБРЕЗАТЬ: 'TRIM',
        EX: 'EXTEND', УДЛИНИТЬ: 'EXTEND',
        E: 'ERASE', УДАЛИТЬ: 'ERASE', DEL: 'ERASE',
        X: 'EXPLODE', РАЗБИТЬ: 'EXPLODE',
        J: 'JOIN', СОЕДИНИТЬ: 'JOIN',
        BR: 'BREAK', РАЗОРВАТЬ: 'BREAK',
        ME: 'MEASURE', ИЗМЕРИТЬ: 'MEASURE',
        Z: 'ZOOM', МАСШТАБ_ВИД: 'ZOOM', PAN: 'PAN',
        U: 'UNDO', ОТМЕНА: 'UNDO',
        REDO: 'REDO', ПОВТОР: 'REDO',
        HELP: 'HELP', ПОМОЩЬ: 'HELP'
    };

    /* ---------- Преобразование координат ---------- */

    function toScreen(x, y) {
        return [state.view.ox + (x - state.view.cx) * state.view.scale, state.view.oy - (y - state.view.cy) * state.view.scale];
    }

    function toWorld(sx, sy) {
        return { x: state.view.cx + (sx - state.view.ox) / state.view.scale, y: state.view.cy - (sy - state.view.oy) / state.view.scale };
    }

    function paperToWorld(p) {
        const b = state.view.box;
        return { x: b.x1 + (p.x - b.x1) * state.view.box.k, y: b.y1 + (p.y - b.y1) * state.view.box.k };
    }

    /* ---------- Слои ---------- */

    function layerOf(name) {
        return state.doc.layers.find(l => l.name === name) || state.doc.layers[0];
    }

    function colorOf(e) {
        return layerOf(e.layer).color;
    }

    function isVisible(e) {
        const l = layerOf(e.layer);
        return l.visible && (!l.locked || state.selected.has(e.id));
    }

    function isLockedLayer(name) {
        const l = layerOf(name);
        return !l.visible || l.locked;
    }

    /* ---------- Undo / Redo ---------- */

    function snapshot() {
        return JSON.stringify(state.doc);
    }

    function pushUndo() {
        pushUndoState(snapshot());
    }

    function pushUndoState(snap) {
        state.undoStack.push(snap);
        if (state.undoStack.length > 80) state.undoStack.shift();
        state.redoStack.length = 0;
    }

    function undo() {
        if (!state.undoStack.length) { status('Отменять нечего'); return; }
        state.redoStack.push(snapshot());
        state.doc = D.sanitizeDoc(JSON.parse(state.undoStack.pop()));
        state.selected.clear();
        syncUI();
        draw();
        status('Отменено');
    }

    function redo() {
        if (!state.redoStack.length) { status('Повторять нечего'); return; }
        state.undoStack.push(snapshot());
        state.doc = D.sanitizeDoc(JSON.parse(state.redoStack.pop()));
        state.selected.clear();
        syncUI();
        draw();
        status('Повторено');
    }

    /* ---------- Статус и подсказки ---------- */

    function status(msg, kind) {
        const el = $('status-msg');
        el.textContent = msg || '';
        el.style.color = kind === 'error' ? '#ff8a8a' : kind === 'ok' ? '#8ce0a1' : '';
        const sb = $('sb-info');
        if (sb) { sb.textContent = msg || 'Готово'; sb.style.color = kind === 'error' ? '#ff9c9c' : kind === 'ok' ? '#8ce0a1' : ''; }
    }

    function promptText(t) {
        $('cmd-prompt').textContent = t || 'Команда:';
        $('cmd-input').focus();
    }

    function setRunning(v) {
        state.running = v;
        document.querySelector('.toolbar') && document.querySelector('.toolbar').classList.toggle('busy', v);
    }

    /* ---------- Отрисовка ---------- */

    function resizeCanvas() {
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth, h = canvas.clientHeight;
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.max(1, Math.floor(h * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (state.view.cx === undefined) { state.view.cx = 0; state.view.cy = 0; }
        state.view.ox = w / 2;
        state.view.oy = h / 2;
        draw();
    }

    function gridStep() {
        const s = state.view.scale;
        const target = 24;
        const raw = target / s;
        const pow = Math.pow(10, Math.floor(Math.log10(raw)));
        const f = raw / pow;
        const step = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
        return step * pow;
    }

    function drawGrid() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        const s = state.view.scale;
        const step = gridStep();
        const tl = toWorld(0, 0), br = toWorld(w, h);
        const x0 = Math.floor(tl.x / step) * step, x1 = Math.ceil(br.x / step) * step;
        const y0 = Math.floor(br.y / step) * step, y1 = Math.ceil(tl.y / step) * step;
        const lines = Math.min(4000, Math.floor((x1 - x0) / step) + 1);
        ctx.lineWidth = 1;
        const minorColor = 'rgba(168,180,196,0.055)';
        const majorColor = 'rgba(168,180,196,0.13)';
        for (let i = 0; i < lines; i++) {
            const x = x0 + i * step;
            const sx = toScreen(x, 0)[0];
            ctx.strokeStyle = i % 5 === 0 ? majorColor : minorColor;
            ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke();
        }
        const ylines = Math.min(4000, Math.floor((y1 - y0) / step) + 1);
        for (let i = 0; i < ylines; i++) {
            const y = y0 + i * step;
            const sy = toScreen(0, y)[1];
            ctx.strokeStyle = i % 5 === 0 ? majorColor : minorColor;
            ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke();
        }
        const o = toScreen(0, 0);
        ctx.strokeStyle = 'rgba(232,92,92,0.5)';
        ctx.beginPath(); ctx.moveTo(0, o[1]); ctx.lineTo(w, o[1]); ctx.stroke();
        ctx.strokeStyle = 'rgba(86,205,124,0.5)';
        ctx.beginPath(); ctx.moveTo(o[0], 0); ctx.lineTo(o[0], h); ctx.stroke();
    }

    function strokePoly(pts, color, lw, dash) {
        if (pts.length < 2) return;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.setLineDash(dash || []);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    function arrowHead(p, dir, color, size) {
        const a = Math.atan2(dir[1], dir[0]);
        const s = size || 10;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(p[0] - s * Math.cos(a - 0.32), p[1] - s * Math.sin(a - 0.32));
        ctx.lineTo(p[0] - s * Math.cos(a + 0.32), p[1] - s * Math.sin(a + 0.32));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
    }

    function drawDim(e, color) {
        const g = D.dimGeometry(e);
        const lw = 1;
        strokePoly([toScreen(g.dim[0][0], g.dim[0][1]), toScreen(g.dim[1][0], g.dim[1][1])], color, lw);
        strokePoly([toScreen(g.witnessA[0][0], g.witnessA[0][1]), toScreen(g.witnessA[1][0], g.witnessA[1][1])], color, lw);
        strokePoly([toScreen(g.witnessB[0][0], g.witnessB[0][1]), toScreen(g.witnessB[1][0], g.witnessB[1][1])], color, lw);
        const p1 = toScreen(g.dim[0][0], g.dim[0][1]);
        const p2 = toScreen(g.dim[1][0], g.dim[1][1]);
        const d = [p2[0] - p1[0], p2[1] - p1[1]];
        const len = Math.hypot(d[0], d[1]) || 1;
        d[0] /= len; d[1] /= len;
        arrowHead(p1, [-d[0], -d[1]], color, 9);
        arrowHead(p2, d, color, 9);
        const mid = toScreen(g.mid[0], g.mid[1]);
        let ang = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
        if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
        const fs = Math.max(10, Math.min(26, e.height * state.view.scale * 0.85));
        ctx.save();
        ctx.translate(mid[0], mid[1] - fs * 0.55);
        ctx.rotate(ang);
        ctx.font = fs + 'px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = color;
        ctx.fillText(g.label, 0, 0);
        ctx.restore();
    }

    function drawText(e, color) {
        const p = toScreen(e.x, e.y);
        const fs = Math.max(8, e.height * state.view.scale);
        ctx.save();
        ctx.translate(p[0], p[1]);
        ctx.rotate(-(e.rotation || 0) * Math.PI / 180);
        ctx.font = fs + 'px "Segoe UI", Arial, sans-serif';
        ctx.fillStyle = color;
        ctx.textAlign = e.align === 'center' ? 'center' : e.align === 'right' ? 'right' : 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(e.text, 0, 0);
        ctx.restore();
    }

    function drawEntity(e) {
        if (!isVisible(e)) return;
        const sel = state.selected.has(e.id);
        const color = sel ? '#8fd0ff' : colorOf(e);
        const lw = layerOf(e.layer).lineWeight || 1;
        if (e.type === 'text') { drawText(e, color); return; }
        if (e.type === 'dim') { drawDim(e, color); return; }
        let pls;
        try {
            pls = D.entityPolylines(e, 0.35) || [];
        } catch (err) {
            return;
        }
        for (const pl of pls) {
            const sp = pl.map(p => toScreen(p[0], p[1]));
            strokePoly(sp, color, sel ? lw + 1.2 : lw, sel ? [6, 4] : []);
        }
    }

    function draw() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#1f2329';
        ctx.fillRect(0, 0, w, h);
        drawGrid();
        const list = state.doc.entities.slice();
        list.sort((a, b) => (state.selected.has(b.id) ? 1 : 0) - (state.selected.has(a.id) ? 1 : 0));
        for (const e of list) drawEntity(e);
        drawPreview();
        drawCrosshair();
        updateZoomLabel();
    }

    function drawCrosshair() {
        const m = state.mouse;
        if (!m) return;
        const w = canvas.clientWidth, h = canvas.clientHeight;
        ctx.save();
        ctx.strokeStyle = 'rgba(236,240,245,0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(m.sx, 0); ctx.lineTo(m.sx, h);
        ctx.moveTo(0, m.sy); ctx.lineTo(w, m.sy);
        ctx.stroke();
        ctx.strokeStyle = '#4aa3ff';
        ctx.beginPath();
        ctx.rect(m.sx - 5, m.sy - 5, 10, 10);
        ctx.stroke();
        if (state.snap && m.snap) {
            const p = toScreen(m.snap.x, m.snap.y);
            ctx.strokeStyle = '#ffb648';
            ctx.beginPath();
            ctx.arc(p[0], p[1], 9, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(p[0] - 13, p[1]); ctx.lineTo(p[0] + 13, p[1]);
            ctx.moveTo(p[0], p[1] - 13); ctx.lineTo(p[0], p[1] + 13);
            ctx.stroke();
        }
        ctx.restore();
    }

    /* ---------- Предпросмотр команд ---------- */

    function isPointArray(v) {
        return Array.isArray(v) && v.every(q => Array.isArray(q) && typeof q[0] === 'number' && typeof q[1] === 'number');
    }

    function previewPoints(obj) {
        if (!obj) return [];
        if (Array.isArray(obj)) {
            if (Array.isArray(obj[0]) && typeof obj[0][0] === 'number') return obj;
            const out = [];
            for (const v of obj) out.push(...previewPoints(v));
            return out;
        }
        if (typeof obj === 'object') {
            if (typeof obj.x === 'number' && typeof obj.y === 'number') return [[obj.x, obj.y]];
            if (Array.isArray(obj.points)) return obj.points.filter(p => Array.isArray(p));
            const out = [];
            for (const k of Object.keys(obj)) out.push(...previewPoints(obj[k]));
            return out;
        }
        return [];
    }

    function previewPolylines(obj) {
        if (!obj) return [];
        if (Array.isArray(obj)) {
            if (isPointArray(obj)) return [obj];
            const out = [];
            for (const v of obj) out.push(...previewPolylines(v));
            return out;
        }
        if (typeof obj === 'object') {
            if (Array.isArray(obj.points) && isPointArray(obj.points)) return [obj.points];
            const out = [];
            for (const k of Object.keys(obj)) out.push(...previewPolylines(obj[k]));
            return out;
        }
        if (typeof obj === 'string' && obj.trim()) {
            const s = D.parseUserPoint(obj);
            if (s) return [[[s.x, s.y]]];
        }
        return [];
    }

    window.__gd = { state: state, drawPreview: drawPreview, previewPolylines: previewPolylines, previewPoints: previewPoints };

    function drawPreview() {
        try { drawPreviewInner(); } catch (err) { var dbg = document.getElementById('status-msg'); if (dbg) dbg.textContent = 'Preview: ' + err.message + ' @ ' + (err.stack || '').split('\n')[1]; }
    }

    function drawPreviewOld() {
        return drawPreviewInner();
    }

    function drawPreviewInner() {
        if (!state.preview || !state.mouse || !state.mouse.w) return;
        let obj;
        try {
            obj = typeof state.preview === 'function' ? state.preview(state.mouse.w) : state.preview;
        } catch (err) {
            return;
        }
        if (!obj) return;
        ctx.save();
        ctx.strokeStyle = '#4aa3ff';
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 5]);
        const polylines = previewPolylines(obj);
        for (const pl of polylines) {
            if (pl.length < 2) continue;
            const sp = pl.map(p => toScreen(p[0], p[1]));
            strokePoly(sp, '#4aa3ff', 1, [6, 5]);
        }
        const pts = polylines.length ? [] : previewPoints(obj);
        const seen = new Set();
        for (const p of pts) {
            const key = p[0].toFixed(4) + ',' + p[1].toFixed(4);
            if (seen.has(key)) continue;
            seen.add(key);
            const sp = toScreen(p[0], p[1]);
            ctx.beginPath();
            ctx.arc(sp[0], sp[1], 4, 0, Math.PI * 2);
            ctx.fillStyle = '#4aa3ff';
            ctx.fill();
        }
        ctx.restore();
    }

    /* ---------- Привязки ---------- */

    function computeSnap(world, prefer) {
        if (!state.snap) return null;
        const tol = 12 / state.view.scale;
        let best = null, bd = tol;
        for (const e of state.doc.entities) {
            if (!isVisible(e)) continue;
            const pts = [];
            if (e.type === 'line') { pts.push(e.a, e.b, [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]); }
            else if (e.type === 'polyline') {
                for (let i = 0; i < e.points.length; i++) {
                    pts.push(e.points[i]);
                    if (i < e.points.length - 1) pts.push([(e.points[i][0] + e.points[i + 1][0]) / 2, (e.points[i][1] + e.points[i + 1][1]) / 2]);
                }
                if (e.closed && e.points.length > 1) {
                    pts.push(e.points[0]);
                    pts.push([(e.points[0][0] + e.points[e.points.length - 1][0]) / 2, (e.points[0][1] + e.points[e.points.length - 1][1]) / 2]);
                }
            }
            else if (e.type === 'rect') {
                const a = e.a, b = e.b;
                pts.push(a, b, [a[0], b[1]], [b[0], a[1]], [(a[0] + b[0]) / 2, a[1]], [(a[0] + b[0]) / 2, b[1]], [a[0], (a[1] + b[1]) / 2], [b[0], (a[1] + b[1]) / 2], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
            }
            else if (e.type === 'circle' || e.type === 'arc') {
                pts.push(e.c);
                if (e.type === 'circle') {
                    pts.push([e.c[0] + e.r, e.c[1]], [e.c[0] - e.r, e.c[1]], [e.c[0], e.c[1] + e.r], [e.c[0], e.c[1] - e.r]);
                } else {
                    const span = e.span === undefined ? D.arcSpan(e.a1, e.a2, e.cw) : e.span;
                    pts.push([e.c[0] + e.r * Math.cos(e.a1), e.c[1] + e.r * Math.sin(e.a1)]);
                    pts.push([e.c[0] + e.r * Math.cos(e.a2), e.c[1] + e.r * Math.sin(e.a2)]);
                    const mid = e.a1 + (e.cw ? -1 : 1) * span / 2;
                    pts.push([e.c[0] + e.r * Math.cos(mid), e.c[1] + e.r * Math.sin(mid)]);
                }
            } else if (e.type === 'text') { pts.push([e.x, e.y]); }
            else if (e.type === 'dim') {
                const g = D.dimGeometry(e);
                pts.push(g.dim[0], g.dim[1], e.p1, e.p2, g.mid);
            }
            for (const p of pts) {
                const d = Math.hypot(p[0] - world.x, p[1] - world.y);
                if (d < bd) { bd = d; best = { x: p[0], y: p[1] }; }
            }
        }
        return best;
    }

    function applyOrtho(p) {
        const lp = state.lastPoint;
        if (!lp) return p;
        const dx = p.x - lp.x, dy = p.y - lp.y;
        if (Math.abs(dx) >= Math.abs(dy)) return { x: p.x, y: lp.y };
        return { x: lp.x, y: p.y };
    }

    function effectivePoint(rawWorld) {
        const snap = computeSnap(rawWorld, null);
        let p = snap || rawWorld;
        if (state.ortho && state.lastPoint) p = applyOrtho(p);
        return { p: p, snap: snap };
    }

    /* ---------- Выбор мышью ---------- */

    function pickAt(world, tolWorld) {
        let best = null, bd = tolWorld;
        for (const e of state.doc.entities) {
            if (!isVisible(e)) continue;
            const d = D.distPointEntity({ x: world.x, y: world.y }, e);
            if (d < bd) { bd = d; best = e; }
        }
        return best;
    }

    function hitTest(sx, sy) {
        const world = toWorld(sx, sy);
        const tol = 10 / state.view.scale;
        return pickAt(world, tol);
    }

    function selectByMarquee(a, b) {
        const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
        const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
        const picked = [];
        for (const e of state.doc.entities) {
            if (!isVisible(e)) continue;
            const bb = D.entityBBox(e);
            if (!bb) continue;
            const inside = bb.x1 >= x1 && bb.x2 <= x2 && bb.y1 >= y1 && bb.y2 <= y2;
            const cross = !(bb.x2 < x1 || bb.x1 > x2 || bb.y2 < y1 || bb.y1 > y2);
            const rightToLeft = b.x < a.x;
            if (rightToLeft ? cross : inside) picked.push(e);
        }
        return picked;
    }

    /* ---------- Работа с файлами ---------- */

    function download(name, text, mime) {
        const blob = new Blob([text], { type: mime || 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    function loadTextAsDoc(text, name) {
        try {
            const data = JSON.parse(text);
            state.doc = D.sanitizeDoc(data);
            state.selected.clear();
            state.undoStack.length = 0;
            state.redoStack.length = 0;
            if (name) state.fileName = name;
            syncUI();
            zoomExtents();
            status('Открыт файл: ' + state.fileName, 'ok');
            return true;
        } catch (err) {
            status('Не удалось прочитать файл: ' + err.message, 'error');
            return false;
        }
    }

    function openFileDialog() {
        const inp = $('file-doc');
        inp.value = '';
        inp.click();
    }

    function saveGeoDraft() {
        const name = state.fileName || 'чертёж.geod';
        download(name, D.saveDoc(state.doc), 'application/json');
        status('Сохранено: ' + name, 'ok');
    }

    function exportDXF() {
        const base = (state.fileName || 'чертёж.geod').replace(/\.[^.]+$/, '');
        download(base + '.dxf', D.exportDXF(state.doc), 'application/dxf');
        status('DXF сохранён', 'ok');
    }

    function exportPNG() {
        const a = document.createElement('a');
        a.href = canvas.toDataURL('image/png');
        a.download = (state.fileName || 'чертёж').replace(/\.[^.]+$/, '') + '.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        status('PNG сохранён', 'ok');
    }

    /* ---------- Масштаб ---------- */

    function zoomExtents() {
        const b = D.docBBox(state.doc);
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!b) { state.view.scale = 1; state.view.cx = 0; state.view.cy = 0; state.view.ox = w / 2; state.view.oy = h / 2; draw(); return; }
        const bw = Math.max(b.x2 - b.x1, 1e-6), bh = Math.max(b.y2 - b.y1, 1e-6);
        const tx = (w - 80) / bw, ty = (h - 80) / bh;
        state.view.scale = Math.max(1e-5, Math.min(tx, ty));
        state.view.cx = (b.x1 + b.x2) / 2;
        state.view.cy = (b.y1 + b.y2) / 2;
        state.view.ox = w / 2;
        state.view.oy = h / 2;
        draw();
    }

    function resetZoom() {
        state.view.scale = 1;
        state.view.ox = canvas.clientWidth / 2;
        state.view.oy = canvas.clientHeight / 2;
        draw();
    }

    function zoomCenter(factor, sx, sy) {
        sx = sx === undefined ? canvas.clientWidth / 2 : sx;
        sy = sy === undefined ? canvas.clientHeight / 2 : sy;
        const before = toWorld(sx, sy);
        state.view.scale = Math.max(1e-6, Math.min(1e6, state.view.scale * factor));
        const after = toWorld(sx, sy);
        state.view.cx += before.x - after.x;
        state.view.cy += before.y - after.y;
        draw();
    }

    function zoomBy(factor) {
        zoomCenter(factor);
        updateCoords();
    }

    function updateZoomLabel() {
        const el = $('zoom-level');
        if (el) {
            const pct = state.view.scale * 100;
            el.textContent = (pct >= 1000 ? Math.round(pct) : Math.round(pct * 10) / 10) + '%';
        }
    }

    /* ---------- Запуск команд ---------- */

    function parseCoordinate(text) {
        const t = String(text).trim();
        if (!t) return null;
        const m = t.match(/^[@]?\s*([-+]?\d+(?:[.,]\d+)?)\s*[,;\s]\s*([-+]?\d+(?:[.,]\d+)?)$/);
        if (!m) return null;
        const x = parseFloat(m[1].replace(',', '.'));
        const y = parseFloat(m[2].replace(',', '.'));
        const rel = t.indexOf('@') === 0 && state.lastPoint;
        return rel ? { x: state.lastPoint.x + x, y: state.lastPoint.y + y } : { x: x, y: y };
    }

    function startCommand(name) {
        const upper = String(name || '').trim().toUpperCase();
        if (!upper) return;
        if (upper === 'DEL') { runCommand('ERASE'); return; }
        if (upper === 'U') { undo(); return; }
        if (upper === 'REDO') { redo(); return; }
        if (upper === 'Z' || upper === 'ZOOM') { zoomExtents(); status('Показан весь чертёж', 'ok'); return; }
        if (upper === 'CMD') { runCommand('HELP'); return; }
        let cmdName = upper;
        if (!D.CadCommands.prototype[upper]) {
            const alias = ALIASES[upper];
            if (alias && D.CadCommands.prototype[alias]) cmdName = alias;
            else if (D.CadCommands.prototype[upper]) cmdName = upper;
            else {
                status('Неизвестная команда: ' + name, 'error');
                promptText('Команда:');
                return;
            }
        }
        runCommand(cmdName);
    }

    function runCommand(name) {
        if (state.ctl) { state.ctl.stop(); state.ctl = null; }
        setRunning(true);
        state.cmdName = name;
        state.lastPoint = null;
        const beforeState = snapshot();
        const cmd = state.commands[name](state.doc, {
            objects: currentSelectionObjects(),
            doc: state.doc,
            emit: function (ev, payload) {
                if (ev === 'select' && Array.isArray(payload)) {
                    state.selected = new Set(payload.map(e => e.id));
                    syncSelectionUI();
                    draw();
                }
            }
        });
        if (!cmd) { setRunning(false); return; }
        refreshControls();
        const st = { step: 0 };
        let currentPrompt = null;
        let promptIndex = 0;
        const self = state;

        function currentPromptSpec() {
            let text = '';
            if (cmd.prompts && cmd.prompts.length) {
                const fn = cmd.prompts[Math.min(promptIndex, cmd.prompts.length - 1)];
                const v = typeof fn === 'function' ? fn(promptIndex, ctl) : fn;
                if (typeof v === 'string') text = v;
                else if (v && typeof v === 'object') return Object.assign({ kind: 'string' }, v, { text: v.text || '' });
            }
            let spec = null;
            if (typeof cmd.next === 'function') {
                try { spec = cmd.next(st); } catch (err) { spec = null; }
            }
            if (!spec || typeof spec !== 'object') spec = { kind: 'string' };
            if (!spec.kind) spec.kind = 'string';
            if (!spec.text) spec.text = text;
            return spec;
        }

        const ctl = {
            stop: function () { ctl._active = false; },
            zoomExtents: zoomExtents,
            resetZoom: resetZoom,
            undo: undo,
            redo: redo,
            _step: async function (input) {
                const pr = currentPromptSpec();
                let res;
                try {
                    res = await cmd.run(st, input, pr, ctl);
                } catch (err) {
                    status('Ошибка команды: ' + err.message, 'error');
                    var dbg = document.getElementById('status-msg');
                    if (dbg) dbg.title = String(err.stack || '');
                    if (window.console && console.error) console.error('CAD cmd error', err);
                    return false;
                }
                if (res && res.error) { status(res.error, 'error'); return false; }
                if (res && res.message) status(res.message, 'ok');
                if (st.done) { finish(); return true; }
                promptIndex = promptIndex + 1;
                updatePrompt();
                refreshControls();
                state.preview = null;
                draw();
                return true;
            }
        };

        function updatePrompt() {
            const pr = currentPromptSpec();
            if (pr && pr.text) promptText(pr.text);
            else if (pr && pr.kind === 'point') {
                const texts = { a: 'Точка', b: 'Точка', c: 'Центр', r: 'Точка или радиус', o: 'Отступ', p: 'Точка', v: 'Значение', h: 'Высота', t: 'Текст' };
                promptText(texts[pr.key] || 'Точка');
            } else if (pr && pr.kind === 'number') promptText('Число');
            else if (pr && pr.kind === 'string') promptText('Текст');
            else promptText('Команда:');
        }

        function makePreview(pr) {
            if (!pr || pr.kind !== 'point') return null;
            if (name === 'LINE') {
                const lp = st.last || st.a;
                if (!lp) return null;
                return function (w) { return [[lp.x, lp.y], [w.x, w.y]]; };
            }
            if (name === 'PLINE') {
                if (!st.pts || !st.pts.length) return null;
                return function (w) {
                    const out = st.pts.map(p => [p.x, p.y]);
                    out.push([w.x, w.y]);
                    return out;
                };
            }
            if (name === 'ROTATE' && st.a) {
                return function (w) {
                    const ang = Math.atan2(w.y - st.a.y, w.x - st.a.x);
                    const out = [];
                    for (const o of currentSelectionObjects()) {
                        const e = D.rotateEntity(o.enti, st.a, ang);
                        for (const pl of D.entityPolylines(e, 0.5)) out.push(pl);
                    }
                    return out;
                };
            }
            if (name === 'SCALE' && st.a) {
                return function (w) {
                    const k = Math.max(0.0001, D.dist(st.a, [w.x, w.y]));
                    const out = [];
                    for (const o of currentSelectionObjects()) {
                        const e = D.scaleEntity(o.enti, st.a, k);
                        for (const pl of D.entityPolylines(e, 0.5)) out.push(pl);
                    }
                    return out;
                };
            }
            if (name === 'MIRROR' && st.a) {
                return function (w) {
                    if (D.dist(st.a, [w.x, w.y]) < 1e-9) return null;
                    const out = [];
                    for (const o of currentSelectionObjects()) {
                        const e = D.mirrorEntity(o.enti, [st.a.x, st.a.y], [w.x, w.y]);
                        for (const pl of D.entityPolylines(e, 0.5)) out.push(pl);
                    }
                    return out;
                };
            }
            if (name === 'RECTANG' && st.a) {
                return function (w) { return [[st.a.x, st.a.y], [w.x, st.a.y], [w.x, w.y], [st.a.x, w.y], [st.a.x, st.a.y]]; };
            }
            if (name === 'CIRCLE' && st.c) {
                const parsed = parseFloat(String(st.pendingValue));
                return function (w) {
                    const r = Number.isFinite(parsed) ? parsed : D.dist(st.c, [w.x, w.y]);
                    const pts = [];
                    for (let i = 0; i <= 48; i++) {
                        const a = Math.PI * 2 * i / 48;
                        pts.push([st.c.x + r * Math.cos(a), st.c.y + r * Math.sin(a)]);
                    }
                    return pts;
                };
            }
            if (name === 'ARC' && st.a && st.b) {
                return function (w) {
                    const c = D.circumcenter({ x: st.a.x, y: st.a.y }, { x: st.b.x, y: st.b.y }, { x: w.x, y: w.y });
                    if (!c) return null;
                    const r = D.dist(c, st.a);
                    const a1 = Math.atan2(st.a.y - c.y, st.a.x - c.x);
                    const a2 = Math.atan2(w.y - c.y, w.x - c.x);
                    const pts = [];
                    for (let i = 0; i <= 32; i++) {
                        const a = a1 + (a2 - a1) * i / 32;
                        pts.push([c.x + r * Math.cos(a), c.y + r * Math.sin(a)]);
                    }
                    return pts;
                };
            }
            if (name === 'DIMLINEAR' && st.p1 && st.p2) {
                return function (w) {
                    const mode = st.mode || 'aligned';
                    const base = mode === 'aligned'
                        ? (function () { const dx = st.p2.x - st.p1.x, dy = st.p2.y - st.p1.y, l = Math.hypot(dx, dy) || 1; return { n: [-dy / l, dx / l] }; })()
                        : { n: (w.x - st.p1.x) >= 0 ? [1, 0] : [-1, 0] };
                    const off = (w.x - st.p1.x) * base.n[0] + (w.y - st.p1.y) * base.n[1];
                    const g = D.dimGeometry({ p1: [st.p1.x, st.p1.y], p2: [st.p2.x, st.p2.y], offset: off, mode: mode, height: 2.5 });
                    return [g.dim, g.witnessA, g.witnessB];
                };
            }
            if ((name === 'MOVE' || name === 'COPY') && st.a) {
                return function (w) {
                    const dx = w.x - st.a.x, dy = w.y - st.a.y;
                    const out = [];
                    for (const o of currentSelectionObjects()) {
                        const e = o.enti;
                        const pts = D.entityPolylines(e, 0.5).map(pl => pl.map(p => [p[0] + dx, p[1] + dy]));
                        for (const pl of pts) out.push(pl);
                    }
                    return out;
                };
            }
            return null;
        }

        let finished = false;
        function finish() {
            if (finished) return;
            finished = true;
            if (snapshot() !== beforeState) pushUndoState(beforeState);
            setRunning(false);
            state.ctl = null;
            state.preview = null;
            state.lastPoint = null;
            promptText('Команда:');
            syncUI();
            refreshControls();
            draw();
        }

        ctl.submit = async function (input) {
            const pr = currentPromptSpec();
            if (!pr) { finish(); return true; }
            let value = input;
            if (pr.kind === 'point' && typeof input === 'string') {
                const coord = parseCoordinate(input);
                if (coord) value = coord;
                else if (input === '' || input === undefined) { finish(); return true; }
            }
            if (pr.kind === 'point' && (value === '' || value === null)) { finish(); return true; }
            st.pendingValue = value;
            const ok = await ctl._step(value);
            if (ok && !st.done && pr.kind === 'point') {
                if (value && typeof value.x === 'number') state.lastPoint = { x: value.x, y: value.y };
                state.preview = makePreview(currentPromptSpec());
            }
            return ok;
        };

        function processInput(input) {
            const trimmed = String(input === undefined || input === null ? '' : input).trim();
            const pr = currentPromptSpec();
            if (pr && pr.kind === 'point' && trimmed) {
                const coord = parseCoordinate(trimmed);
                if (coord) ctl.submit(coord);
                else ctl.submit(trimmed);
            } else {
                ctl.submit(trimmed);
            }
        }

        state.ctl = {
            stop: function () { ctl._active = false; },
            submit: ctl.submit,
            processInput: processInput,
            currentPrompt: currentPromptSpec,
            isActive: () => !st.done,
            finish: finish
        };
        ctl._active = true;
        updatePrompt();
        state.preview = null;
        status('Команда ' + name);
        draw();
        if (name === 'HELP') {
            status('LINE L · PLINE PL · RECTANG REC · CIRCLE C · ARC A · TEXT T · DIM · MOVE M · COPY CO · ROTATE RO · SCALE SC · MIRROR MI · OFFSET OF · TRIM TR · EXTEND EX · ERASE E · EXPLODE X · JOIN J · BREAK BR · MEASURE ME · Z · U', 'ok');
        }
    }

    function currentSelectionObjects() {
        return state.doc.entities.filter(e => state.selected.has(e.id)).map(e => ({
            id: e.id,
            enti: e,
            setEntity: function (newE) {
                const i = state.doc.entities.findIndex(x => x.id === newE.id);
                if (i >= 0) state.doc.entities[i] = newE;
                const selIndex = Array.from(state.selected).indexOf(newE.id);
                state.selected.delete(newE.id);
                state.selected.add(newE.id);
                syncSelectionUI();
            }
        }));
    }

    function submitCommandLine() {
        const inp = $('cmd-input');
        const val = inp.value;
        inp.value = '';
        if (state.ctl && state.ctl.isActive && state.running) {
            state.ctl.processInput(val);
            return;
        }
        const trimmed = val.trim();
        if (!trimmed) return;
        // Масштаб из командной строки: «+», «++», «-», «--»
        if (/^\++$/.test(trimmed)) { for (let i = 0; i < trimmed.length; i++) zoomBy(1.25); return; }
        if (/^-+$/.test(trimmed)) { for (let i = 0; i < trimmed.length; i++) zoomBy(0.8); return; }
        if (trimmed !== state.cmdHistory[state.cmdHistory.length - 1]) state.cmdHistory.push(trimmed);
        if (state.cmdHistory.length > 60) state.cmdHistory.shift();
        state.historyIndex = state.cmdHistory.length;
        startCommand(trimmed);
    }

    /* ---------- События мыши ---------- */

    let drag = null;

    canvas.addEventListener('mousemove', function (ev) {
        const r = canvas.getBoundingClientRect();
        const sx = ev.clientX - r.left, sy = ev.clientY - r.top;
        const w = toWorld(sx, sy);
        const eff = effectivePoint(w);
        state.mouse = { sx: sx, sy: sy, w: eff.p, snap: eff.snap };
        if (drag) {
            if (drag.mode === 'pan') {
                state.view.ox += ev.clientX - drag.lastX;
                state.view.oy += ev.clientY - drag.lastY;
                drag.lastX = ev.clientX; drag.lastY = ev.clientY;
            } else if (drag.mode === 'marquee') {
                drag.end = w;
            }
        }
        updateCoords();
        draw();
    });

    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    canvas.addEventListener('mouseleave', function () {
        state.mouse = null;
        draw();
    });

    canvas.addEventListener('mousedown', function (ev) {
        if (ev.button === 1) {
            // панорамирование средней кнопкой всегда доступно
            drag = { mode: 'pan', lastX: ev.clientX, lastY: ev.clientY };
            ev.preventDefault();
            return;
        }
        const r = canvas.getBoundingClientRect();
        const sx = ev.clientX - r.left, sy = ev.clientY - r.top;
        const w = toWorld(sx, sy);
        const snap = computeSnap(w, null);
        const eff = effectivePoint(w);
        const p = eff.p;

        if (ev.button === 2) {
            if (state.ctl && state.ctl.isActive && state.running) {
                finishCommand();
            } else if (state.selected.size) {
                state.selected.clear();
                syncSelectionUI();
                draw();
            }
            return;
        }

        if (state.ctl && state.ctl.isActive && state.running) {
            if (state.mouse) { state.mouse.w = p; state.mouse.snap = snap; }
            state.lastPointClick = p;
            const pr = state.ctl.currentPrompt();
            if (!pr) { finishCommand(); return; }
            state.ctl.submit(p);
            if (state.ctl && state.ctl.isActive && state.running) {
                const pr2 = state.ctl.currentPrompt();
                if (pr2 && pr2.kind === 'point') state.lastPoint = p;
            }
            return;
        }

        const hit = hitTest(sx, sy);
        if (hit) {
            if (ev.shiftKey) {
                if (state.selected.has(hit.id)) state.selected.delete(hit.id);
                else state.selected.add(hit.id);
            } else if (!state.selected.has(hit.id)) {
                state.selected.clear();
                state.selected.add(hit.id);
            }
            syncSelectionUI();
            draw();
            return;
        }
        if (!ev.shiftKey) {
            drag = { mode: 'marquee', a: w, startX: ev.clientX, startY: ev.clientY, end: w };
        }
    });

    window.addEventListener('mouseup', function (ev) {
        if (!drag || drag.mode !== 'marquee') {
            if (drag && drag.mode === 'pan') drag = null;
            return;
        }
        const d = drag;
        drag = null;
        const moved = Math.abs(ev.clientX - d.startX) + Math.abs(ev.clientY - d.startY) > 4;
        if (!moved) {
            state.selected.clear();
            syncSelectionUI();
            draw();
            return;
        }
        const picked = selectByMarquee(d.a, d.end);
        if (!ev.shiftKey) state.selected.clear();
        for (const e of picked) state.selected.add(e.id);
        syncSelectionUI();
        draw();
    });

    canvas.addEventListener('wheel', function (ev) {
        ev.preventDefault();
        const r = canvas.getBoundingClientRect();
        const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
        zoomCenter(factor, ev.clientX - r.left, ev.clientY - r.top);
        updateCoords();
    }, { passive: false });

    canvas.addEventListener('dblclick', function (ev) {
        if (state.ctl && state.ctl.isActive && state.running) finishCommand();
    });

    window.addEventListener('keydown', function (ev) {
        const tag = (ev.target && ev.target.tagName) || '';
        const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        const cmdEl = $('cmd-input');
        const inCmd = ev.target === cmdEl;

        // Масштаб: + / − (клавиатура и цифровой блок), 0 — весь чертёж
        const isPlus = ev.key === '+' || ev.code === 'NumpadAdd' || (ev.key === '=' && ev.shiftKey === false && !isInput);
        const isMinus = ev.key === '-' || ev.code === 'NumpadSubtract';
        if (!isInput) {
            if (isPlus) { ev.preventDefault(); zoomBy(1.25); return; }
            if (isMinus) { ev.preventDefault(); zoomBy(0.8); return; }
            if (ev.key === '0') { ev.preventDefault(); zoomExtents(); return; }
        } else if (inCmd && cmdEl.value === '') {
            if (ev.key === '+') { ev.preventDefault(); zoomBy(1.25); return; }
        }

        if (ev.ctrlKey && !ev.shiftKey && (ev.key === 'z' || ev.key === 'я')) {
            if (inCmd && cmdEl.value.trim() !== '') return;
            ev.preventDefault(); undo(); return;
        }
        if (ev.ctrlKey && ev.shiftKey && (ev.key === 'z' || ev.key === 'я')) { ev.preventDefault(); redo(); return; }
        if (ev.ctrlKey && (ev.key === 'a' || ev.key === 'ф')) {
            if (inCmd && cmdEl.value.trim() !== '') return;
            ev.preventDefault();
            state.selected.clear();
            for (const e of state.doc.entities) if (isVisible(e)) state.selected.add(e.id);
            syncSelectionUI(); draw();
            status('Выбрано объектов: ' + state.selected.size, 'ok');
            return;
        }
        if (ev.key === 'Escape') {
            if (state.ctl && state.ctl.isActive && state.running) finishCommand();
            else if (state.selected.size) { state.selected.clear(); syncSelectionUI(); draw(); }
            return;
        }
        if ((ev.key === 'Delete' || ev.key === 'Backspace') && !isInput) {
            if (state.selected.size) { eraseSelected(); ev.preventDefault(); }
            return;
        }
        if (ev.key === 'Delete' && inCmd && cmdEl.value === '' && state.selected.size && !(state.ctl && state.ctl.isActive)) {
            eraseSelected(); ev.preventDefault(); return;
        }
        if (!isInput && ev.key === 'F8') { state.ortho = !state.ortho; updateToggles(); ev.preventDefault(); }
        if (!isInput && ev.key === 'F9') { state.snap = !state.snap; updateToggles(); ev.preventDefault(); }
        if (!isInput && ev.key === 'Enter') {
            if (!(state.ctl && state.ctl.isActive && state.running)) { $('cmd-input').focus(); }
        }
    });

    function eraseSelected() {
        if (!state.selected.size) return;
        pushUndo();
        const ids = state.selected;
        state.doc.entities = state.doc.entities.filter(e => !ids.has(e.id));
        state.selected.clear();
        syncSelectionUI();
        syncLayers();
        draw();
        status('Удалено объектов: ' + ids.size, 'ok');
    }

    function finishCommand() {
        if (state.ctl) {
            state.ctl.finish();
            state.preview = null;
            state.lastPoint = null;
            setRunning(false);
            syncUI();
            draw();
        }
    }

    function updateCoords() {
        const m = state.mouse;
        if (m) {
            $('coords').textContent = D.fmt(m.w.x, 2) + ' ; ' + D.fmt(m.w.y, 2);
        }
    }

    function updateToggles() {
        $('t-ortho').classList.toggle('active', state.ortho);
        $('t-snap').classList.toggle('active', state.snap);
    }

    /* ---------- Слои и список объектов ---------- */

    function syncSelectionUI() {
        const n = state.selected.size;
        $('sel-count').textContent = n ? ('Выбрано: ' + n) : 'Ничего не выбрано';
        syncLayers();
        syncProps();
        syncObjects();
    }

    function syncLayers() {
        const box = $('layer-list');
        box.innerHTML = '';
        for (const l of state.doc.layers) {
            const row = document.createElement('div');
            row.className = 'layer-row' + (l.name === state.doc.currentLayer ? ' current' : '');
            row.dataset.name = l.name;
            row.innerHTML = '<button class="ly-vis" title="Видимость">●</button>' +
                '<button class="ly-lock" title="Блокировка">' + (l.locked ? '🔒' : '🔓') + '</button>' +
                '<span class="ly-color" style="background:' + l.color + '"></span>' +
                '<span class="ly-name"></span>' +
                '<span class="ly-count"></span>';
            row.querySelector('.ly-name').textContent = l.name;
            row.querySelector('.ly-vis').textContent = l.visible ? '●' : '○';
            row.querySelector('.ly-vis').style.color = l.visible ? l.color : '#666';
            const count = state.doc.entities.filter(e => e.layer === l.name).length;
            row.querySelector('.ly-count').textContent = count;
            row.querySelector('.ly-vis').addEventListener('click', function (e) {
                e.stopPropagation();
                l.visible = !l.visible;
                syncLayers(); draw();
            });
            row.querySelector('.ly-lock').addEventListener('click', function (e) {
                e.stopPropagation();
                l.locked = !l.locked;
                if (l.locked) {
                    for (const ent of state.doc.entities) if (ent.layer === l.name) state.selected.delete(ent.id);
                    syncSelectionUI();
                }
                syncLayers(); draw();
            });
            row.addEventListener('click', function () {
                if (l.locked) { status('Слой заблокирован', 'error'); return; }
                state.doc.currentLayer = l.name;
                syncLayers();
                status('Текущий слой: ' + l.name);
            });
            box.appendChild(row);
        }
    }

    function syncObjects() {
        const box = $('object-list');
        box.innerHTML = '';
        const list = state.doc.entities.slice().reverse();
        for (const e of list) {
            const row = document.createElement('div');
            row.className = 'obj-row' + (state.selected.has(e.id) ? ' sel' : '');
            const label = e.type === 'line' ? 'Линия ' + D.fmt(D.dist(e.a, e.b), 1) :
                e.type === 'circle' ? 'Окружность R=' + D.fmt(e.r, 1) :
                e.type === 'arc' ? 'Дуга R=' + D.fmt(e.r, 1) :
                e.type === 'polyline' ? 'Полилиния (' + e.points.length + ')' :
                e.type === 'rect' ? 'Прямоугольник' :
                e.type === 'text' ? 'Текст: ' + e.text.slice(0, 12) :
                e.type === 'dim' ? 'Размер ' + D.fmt(D.dimGeometry(e).value, 1) : e.type;
            row.textContent = label;
            row.style.borderLeftColor = colorOf(e);
            row.addEventListener('click', function (ev) {
                if (ev.shiftKey) {
                    if (state.selected.has(e.id)) state.selected.delete(e.id);
                    else state.selected.add(e.id);
                } else {
                    state.selected.clear();
                    state.selected.add(e.id);
                }
                syncSelectionUI();
                draw();
            });
            box.appendChild(row);
        }
    }

    function syncProps() {
        const box = $('props');
        const sel = state.doc.entities.filter(e => state.selected.has(e.id));
        if (!sel.length) { box.textContent = 'Выберите объект'; return; }
        const e = sel[0];
        const rows = [['Тип', e.type], ['Слой', e.layer], ['ID', e.id]];
        if (e.type === 'line') {
            rows.push(['X1', D.fmt(e.a[0], 2)], ['Y1', D.fmt(e.a[1], 2)], ['X2', D.fmt(e.b[0], 2)], ['Y2', D.fmt(e.b[1], 2)], ['Длина', D.fmt(D.dist(e.a, e.b), 2)]);
        } else if (e.type === 'circle' || e.type === 'arc') {
            rows.push(['Центр X', D.fmt(e.c[0], 2)], ['Центр Y', D.fmt(e.c[1], 2)], ['Радиус', D.fmt(e.r, 2)]);
        } else if (e.type === 'text') {
            rows.push(['Текст', e.text], ['Высота', D.fmt(e.height, 2)]);
        } else if (e.type === 'dim') {
            rows.push(['Значение', D.fmt(D.dimGeometry(e).value, 2)]);
        }
        box.innerHTML = '';
        for (const [k, v] of rows) {
            const d = document.createElement('div');
            d.className = 'prop-row';
            d.innerHTML = '<span>' + k + '</span><b>' + String(v) + '</b>';
            box.appendChild(d);
        }
        if (sel.length > 1) {
            const d = document.createElement('div');
            d.className = 'prop-note';
            d.textContent = 'И ещё ' + (sel.length - 1) + ' объектов';
            box.appendChild(d);
        }
    }

    function syncPreset() {
        const p = D.detectPreset(state.doc.entities, state.doc.units);
        const box = $('preset');
        if (!p) { box.innerHTML = '<div class="muted">Чертёж пока пуст</div>'; return; }
        box.innerHTML = '<div class="preset-title">' + p.title + '</div>' +
            p.lines.map(l => '<div class="preset-line"><span>' + l[0] + '</span><b>' + l[1] + '</b></div>').join('') +
            '<div class="preset-steps">' + p.steps.map((s, i) => '<div>' + (i + 1) + '. ' + s + '</div>').join('') + '</div>';
    }

    function syncUI() {
        syncSelectionUI();
        syncPreset();
        $('file-name').textContent = state.fileName;
        if ($('file-doc-title')) $('file-doc-title').textContent = state.fileName;
        $('obj-total').textContent = String(state.doc.entities.length);
        $('units').value = state.doc.units || 'мм';
    }

    /* ---------- Кнопки и панели ---------- */

    function bind() {
        $('btn-open').addEventListener('click', openFileDialog);
        $('btn-save').addEventListener('click', saveGeoDraft);
        $('btn-dxf').addEventListener('click', exportDXF);
        $('btn-png').addEventListener('click', exportPNG);
        $('btn-undo').addEventListener('click', undo);
        $('btn-redo').addEventListener('click', redo);
        $('btn-zoom').addEventListener('click', zoomExtents);
        $('btn-erase').addEventListener('click', eraseSelected);
        const zi = $('zoom-in'), zo = $('zoom-out'), ze = $('sb-zoom-extents');
        if (zi) zi.addEventListener('click', function () { zoomBy(1.25); });
        if (zo) zo.addEventListener('click', function () { zoomBy(0.8); });
        if (ze) ze.addEventListener('click', function () { zoomExtents(); });
        $('btn-new').addEventListener('click', function () {
            if (!confirm('Создать новый пустой чертёж? Несохранённые изменения будут потеряны.')) return;
            pushUndo();
            state.doc = D.newDoc();
            state.selected.clear();
            state.fileName = 'чертёж.geod';
            syncUI();
            zoomExtents();
            status('Новый чертёж', 'ok');
        });
        $('t-ortho').addEventListener('click', function () { state.ortho = !state.ortho; updateToggles(); });
        $('t-snap').addEventListener('click', function () { state.snap = !state.snap; updateToggles(); });
        $('cmd-form').addEventListener('submit', function (ev) {
            ev.preventDefault();
            submitCommandLine();
        });
        $('cmd-input').addEventListener('keydown', function (ev) {
            const inp = ev.target;
            if (ev.key === 'Enter') {
                ev.preventDefault();
                submitCommandLine();
                return;
            }
            if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
                if (state.ctl && state.ctl.isActive && state.running) return;
                const hist = state.cmdHistory;
                if (!hist.length) return;
                ev.preventDefault();
                if (ev.key === 'ArrowUp') {
                    state.historyIndex = state.historyIndex <= 0 ? hist.length - 1 : state.historyIndex - 1;
                } else {
                    state.historyIndex = state.historyIndex >= hist.length - 1 ? hist.length : state.historyIndex + 1;
                }
                inp.value = state.historyIndex >= 0 && state.historyIndex < hist.length ? hist[state.historyIndex] : '';
                return;
            }
            if (ev.key === 'Escape' && inp.value !== '') {
                ev.preventDefault();
                inp.value = '';
                state.historyIndex = state.cmdHistory.length;
                return;
            }
            if ((ev.ctrlKey && (ev.key === 'z' || ev.key === 'я')) && inp.value.trim() !== '') {
                return;
            }
        });
        $('units').addEventListener('change', function () {
            state.doc.units = $('units').value;
            syncPreset();
        });

        // добавить слой
        $('layer-add').addEventListener('click', function () {
            const name = prompt('Имя нового слоя:', 'Слой ' + (state.doc.layers.length + 1));
            if (!name) return;
            if (state.doc.layers.some(l => l.name === name)) { alert('Слой уже существует'); return; }
            pushUndo();
            state.doc.layers.push({ name: name, color: '#7ee787', visible: true, locked: false, lineWeight: 1 });
            state.doc.currentLayer = name;
            syncLayers();
            status('Слой добавлен: ' + name, 'ok');
        });
        $('layer-remove').addEventListener('click', function () {
            if (state.doc.currentLayer === '0') { alert('Слой 0 удалить нельзя'); return; }
            const n = state.doc.currentLayer;
            if (state.doc.entities.some(e => e.layer === n)) { alert('На слое есть объекты. Сначала перенесите или удалите их.'); return; }
            pushUndo();
            state.doc.layers = state.doc.layers.filter(l => l.name !== n);
            state.doc.currentLayer = '0';
            syncUI();
            status('Слой удалён', 'ok');
        });

        // инструменты
        const toolMap = {
            't-line': ['LINE', 'Линия (L)', 'Точка 1 → Точка 2 → … → Enter'],
            't-pline': ['PLINE', 'Полилиния (PL)', 'Точка 1 → Точка 2 → … → Enter'],
            't-rect': ['RECTANG', 'Прямоугольник (REC)', 'Первый угол → Противоположный угол'],
            't-circle': ['CIRCLE', 'Окружность (C)', 'Центр → Радиус или точка на окружности'],
            't-arc': ['ARC', 'Дуга (A)', 'Начало → Конец → Точка на дуге'],
            't-text': ['TEXT', 'Текст (T)', 'Точка вставки → Высота → Текст'],
            't-dim': ['DIMLINEAR', 'Размер (DIM)', 'Точка 1 → Точка 2 → Отступ']
        };
        for (const id of Object.keys(toolMap)) {
            const btn = $(id);
            if (!btn) continue;
            btn.title = toolMap[id][1] + ' — ' + toolMap[id][2];
        }
        document.querySelectorAll('[data-cmd]').forEach(function (btn) {
            const cmdName = btn.getAttribute('data-cmd');
            if (!btn.title) btn.title = cmdName;
            btn.addEventListener('click', function () {
                if (state.ctl && state.ctl.isActive) finishCommand();
                $('cmd-input').value = cmdName;
                submitCommandLine();
            });
        });

        $('file-doc').addEventListener('change', function (ev) {
            const f = ev.target.files[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = function () { loadTextAsDoc(String(reader.result), f.name); };
            reader.readAsText(f, 'utf-8');
        });

        window.addEventListener('resize', resizeCanvas);
    }

    function init() {
        state.commands = new D.CadCommands();
        bind();
        resizeCanvas();
        zoomExtents();
        updateToggles();
        syncUI();
        promptText('Команда:');
        $('cmd-input').focus();
        refreshControls();
    }

    function refreshControls() {
        const has = !!(state.ctl && state.ctl.isActive);
        document.body.classList.toggle('cmd-active', has);
        document.querySelectorAll('[data-cmd]').forEach(function (b) {
            b.classList.toggle('active', has && state.cmdName && b.getAttribute('data-cmd') === state.cmdName);
        });
        const pr = has && state.ctl.currentPrompt ? state.ctl.currentPrompt() : null;
        if (has) {
            if (pr && pr.text) promptText(pr.text);
            else if (pr && pr.kind === 'point') {
                const texts = { a: 'Точка', b: 'Точка', c: 'Центр', r: 'Точка или радиус', o: 'Отступ', p: 'Точка', v: 'Значение', h: 'Высота', t: 'Текст' };
                promptText(texts[pr.key] || 'Точка');
            } else if (pr && pr.kind === 'number') promptText('Число');
            else if (pr && pr.kind === 'string') promptText('Текст');
            else promptText('Команда:');
        } else {
            promptText('Команда:');
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
