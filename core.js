/* GeoDraft — ядро 2D CAD.
 * Документ, геометрия, команды, рендер и DXF-экспорт написаны на чистом JS.
 * Файл работает и в браузере, и в Node (для тестов).
 */
(function (root) {
    'use strict';

    const EPS = 1e-9;
    const TAU = Math.PI * 2;

    function uid() {
        return 'e' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    }

    function num(v, fallback) {
        const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
        return Number.isFinite(n) ? n : (fallback || 0);
    }

    function clamp(v, a, b) {
        return Math.max(a, Math.min(b, v));
    }

    function normAngle(a) {
        a = a % TAU;
        return a < 0 ? a + TAU : a;
    }

    function deg(a) {
        return a * 180 / Math.PI;
    }

    function rad(a) {
        return a * Math.PI / 180;
    }

    function fmt(v, digits) {
        digits = digits === undefined ? 2 : digits;
        if (!Number.isFinite(v)) return '0';
        const s = v.toFixed(digits);
        return s.indexOf('.') >= 0 ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
    }

    function round6(v) {
        return Math.round(v * 1e6) / 1e6;
    }

    function asPts(p) {
        if (!p) return null;
        if (Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number') return p;
        if (typeof p.x === 'number' && typeof p.y === 'number') return [p.x, p.y];
        return null;
    }

    function asPt(p) {
        const a = asPts(p);
        return a ? { x: a[0], y: a[1] } : null;
    }

    function dist(a, b) {
        a = asPts(a); b = asPts(b);
        return Math.hypot(a[0] - b[0], a[1] - b[1]);
    }

    function midpoint(a, b) {
        a = asPts(a); b = asPts(b);
        return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
    }

    function closestOnSegment(p, a, b) {
        p = asPts(p); a = asPts(a); b = asPts(b);
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        if (len2 < EPS) return { x: a[0], y: a[1], t: 0 };
        let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
        t = clamp(t, 0, 1);
        return { x: a[0] + t * dx, y: a[1] + t * dy, t: t };
    }

    function lineIntersection(p1, p2, p3, p4, infinite) {
        p1 = asPts(p1); p2 = asPts(p2); p3 = asPts(p3); p4 = asPts(p4);
        const d1x = p2[0] - p1[0];
        const d1y = p2[1] - p1[1];
        const d2x = p4[0] - p3[0];
        const d2y = p4[1] - p3[1];
        const den = d1x * d2y - d1y * d2x;
        if (Math.abs(den) < EPS) return null;
        const t = ((p3[0] - p1[0]) * d2y - (p3[1] - p1[1]) * d2x) / den;
        const u = ((p3[0] - p1[0]) * d1y - (p3[1] - p1[1]) * d1x) / den;
        if (!infinite && (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS)) return null;
        return { x: p1[0] + t * d1x, y: p1[1] + t * d1y, t: t, u: u };
    }

    function gcd(a, b) {
        a = Math.abs(a); b = Math.abs(b);
        while (b) { const t = b; b = a % b; a = t; }
        return a || 1;
    }

    function lcm(a, b) {
        a = Math.max(1, Math.round(Math.abs(a)));
        b = Math.max(1, Math.round(Math.abs(b)));
        return a * b / gcd(a, b);
    }

    function primeFactors(n) {
        n = Math.round(Math.abs(n));
        const out = [];
        if (n < 2) return out;
        let d = 2;
        while (d * d <= n) {
            while (n % d === 0) { out.push(d); n /= d; }
            d += (d === 2 ? 1 : 2);
        }
        if (n > 1) out.push(n);
        return out;
    }

    function defaultLayers() {
        return [
            { name: '0', color: '#f2f4f8', visible: true, locked: false, lineWeight: 1 },
            { name: 'Стены', color: '#ff9f43', visible: true, locked: false, lineWeight: 2 },
            { name: 'Оси', color: '#5aa9ff', visible: true, locked: false, lineWeight: 1 },
            { name: 'Размеры', color: '#9aa7bd', visible: true, locked: false, lineWeight: 1 }
        ];
    }

    function newDoc() {
        return {
            version: 1,
            units: 'мм',
            layers: defaultLayers(),
            currentLayer: '0',
            entities: []
        };
    }

    function sanitizeDoc(doc) {
        const base = newDoc();
        if (!doc || typeof doc !== 'object') return base;
        const out = base;
        out.units = typeof doc.units === 'string' ? doc.units : 'мм';
        if (Array.isArray(doc.layers) && doc.layers.length) {
            out.layers = doc.layers.map(function (l, i) {
                return {
                    name: String(l && l.name || ('Слой ' + (i + 1))),
                    color: typeof (l && l.color) === 'string' ? l.color : '#f2f4f8',
                    visible: l && l.visible !== false,
                    locked: !!(l && l.locked),
                    lineWeight: num(l && l.lineWeight, 1)
                };
            });
            const zero = out.layers.findIndex(l => l.name === '0');
            if (zero > 0) {
                const t = out.layers[0];
                out.layers[0] = out.layers[zero];
                out.layers[zero] = t;
            }
        }
        out.currentLayer = typeof doc.currentLayer === 'string' && out.layers.some(l => l.name === doc.currentLayer) ? doc.currentLayer : '0';
        const names = new Set(out.layers.map(l => l.name));
        out.entities = (Array.isArray(doc.entities) ? doc.entities : []).map(e => sanitizeEntity(e, names)).filter(Boolean);
        return out;
    }

    function sanitizeEntity(e, layerNames) {
        if (!e || typeof e !== 'object') return null;
        const type = e.type;
        const layer = layerNames.has(e.layer) ? e.layer : '0';
        const id = typeof e.id === 'string' && e.id ? e.id : uid();
        if (type === 'line') {
            const a = asPts(e.a), b = asPts(e.b);
            if (!a || !b) return null;
            return { id: id, type: 'line', layer: layer, a: [a[0], a[1]], b: [b[0], b[1]] };
        }
        if (type === 'polyline') {
            let pts = Array.isArray(e.points) ? e.points.map(asPts).filter(Boolean) : [];
            if (pts.length < 2) return null;
            if (e.closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-7) pts = pts.slice(0, -1);
            return { id: id, type: 'polyline', layer: layer, points: pts.map(p => [p[0], p[1]]), closed: !!e.closed };
        }
        if (type === 'circle') {
            const c = asPts(e.c);
            const r = num(e.r, NaN);
            if (!c || !(r > 0)) return null;
            return { id: id, type: 'circle', layer: layer, c: [c[0], c[1]], r: r };
        }
        if (type === 'arc') {
            const c = asPts(e.c);
            const r = num(e.r, NaN);
            if (!c || !(r > 0)) return null;
            const a1 = num(e.a1, 0), a2 = num(e.a2, 0);
            const cw = !!e.cw;
            const span = arcSpan(a1, a2, cw);
            return { id: id, type: 'arc', layer: layer, c: [c[0], c[1]], r: r, a1: a1, a2: a2, cw: cw, span: span };
        }
        if (type === 'text') {
            const x = asPts(e.pos);
            if (!x) return null;
            return {
                id: id, type: 'text', layer: layer, x: num(x[0], 0), y: num(x[1], 0),
                text: String(e.text === undefined ? '' : e.text), height: Math.max(0.1, num(e.height, 2.5)),
                rotation: num(e.rotation, 0), align: (e.align === 'center' || e.align === 'right') ? e.align : 'left'
            };
        }
        if (type === 'dim') {
            const p1 = asPts(e.p1), p2 = asPts(e.p2);
            if (!p1 || !p2) return null;
            return {
                id: id, type: 'dim', layer: layer, p1: [p1[0], p1[1]], p2: [p2[0], p2[1]],
                offset: num(e.offset, 10), mode: e.mode === 'aligned' ? 'aligned' : 'horiz',
                text: typeof e.text === 'string' ? e.text : '', height: Math.max(0.1, num(e.height, 2.5))
            };
        }
        if (type === 'rect') {
            const a = asPts(e.a), b = asPts(e.b);
            if (!a || !b) return null;
            return { id: id, type: 'rect', layer: layer, a: [a[0], a[1]], b: [b[0], b[1]] };
        }
        return null;
    }

    function arcSpan(a1, a2, cw) {
        const s = normAngle(a2 - a1);
        return cw ? (s === 0 ? 0 : TAU - s) : s;
    }

    function arcToPolyline(e, flatness) {
        const tol = flatness || 0.35;
        const span = e.span === undefined ? arcSpan(e.a1, e.a2, e.cw) : e.span;
        const segs = Math.floor(clamp(Math.acos(clamp(1 - (tol / Math.max(e.r, tol)), -1, 1)) * 2, 8, 180));
        const n = Math.max(2, Math.ceil(segs * span / TAU));
        const out = [];
        const dir = e.cw ? -1 : 1;
        for (let i = 0; i <= n; i++) {
            const a = e.a1 + dir * span * i / n;
            out.push([e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)]);
        }
        return out;
    }

    function circleToPolyline(e, flatness) {
        return arcToPolyline({ c: e.c, r: e.r, a1: 0, a2: 0, cw: false, span: TAU }, flatness);
    }

    function polylinePoints(e) {
        const pts = e.points.slice();
        if (e.closed && pts.length > 2) pts.push(pts[0]);
        return pts;
    }

    function entityPolylines(e, flatness) {
        if (!e) return [];
        if (e.type === 'line') return [[e.a, e.b]];
        if (e.type === 'polyline') return [polylinePoints(e)];
        if (e.type === 'circle') return [circleToPolyline(e, flatness)];
        if (e.type === 'arc') return [arcToPolyline(e, flatness)];
        if (e.type === 'rect') {
            const a = e.a, b = e.b;
            return [[[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]]];
        }
        if (e.type === 'dim') {
            const g = dimGeometry(e);
            const lines = [g.dim];
            if (g.witnessA) lines.push(g.witnessA);
            if (g.witnessB) lines.push(g.witnessB);
            return lines;
        }
        if (e.type === 'text') return [[[e.x, e.y], [e.x + Math.max(1, e.text.length * e.height * 0.55), e.y]]];
        return [];
    }

    function dirOf(e, mode, offset) {
        if (mode === 'aligned') {
            const dx = e.p2[0] - e.p1[0], dy = e.p2[1] - e.p1[1];
            const len = Math.hypot(dx, dy) || 1;
            return { d: [dx / len, dy / len], n: [-dy / len, dx / len] };
        }
        const s = offset >= 0 ? 1 : -1;
        const dx = e.p2[0] - e.p1[0];
        if (Math.abs(dx) < EPS) return { d: [0, s], n: [-s, 0] };
        return { d: [dx >= 0 ? 1 : -1, 0], n: [0, s] };
    }

    function dimGeometry(e) {
        const base = dirOf(e, e.mode, e.offset);
        const p1 = e.p1, p2 = e.p2, n = base.n, d = base.d;
        const o = Math.abs(e.offset);
        const q1 = [p1[0] + n[0] * o, p1[1] + n[1] * o];
        const q2 = [p2[0] + n[0] * o, p2[1] + n[1] * o];
        const l1 = d[0] * (q1[0] - p1[0]) + d[1] * (q1[1] - p1[1]);
        const l2 = d[0] * (q2[0] - p2[0]) + d[1] * (q2[1] - p2[1]);
        const value = e.mode === 'horiz' ? Math.abs(q2[0] - q1[0]) : Math.abs(l2 - l1);
        const q1a = [q1[0] + d[0] * l1, q1[1] + d[1] * l1];
        const q2a = [q2[0] + d[0] * l2, q2[1] + d[1] * l2];
        const glen = num(e.height, 2.5);
        const gap = glen * 0.4;
        const over = glen * 0.5;
        const dirSign = (n[0] * q1[0] + n[1] * q1[1]) > (n[0] * p1[0] + n[1] * p1[1]) ? 1 : -1;
        const w1 = [p1[0] + n[0] * gap * dirSign, p1[1] + n[1] * gap * dirSign];
        const w2 = [p2[0] + n[0] * gap * dirSign, p2[1] + n[1] * gap * dirSign];
        return {
            p1: p1,
            p2: p2,
            dim: [q1a, q2a],
            witnessA: [w1, [q1a[0] + n[0] * over * dirSign, q1a[1] + n[1] * over * dirSign]],
            witnessB: [w2, [q2a[0] + n[0] * over * dirSign, q2a[1] + n[1] * over * dirSign]],
            value: value,
            label: e.text && String(e.text).trim() ? String(e.text) : fmt(value, 2),
            normal: n,
            dir: d,
            mid: [(q1a[0] + q2a[0]) / 2, (q1a[1] + q2a[1]) / 2]
        };
    }

    function distToSeg(p, a, b) {
        const q = closestOnSegment(p, a, b);
        return Math.hypot(p.x - q.x, p.y - q.y);
    }

    function distPointEntity(p, e) {
        if (!e) return Infinity;
        if (e.type === 'text') {
            const w = Math.max(1, e.text.length * e.height * 0.55);
            const cx = e.x + w / 2, cy = e.y + e.height / 2;
            return Math.hypot(p.x - cx, p.y - cy);
        }
        if (e.type === 'dim') {
            const g = dimGeometry(e);
            return Math.min(distToSeg(p, g.dim[0], g.dim[1]), distToSeg(p, g.witnessA[0], g.witnessA[1]), distToSeg(p, g.witnessB[0], g.witnessB[1])) + Math.min(e.height, 2);
        }
        const pls = entityPolylines(e, 0.2);
        let best = Infinity;
        for (const pl of pls) {
            for (let i = 0; i < pl.length - 1; i++) {
                const d = distToSeg(p, pl[i], pl[i + 1]);
                if (d < best) best = d;
            }
        }
        return best;
    }

    function entityBBox(e) {
        if (!e) return null;
        if (e.type === 'text') {
            const w = Math.max(1, e.text.length * e.height * 0.58);
            return { x1: e.x, y1: e.y, x2: e.x + w, y2: e.y + e.height };
        }
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        for (const pl of entityPolylines(e, 0.5)) {
            for (const q of pl) {
                x1 = Math.min(x1, q[0]); y1 = Math.min(y1, q[1]);
                x2 = Math.max(x2, q[0]); y2 = Math.max(y2, q[1]);
            }
        }
        if (!Number.isFinite(x1)) return null;
        return { x1: x1, y1: y1, x2: x2, y2: y2 };
    }

    function docBBox(doc, includeHidden) {
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        const layers = new Map(doc.layers.map(l => [l.name, l]));
        for (const e of doc.entities) {
            const l = layers.get(e.layer);
            if (!includeHidden && l && !l.visible) continue;
            const b = entityBBox(e);
            if (!b) continue;
            x1 = Math.min(x1, b.x1); y1 = Math.min(y1, b.y1);
            x2 = Math.max(x2, b.x2); y2 = Math.max(y2, b.y2);
        }
        if (!Number.isFinite(x1)) return null;
        return { x1: x1, y1: y1, x2: x2, y2: y2 };
    }

    function translateEntity(e, dx, dy) {
        const n = JSON.parse(JSON.stringify(e));
        if (n.a) n.a = [n.a[0] + dx, n.a[1] + dy];
        if (n.b) n.b = [n.b[0] + dx, n.b[1] + dy];
        if (n.p1) n.p1 = [n.p1[0] + dx, n.p1[1] + dy];
        if (n.p2) n.p2 = [n.p2[0] + dx, n.p2[1] + dy];
        if (n.points) n.points = n.points.map(p => [p[0] + dx, p[1] + dy]);
        if (n.c) n.c = [n.c[0] + dx, n.c[1] + dy];
        if (n.type === 'text') { n.x += dx; n.y += dy; }
        return n;
    }

    function rotatePoint(p, c, ang) {
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const dx = p[0] - c.x, dy = p[1] - c.y;
        return [c.x + dx * ca - dy * sa, c.y + dx * sa + dy * ca];
    }

    function rotateEntity(e, c, ang) {
        const n = JSON.parse(JSON.stringify(e));
        if (n.type === 'line') { n.a = rotatePoint(n.a, c, ang); n.b = rotatePoint(n.b, c, ang); }
        else if (n.type === 'polyline') n.points = n.points.map(p => rotatePoint(p, c, ang));
        else if (n.type === 'rect') {
            const pts = [[n.a[0], n.a[1]], [n.b[0], n.a[1]], [n.b[0], n.b[1]], [n.a[0], n.b[1]]].map(p => rotatePoint(p, c, ang));
            return { id: n.id, type: 'polyline', layer: n.layer, points: pts, closed: true };
        } else if (n.type === 'circle') n.c = rotatePoint(n.c, c, ang);
        else if (n.type === 'arc') { n.c = rotatePoint(n.c, c, ang); n.a1 += ang; n.a2 += ang; }
        else if (n.type === 'text') {
            const q = rotatePoint([n.x, n.y], c, ang);
            n.x = q[0]; n.y = q[1]; n.rotation += ang * 180 / Math.PI;
        }
        else if (n.type === 'dim') { n.p1 = rotatePoint(n.p1, c, ang); n.p2 = rotatePoint(n.p2, c, ang); }
        return n;
    }

    function scalePoint(p, base, k) {
        return [base.x + (p[0] - base.x) * k, base.y + (p[1] - base.y) * k];
    }

    function scaleEntity(e, base, k) {
        const n = JSON.parse(JSON.stringify(e));
        if (n.type === 'line') { n.a = scalePoint(n.a, base, k); n.b = scalePoint(n.b, base, k); }
        else if (n.type === 'polyline') n.points = n.points.map(p => scalePoint(p, base, k));
        else if (n.type === 'rect') { n.a = scalePoint(n.a, base, k); n.b = scalePoint(n.b, base, k); }
        else if (n.type === 'circle' || n.type === 'arc') { n.c = scalePoint(n.c, base, k); n.r *= k; }
        else if (n.type === 'text') { const q = scalePoint([n.x, n.y], base, k); n.x = q[0]; n.y = q[1]; n.height *= k; }
        else if (n.type === 'dim') { n.p1 = scalePoint(n.p1, base, k); n.p2 = scalePoint(n.p2, base, k); n.offset *= k; n.height *= k; }
        return n;
    }

    function mirrorPoint(p, a, b) {
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy || 1;
        const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
        const fx = a[0] + t * dx, fy = a[1] + t * dy;
        return [2 * fx - p[0], 2 * fy - p[1]];
    }

    function mirrorEntity(e, a, b) {
        const n = JSON.parse(JSON.stringify(e));
        if (n.type === 'line') { n.a = mirrorPoint(n.a, a, b); n.b = mirrorPoint(n.b, a, b); }
        else if (n.type === 'polyline') n.points = n.points.map(p => mirrorPoint(p, a, b));
        else if (n.type === 'rect') { const a1 = mirrorPoint(n.a, a, b), b1 = mirrorPoint(n.b, a, b); n.a = a1; n.b = b1; }
        else if (n.type === 'circle') n.c = mirrorPoint(n.c, a, b);
        else if (n.type === 'arc') {
            n.c = mirrorPoint(n.c, a, b);
            const base = Math.atan2(b[1] - a[1], b[0] - a[0]);
            n.a1 = 2 * base - n.a1;
            n.a2 = 2 * base - n.a2;
            n.cw = !n.cw;
            n.span = n.span === undefined ? arcSpan(n.a1, n.a2, n.cw) : n.span;
        } else if (n.type === 'text') {
            const q = mirrorPoint([n.x, n.y], a, b);
            n.x = q[0]; n.y = q[1];
            n.rotation = 2 * deg(Math.atan2(b[1] - a[1], b[0] - a[0])) - n.rotation;
        } else if (n.type === 'dim') { n.p1 = mirrorPoint(n.p1, a, b); n.p2 = mirrorPoint(n.p2, a, b); }
        return n;
    }

    function explodeEntity(e) {
        if (e.type === 'line' || e.type === 'circle' || e.type === 'arc' || e.type === 'text') return [e];
        if (e.type === 'rect') {
            const a = e.a, b = e.b;
            return [[a, [b[0], a[1]]], [[b[0], a[1]], b], [b, [a[0], b[1]]], [[a[0], b[1]], a]].map(seg => ({
                id: uid(), type: 'line', layer: e.layer, a: seg[0], b: seg[1]
            }));
        }
        if (e.type === 'polyline') {
            const pts = polylinePoints(e);
            const out = [];
            for (let i = 0; i < pts.length - 1; i++) {
                out.push({ id: uid(), type: 'line', layer: e.layer, a: pts[i], b: pts[i + 1] });
            }
            if (e.closed) out.push({ id: uid(), type: 'line', layer: e.layer, a: pts[pts.length - 1], b: pts[0] });
            return out;
        }
        if (e.type === 'dim') {
            const g = dimGeometry(e);
            const out = [
                { id: uid(), type: 'line', layer: e.layer, a: g.dim[0], b: g.dim[1] },
                { id: uid(), type: 'line', layer: e.layer, a: g.witnessA[0], b: g.witnessA[1] },
                { id: uid(), type: 'line', layer: e.layer, a: g.witnessB[0], b: g.witnessB[1] }
            ];
            const ang = Math.atan2(g.dir[1], g.dir[0]) * 180 / Math.PI;
            out.push({ id: uid(), type: 'text', layer: e.layer, x: g.mid[0], y: g.mid[1] + e.height * 0.35, text: g.label, height: e.height, rotation: ang, align: 'center' });
            return out;
        }
        return [e];
    }

    function parseUserPoint(input, ctx) {
        if (Array.isArray(input)) return { x: input[0], y: input[1] };
        const s = String(input).trim().replace(/\s*,\s*/g, ',').replace(/\s+/g, ',');
        const parts = s.split(',').map(parseFloat);
        if (parts.length < 2 || parts.some(v => !Number.isFinite(v))) return null;
        return { x: parts[0], y: parts[1] };
    }

    function evaluatePrompt(kind, p, ctx) {
        if (kind === 'point') {
            if (p && typeof p === 'object' && Number.isFinite(p.x) && Number.isFinite(p.y)) return { ok: true, value: { x: p.x, y: p.y } };
            if (Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) return { ok: true, value: { x: p[0], y: p[1] } };
            if (typeof p === 'string') {
                const q = parseUserPoint(p);
                if (q) return { ok: true, value: q };
            }
            return { ok: false, error: 'Нужна точка (X,Y)' };
        }
        if (kind === 'number') {
            const v = num(p, NaN);
            if (!Number.isFinite(v)) return { ok: false, error: 'Нужно число' };
            return { ok: true, value: v };
        }
        if (kind === 'angle') {
            const v = num(p, NaN);
            if (!Number.isFinite(v)) return { ok: false, error: 'Нужен угол в градусах' };
            return { ok: true, value: v };
        }
        if (kind === 'string') return { ok: true, value: String(p === undefined || p === null ? '' : p) };
        return { ok: true, value: p };
    }

    /* ---------------- Команды ---------------- */

    class CadCommands {
        constructor() {
            this.lastCircle = null;
        }

        _layer(doc) {
            const l = doc.layers.find(x => x.name === doc.currentLayer);
            return l ? (l.locked ? '0' : l.name) : '0';
        }

        _add(doc, e) {
            e.layer = e.layer || this._layer(doc);
            doc.entities.push(e);
            return e;
        }

        _sel(doc, ctx) {
            const objs = (ctx && ctx.objects && ctx.objects.length) ? ctx.objects : doc.entities.slice();
            return objs.filter(o => o.enti);
        }

        _suffix(i, n, word) {
            return n > 1 ? ' (' + (i + 1) + '/' + n + ')' : '';
        }

        LINE(doc, ctx) {
            const pts = [];
            const st = { step: 0 };
            const self = this;
            return {
                prompts: [() => 'Первая точка', () => 'Следующая точка или [З]акончить'],
                next(st) {
                    if (st.done) return null;
                    return { kind: 'point', key: st.step === 0 ? 'a' : 'b' };
                },
                async run(st, input, prompt, ctl) {
                    if (st.step === 1 && pts.length === 0) {
                        const w0 = String(input).trim().toLowerCase();
                        if (w0 === 'й' || w0 === 'отменить') {
                            st.done = true;
                            return { st: st, message: 'Линия не создана' };
                        }
                    }
                    if (st.step === 1) {
                        const w = String(input).trim().toLowerCase();
                        if (w === 'з' || w === 'зк' || w === 'закончить' || w === 'c' || w === 'close') {
                            st.done = true;
                            return { st: st, message: pts.length ? 'Линий добавлено: ' + pts.length : '' };
                        }
                    }
                    const v = evaluatePrompt(prompt.kind, input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) {
                        st.a = { x: v.value.x, y: v.value.y };
                        st.last = st.a;
                        pts.push(st.a);
                        st.step = 1;
                        return { st: st };
                    }
                    const a = pts.length ? pts[pts.length - 1] : { x: st.a.x, y: st.a.y };
                    const b = { x: v.value.x, y: v.value.y };
                    if (a && b && Number.isFinite(a.x) && Number.isFinite(b.x) && dist(a, b) > EPS) {
                        self._add(ctx.doc, { id: uid(), type: 'line', a: [a.x, a.y], b: [b.x, b.y] });
                        pts.push(b);
                        st.last = b;
                    }
                    return { st: st };
                }
            };
        }

        PLINE(doc, ctx) {
            const pts = [];
            const st = { step: 0, closed: false, justClosed: false };
            st.pts = pts;
            const self = this;
            return {
                prompts: [() => 'Первая точка', () => 'Следующая точка или [З]акрыть / [О]тменить', () => 'Первая точка'],
                next(st) {
                    if (st.done) return null;
                    if (st.step === 1) return { kind: 'point', key: 'b' };
                    if (st.step === 2) return { kind: 'point', key: 'b' };
                    return { kind: 'point', key: 'a' };
                },
                async run(st, input, prompt, ctl) {
                    const word = String(input).trim().toLowerCase();
                    if (st.step >= 1 && pts.length >= 2 && (word === 'з' || word === 'зк' || word === 'закрыть')) {
                        st.closed = true;
                        st.done = true;
                        return { st: st, message: 'Полилиния замкнута' };
                    }
                    if (st.step >= 1 && pts.length >= 2 && (word === 'о' || word === 'отменить')) {
                        pts.pop();
                        st.step = 1;
                        return { st: st, message: 'Последний сегмент отменён' };
                    }
                    const v = evaluatePrompt(prompt.kind, input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) { pts.push(v.value); st.step = 1; return { st: st }; }
                    if (dist(pts[pts.length - 1], v.value) > EPS) {
                        pts.push(v.value);
                        self._add(ctx.doc, { id: uid(), type: 'line', a: [pts[pts.length - 2].x, pts[pts.length - 2].y], b: [v.value.x, v.value.y] });
                    }
                    return { st: st };
                }
            };
        }

        RECTANG(doc, ctx) {
            const st = { step: 0 };
            const self = this;
            return {
                prompts: [() => 'Первый угол', () => 'Противоположный угол'],
                next(st) { return st.done ? null : { kind: 'point', key: st.step === 0 ? 'a' : 'b' }; },
                async run(st, input, prompt) {
                    const v = evaluatePrompt(prompt.kind, input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) { st.a = v.value; st.step = 1; return { st: st }; }
                    st.b = v.value;
                    st.done = true;
                    self._add(ctx.doc, { id: uid(), type: 'rect', a: [st.a.x, st.a.y], b: [st.b.x, st.b.y] });
                    return { st: st, message: 'Прямоугольник добавлен' };
                }
            };
        }

        CIRCLE(doc, ctx) {
            const st = { step: 0, mode: 'r' };
            const self = this;
            return {
                prompts: [() => 'Центр окружности', () => 'Радиус, диаметр или точка на окружности [Р/Д]'],
                next(st) {
                    if (st.done) return null;
                    return { kind: 'point', key: st.step === 0 ? 'c' : 'r' };
                },
                async run(st, input, prompt) {
                    const word = String(input).trim().toLowerCase();
                    if (st.step === 1) {
                        if (word === 'р' || word === 'радиус') { st.mode = 'r'; return { st: st, message: 'Режим: радиус' }; }
                        if (word === 'д' || word === 'диаметр') { st.mode = 'd'; return { st: st, message: 'Режим: диаметр' }; }
                    }
                    if (st.step === 1 && typeof input === 'string' && /^[-+]?\d+(?:[.,]\d+)?$/.test(word)) {
                        const r = st.mode === 'd' ? num(input, NaN) / 2 : num(input, NaN);
                        if (!(r > 0)) return { error: 'Радиус должен быть положительным' };
                        st.r = r;
                        st.done = true;
                        self._add(ctx.doc, { id: uid(), type: 'circle', c: [st.c.x, st.c.y], r: r });
                        return { st: st, message: 'Окружность добавлена' };
                    }
                    const v = evaluatePrompt(prompt.kind, input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) { st.c = v.value; st.step = 1; return { st: st }; }
                    let r;
                    const parsed = num(input, NaN);
                    if (Number.isFinite(parsed)) r = st.mode === 'd' ? parsed / 2 : parsed;
                    else r = dist(st.c, v.value);
                    if (!(r > 0)) return { error: 'Радиус должен быть положительным' };
                    st.r = r;
                    st.done = true;
                    self._add(ctx.doc, { id: uid(), type: 'circle', c: [st.c.x, st.c.y], r: r });
                    return { st: st, message: 'Окружность добавлена' };
                }
            };
        }

        ARC(doc, ctx) {
            const st = { step: 0 };
            const self = this;
            return {
                prompts: [() => 'Начальная точка', () => 'Конечная точка', () => 'Точка на дуге'],
                next(st) { return st.done ? null : { kind: 'point', key: 'p' }; },
                async run(st, input, prompt) {
                    const v = evaluatePrompt(prompt.kind, input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) { st.a = v.value; st.step = 1; return { st: st }; }
                    if (st.step === 1) { st.b = v.value; st.step = 2; return { st: st }; }
                    const a = st.a, b = st.b, c = v.value;
                    const s = circumcenter(a, b, c);
                    if (!s) return { error: 'Точки лежат на одной прямой' };
                    const r = dist(s, a);
                    const a1 = Math.atan2(a.y - s.y, a.x - s.x);
                    const a2 = Math.atan2(b.y - s.y, b.x - s.x);
                    const am = Math.atan2(c.y - s.y, c.x - s.x);
                    const ccwSpan = normAngle(a2 - a1);
                    const midCcw = normAngle(a1 + ccwSpan / 2);
                    const midCw = normAngle(a1 + (ccwSpan - TAU) / 2);
                    const cw = Math.abs(normAngle(am - midCcw)) > Math.abs(normAngle(am - midCw));
                    const span = cw ? TAU - ccwSpan : ccwSpan;
                    self._add(ctx.doc, { id: uid(), type: 'arc', c: [s.x, s.y], r: r, a1: a1, a2: a2, cw: cw, span: span });
                    st.done = true;
                    return { st: st, message: 'Дуга добавлена' };
                }
            };
        }

        TEXT(doc, ctx) {
            const st = { step: 0, h: 2.5 };
            const self = this;
            return {
                prompts: [() => 'Точка вставки', () => 'Высота', () => 'Текст'],
                next(st) {
                    if (st.done) return null;
                    if (st.step === 0) return { kind: 'point', key: 'p' };
                    if (st.step === 1) return { kind: 'number', key: 'h' };
                    return { kind: 'string', key: 't' };
                },
                async run(st, input, prompt) {
                    if (st.step === 1) {
                        const v = num(input, NaN);
                        if (!(v > 0)) return { error: 'Высота должна быть положительной' };
                        st.h = v;
                        st.step = 2;
                        return { st: st };
                    }
                    const v = evaluatePrompt(prompt.kind, input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) { st.p = v.value; st.step = 1; return { st: st }; }
                    st.text = String(input);
                    st.done = true;
                    self._add(ctx.doc, { id: uid(), type: 'text', x: st.p.x, y: st.p.y, text: st.text, height: st.h, align: 'left', rotation: 0 });
                    return { st: st, message: 'Текст добавлен' };
                }
            };
        }

        DIMLINEAR(doc, ctx) {
            const st = { step: 0, offset: 10, mode: 'aligned' };
            const self = this;
            return {
                prompts: [() => 'Первая точка', () => 'Вторая точка', () => 'Отступ линии размера (число или клик)'],
                next(st) {
                    if (st.done) return null;
                    return { kind: 'point', key: 'p' };
                },
                async run(st, input, prompt) {
                    if (st.step === 2) {
                        const w = String(input).trim().toLowerCase();
                        if (w === 'г' || w === 'гор') { st.mode = 'horiz'; st.modeHint = true; return { st: st, message: 'Режим: горизонтальный' }; }
                        if (w === 'в' || w === 'вер') { st.mode = 'ver'; st.modeHint = true; return { st: st, message: 'Режим: вертикальный' }; }
                        if (w === 'р' || w === 'н' || w === 'коп' || w === 'накл') { st.mode = 'aligned'; return { st: st, message: 'Режим: параллельно' }; }
                        if (w && !/^[-+]?\d/.test(w)) return { error: 'Введите число или точку' };
                        const parsed = num(input, NaN);
                        if (Number.isFinite(parsed)) {
                            st.offset = parsed;
                        } else {
                            const v = evaluatePrompt('point', input, ctx);
                            if (!v.ok) return { error: v.error };
                            const base = dirOf({ p1: [st.p1.x, st.p1.y], p2: [st.p2.x, st.p2.y] }, st.mode, 1);
                            st.offset = (v.value.x - st.p1.x) * base.n[0] + (v.value.y - st.p1.y) * base.n[1];
                        }
                        st.done = true;
                        self._add(ctx.doc, { id: uid(), type: 'dim', p1: [st.p1.x, st.p1.y], p2: [st.p2.x, st.p2.y], offset: st.offset, mode: st.mode });
                        return { st: st, message: 'Размер добавлен' };
                    }
                    const v = evaluatePrompt('point', input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) { st.p1 = v.value; st.step = 1; return { st: st }; }
                    if (dist(st.p1, v.value) < EPS) return { error: 'Точки совпадают' };
                    st.p2 = v.value;
                    st.step = 2;
                    return { st: st };
                }
            };
        }
        DIM(doc, ctx) { return this.DIMLINEAR(doc, ctx); }
        DIMENSION(doc, ctx) { return this.DIMLINEAR(doc, ctx); }

        MOVE(doc, ctx) { return this._transform(doc, ctx, 'move'); }
        COPY(doc, ctx) { return this._transform(doc, ctx, 'copy'); }
        ROTATE(doc, ctx) { return this._transform(doc, ctx, 'rotate'); }
        SCALE(doc, ctx) { return this._transform(doc, ctx, 'scale'); }
        MIRROR(doc, ctx) { return this._transform(doc, ctx, 'mirror'); }

        _transform(doc, ctx, kind) {
            const objs = this._sel(doc, ctx);
            const st = { step: 0, kind: kind };
            if (!objs.length) return { prompts: [], next() { return null; }, async run() { return { error: 'Ничего не выбрано' }; } };

            function applyReplace(e, newE) {
                const i = doc.entities.findIndex(x => x.id === e.id);
                if (i >= 0) doc.entities[i] = newE;
            }

            function replaceObject(o, newE) {
                if (o && o.setEntity) o.setEntity(newE);
            }

            const self = this;
            return {
                prompts: [
                    () => (kind === 'mirror' ? 'Первая точка оси' : 'Базовая точка'),
                    () => {
                        if (kind === 'move' || kind === 'copy') return 'Точка переноса';
                        if (kind === 'rotate') return 'Угол поворота, град';
                        if (kind === 'scale') return 'Масштаб';
                        return 'Вторая точка оси';
                    }
                ],
                next(st) {
                    if (st.done) return null;
                    if (st.step === 0) return { kind: 'point', key: 'a' };
                    if (kind === 'scale' || kind === 'rotate') return { kind: 'number', key: 'v' };
                    return { kind: 'point', key: 'b' };
                },
                async run(st, input, prompt) {
                    if (st.step === 0) {
                        const v0 = evaluatePrompt('point', input, ctx);
                        if (!v0.ok) return { error: v0.error };
                        st.a = { x: v0.value.x, y: v0.value.y };
                        st.step = 1;
                        return { st: st };
                    }
                    if (kind === 'rotate') {
                        let angDeg;
                        if (input && typeof input === 'object' && Number.isFinite(input.x) && Number.isFinite(input.y)) {
                            angDeg = deg(Math.atan2(input.y - st.a.y, input.x - st.a.x));
                        } else {
                            angDeg = num(input, NaN);
                        }
                        if (!Number.isFinite(angDeg)) return { error: 'Введите угол в градусах или укажите точку' };
                        const ang = rad(angDeg);
                        for (const o of objs) {
                            const e = doc.entities.find(x => x.id === o.id);
                            if (!e) continue;
                            const r = rotateEntity(e, st.a, ang);
                            applyReplace(e, r); replaceObject(o, r);
                        }
                        st.done = true;
                        return { st: st, message: 'Повёрнуто: ' + objs.length };
                    }
                    if (kind === 'scale') {
                        let k;
                        if (input && typeof input === 'object' && Number.isFinite(input.x) && Number.isFinite(input.y)) {
                            k = dist(st.a, input);
                        } else {
                            k = num(input, NaN);
                        }
                        if (!(k > 0)) return { error: 'Масштаб должен быть больше нуля' };
                        for (const o of objs) {
                            const e = doc.entities.find(x => x.id === o.id);
                            if (!e) continue;
                            const r = scaleEntity(e, st.a, k);
                            applyReplace(e, r); replaceObject(o, r);
                        }
                        st.done = true;
                        return { st: st, message: 'Масштабировано: ' + objs.length };
                    }
                    const v = evaluatePrompt('point', input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (kind === 'move') {
                        const dx = v.value.x - st.a.x, dy = v.value.y - st.a.y;
                        for (const o of objs) {
                            const e = doc.entities.find(x => x.id === o.id);
                            if (!e) continue;
                            const moved = translateEntity(e, dx, dy);
                            applyReplace(e, moved); replaceObject(o, moved);
                        }
                        st.done = true;
                        return { st: st, message: 'Перенесено: ' + objs.length };
                    }
                    if (kind === 'copy') {
                        const dx = v.value.x - st.a.x, dy = v.value.y - st.a.y;
                        const copies = [];
                        for (const o of objs) {
                            const e = doc.entities.find(x => x.id === o.id);
                            if (!e) continue;
                            const c = translateEntity(e, dx, dy);
                            c.id = uid();
                            doc.entities.push(c);
                            copies.push(c);
                        }
                        st.done = true;
                        if (ctx && ctx.emit) ctx.emit('select', copies);
                        return { st: st, message: 'Скопировано: ' + objs.length };
                    }
                    if (kind === 'mirror') {
                        if (dist(st.a, v.value) < EPS) { st.step = 1; return { error: 'Ось нулевой длины' }; }
                        for (const o of objs) {
                            const e = doc.entities.find(x => x.id === o.id);
                            if (!e) continue;
                            const m = mirrorEntity(e, [st.a.x, st.a.y], [v.value.x, v.value.y]);
                            applyReplace(e, m); replaceObject(o, m);
                        }
                        st.done = true;
                        return { st: st, message: 'Отражено: ' + objs.length };
                    }
                    return { st: st };
                }
            };
        }

        OFFSET(doc, ctx) {
            const st = { step: 0, d: 5 };
            const self = this;
            return {
                prompts: [() => 'Расстояние смещения', () => 'Точка, куда сместить'],
                next(st) { return st.done ? null : { kind: st.step === 0 ? 'number' : 'point', key: 'p' }; },
                async run(st, input, prompt) {
                    if (st.step === 0) {
                        const v = num(input, NaN);
                        if (!(v !== 0 && Number.isFinite(v))) return { error: 'Введите ненулевое расстояние' };
                        st.d = v;
                        st.step = 1;
                        return { st: st };
                    }
                    const v = evaluatePrompt('point', input, ctx);
                    if (!v.ok) return { error: v.error };
                    const objs = self._sel(doc, ctx).filter(o => o.enti && ['line', 'polyline', 'circle', 'arc', 'rect'].indexOf(o.enti.type) >= 0);
                    if (!objs.length) return { error: 'Выберите линию, полилинию, окружность или дугу' };
                    let best = null, bd = Infinity;
                    for (const o of objs) {
                        const d = distPointEntity(v.value, o.enti);
                        if (d < bd) { bd = d; best = o; }
                    }
                    if (!best) return { error: 'Нет подходящей геометрии' };
                    const off = offsetEntity(best.enti, st.d, v.value);
                    if (!off) return { error: 'Операция невозможна' };
                    doc.entities.push(off);
                    st.done = true;
                    return { st: st, message: 'Смещение создано' };
                }
            };
        }

        TRIM(doc, ctx) {
            const st = { step: 0 };
            return {
                prompts: [() => 'Укажите объект для обрезки (клик по контуру)'],
                next(st) { return st.done ? null : { kind: 'point', key: 'p' }; },
                async run(st, input, prompt) {
                    const v = evaluatePrompt('point', input, ctx);
                    if (!v.ok) return { error: v.error };
                    const res = trimAtPoint(doc, v.value);
                    if (res.error) return { error: res.error };
                    st.done = true;
                    return { st: st, message: res.message };
                }
            };
        }

        EXTEND(doc, ctx) {
            const st = { step: 0 };
            return {
                prompts: [() => 'Укажите линию для удлинения'],
                next(st) { return st.done ? null : { kind: 'point', key: 'p' }; },
                async run(st, input, prompt) {
                    const v = evaluatePrompt('point', input, ctx);
                    if (!v.ok) return { error: v.error };
                    const res = extendAtPoint(doc, v.value);
                    if (res.error) return { error: res.error };
                    st.done = true;
                    return { st: st, message: res.message };
                }
            };
        }

        ERASE(doc, ctx) {
            const objs = this._sel(doc, ctx);
            if (!objs.length) return { prompts: [], next() { return null; }, async run() { return { error: 'Ничего не выбрано' }; } };
            return {
                prompts: [() => 'Выберите объекты для удаления, Enter для выполнения'],
                next() { return null; },
                async run(st) { st.done = true; return { st: st }; },
                finalize(st) {
                    const ids = new Set(objs.map(o => o.id));
                    const before = doc.entities.length;
                    doc.entities = doc.entities.filter(e => !ids.has(e.id));
                    return { message: 'Удалено: ' + (before - doc.entities.length) };
                }
            };
        }
        DELETE(doc, ctx) { return this.ERASE(doc, ctx); }

        EXPLODE(doc, ctx) {
            const objs = this._sel(doc, ctx);
            if (!objs.length) return { prompts: [], next() { return null; }, async run() { return { error: 'Ничего не выбрано' }; } };
            return {
                prompts: [() => 'Выберите составной объект для разбиения'],
                next() { return null; },
                async run(st) { st.done = true; return { st: st }; },
                finalize() {
                    let n = 0;
                    const out = [];
                    for (const e of doc.entities) {
                        if (objs.some(o => o.id === e.id) && ['rect', 'polyline', 'dim'].indexOf(e.type) >= 0) {
                            for (const p of explodeEntity(e)) out.push(p);
                            n++;
                        } else out.push(e);
                    }
                    doc.entities = out;
                    return { message: 'Разбито объектов: ' + n };
                }
            };
        }

        JOIN(doc, ctx) {
            const objs = this._sel(doc, ctx).filter(o => o.enti.type === 'line');
            if (objs.length < 2) return { prompts: [], next() { return null; }, async run() { return { error: 'Нужно минимум две линии' }; } };
            return {
                prompts: [() => 'Выберите линии и нажмите Enter'],
                next() { return null; },
                async run(st) { st.done = true; return { st: st }; },
                finalize() {
                    const chains = joinLines(objs.map(o => o.enti));
                    const ids = new Set(objs.map(o => o.id));
                    doc.entities = doc.entities.filter(e => !ids.has(e.id));
                    let n = 0;
                    for (const ch of chains) {
                        if (ch.points.length >= 2) { doc.entities.push(ch); n++; }
                    }
                    return { message: 'Соединено линий: ' + n };
                }
            };
        }

        BREAK(doc, ctx) {
            const st = { step: 0 };
            return {
                prompts: [() => 'Укажите точку разрыва на контуре'],
                next(st) { return st.done ? null : { kind: 'point', key: 'p' }; },
                async run(st, input, prompt) {
                    const v = evaluatePrompt('point', input, ctx);
                    if (!v.ok) return { error: v.error };
                    const res = breakAtPoint(doc, v.value);
                    if (res.error) return { error: res.error };
                    st.done = true;
                    return { st: st, message: res.message };
                }
            };
        }

        MEASURE(doc, ctx) {
            const st = { step: 0 };
            return {
                prompts: [() => 'Первая точка измерения', () => 'Вторая точка измерения'],
                next(st) { return st.done ? null : { kind: 'point', key: 'p' }; },
                async run(st, input, prompt) {
                    const v = evaluatePrompt('point', input, ctx);
                    if (!v.ok) return { error: v.error };
                    if (st.step === 0) { st.p1 = v.value; st.step = 1; return { st: st }; }
                    const len = dist(st.p1, v.value);
                    const ang = deg(Math.atan2(v.value.y - st.p1.y, v.value.x - st.p1.x));
                    st.done = true;
                    return { st: st, message: 'Длина: ' + fmt(len) + ' ' + (doc.units || 'мм') + ', угол: ' + fmt(ang) + '°' };
                }
            };
        }

        ZOOM(doc, ctx) {
            return {
                prompts: [() => 'Центр / [В]есь чертёж / [С]брос'],
                next() { return null; },
                async run(st, input, prompt, ctl) {
                    const w = String(input).trim().toLowerCase();
                    st.done = true;
                    if (w === 'в' || w === 'весь' || w === 'всё' || w === 'all' || w === '') {
                        if (ctl && ctl.zoomExtents) ctl.zoomExtents();
                        return { st: st, message: 'Показан весь чертёж' };
                    }
                    if (ctl && ctl.resetZoom) ctl.resetZoom();
                    return { st: st, message: 'Масштаб сброшен' };
                }
            };
        }
        PAN(doc, ctx) { return this.ZOOM(doc, ctx); }

        UNDO(doc, ctx) {
            return {
                prompts: [() => 'Отмена последнего действия'],
                next() { return null; },
                async run(st, input, prompt, ctl) {
                    st.done = true;
                    if (ctl && ctl.undo) ctl.undo();
                    return { st: st, message: 'Отменено' };
                }
            };
        }
        REDO(doc, ctx) { return this.UNDO(doc, ctx); }

        HELP(doc, ctx) {
            return {
                prompts: [() => 'Команды: L, PL, REC, C, A, T, DIM, M, CO, RO, SC, MI, OF, TR, EX, E, X, J, BR, ME, Z, U, REDO'],
                next() { return null; },
                async run(st) { st.done = true; return { st: st }; }
            };
        }

        execute(name, doc, ctx) {
            const fn = this[name];
            if (typeof fn !== 'function') return null;
            const res = fn.call(this, doc, ctx || {});
            if (res && typeof res.then === 'function') return null;
            return res;
        }

        run(name, doc, ctx) {
            const fn = this[name];
            if (typeof fn !== 'function') return Promise.resolve(null);
            return Promise.resolve(fn.call(this, doc, ctx || {}));
        }
    }

    /* ---------------- Вспомогательная геометрия команд ---------------- */

    function circumcenter(a, b, c) {
        const ax = a.x, ay = a.y, bx = b.x, by = b.y, cx = c.x, cy = c.y;
        const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
        if (Math.abs(d) < 1e-12) return null;
        const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
        const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
        return { x: ux, y: uy };
    }

    function offsetEntity(e, d, sidePoint) {
        const sp = asPts(sidePoint);
        if (e.type === 'line') {
            const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1];
            const len = Math.hypot(dx, dy);
            if (len < EPS) return null;
            const nx = -dy / len, ny = dx / len;
            const s = (sp[0] - e.a[0]) * nx + (sp[1] - e.a[1]) * ny >= 0 ? 1 : -1;
            const off = Math.abs(d) * s;
            return { id: uid(), type: 'line', layer: e.layer, a: [e.a[0] + nx * off, e.a[1] + ny * off], b: [e.b[0] + nx * off, e.b[1] + ny * off] };
        }
        if (e.type === 'circle') {
            const r = dist(e.c, sp) > e.r ? e.r + Math.abs(d) : Math.max(0.0001, e.r - Math.abs(d));
            return { id: uid(), type: 'circle', layer: e.layer, c: e.c.slice(), r: r };
        }
        if (e.type === 'arc') {
            const r = dist(e.c, sp) > e.r ? e.r + Math.abs(d) : Math.max(0.0001, e.r - Math.abs(d));
            return { id: uid(), type: 'arc', layer: e.layer, c: e.c.slice(), r: r, a1: e.a1, a2: e.a2, cw: e.cw, span: e.span };
        }
        const pls = entityPolylines(e, 0.25);
        const pl = pls[0];
        if (!pl || pl.length < 2) return null;
        const out = [];
        const closed = !!(e.closed || e.type === 'rect');
        const ring = closed ? pl.slice(0, -1) : pl;
        for (let i = 0; i < ring.length; i++) {
            const p = ring[i];
            let nx = 0, ny = 0;
            const prev = closed ? ring[(i - 1 + ring.length) % ring.length] : ring[i - 1];
            const next = closed ? ring[(i + 1) % ring.length] : ring[i + 1];
            if (prev) {
                const dx = p[0] - prev[0], dy = p[1] - prev[1];
                const len = Math.hypot(dx, dy) || 1;
                nx += -dy / len; ny += dx / len;
            }
            if (next) {
                const dx = next[0] - p[0], dy = next[1] - p[1];
                const len = Math.hypot(dx, dy) || 1;
                nx += -dy / len; ny += dx / len;
            }
            const nl = Math.hypot(nx, ny) || 1;
            nx /= nl; ny /= nl;
            const s = (sp[0] - p[0]) * nx + (sp[1] - p[1]) * ny >= 0 ? 1 : -1;
            out.push([p[0] + nx * Math.abs(d) * s, p[1] + ny * Math.abs(d) * s]);
        }
        if (closed) out.push(out[0].slice());
        return { id: uid(), type: 'polyline', layer: e.layer, points: out, closed: closed };
    }

    function trimAtPoint(doc, p) {
        const vs = doc.entities.filter(e => ['line', 'circle', 'arc', 'polyline', 'rect'].indexOf(e.type) >= 0);
        let target = null, td = Infinity;
        for (const e of vs) {
            const d = distPointEntity(p, e);
            if (d < td) { td = d; target = e; }
        }
        if (!target) return { error: 'Не найдено контуров для обрезки' };
        const others = doc.entities.filter(e => e.id !== target.id && ['line', 'circle', 'arc', 'polyline', 'rect'].indexOf(e.type) >= 0);
        if (target.type === 'line') {
            const hit = closestOnSegment(p, target.a, target.b);
            const cuts = [];
            for (const o of others) {
                for (const pl of entityPolylines(o, 0.1)) {
                    for (let i = 0; i < pl.length - 1; i++) {
                        const ix = lineIntersection(target.a, target.b, pl[i], pl[i + 1], false);
                        if (ix && ix.t > EPS && ix.t < 1 - EPS) cuts.push(ix.t);
                    }
                }
            }
            cuts.sort((a, b) => a - b);
            const t = hit.t;
            let lo = 0, hi = 1;
            for (const c of cuts) {
                if (c <= t) lo = Math.max(lo, c);
                else hi = Math.min(hi, c);
            }
            if (lo <= EPS && hi >= 1 - EPS) return { error: 'Нет пересечений для обрезки' };
            const a = target.a, b = target.b;
            doc.entities = doc.entities.filter(e => e.id !== target.id);
            if (lo > EPS) {
                doc.entities.push({ id: uid(), type: 'line', layer: target.layer, a: a.slice(), b: [a[0] + (b[0] - a[0]) * lo, a[1] + (b[1] - a[1]) * lo] });
            }
            if (hi < 1 - EPS) {
                doc.entities.push({ id: uid(), type: 'line', layer: target.layer, a: [a[0] + (b[0] - a[0]) * hi, a[1] + (b[1] - a[1]) * hi], b: b.slice() });
            }
            return { message: 'Линия обрезана' };
        }
        if (target.type === 'polyline' || target.type === 'rect') {
            const pl = target.type === 'rect' ? entityPolylines(target, 0.25)[0] : polylinePoints(target);
            let bi = 0, bd = Infinity;
            for (let i = 0; i < pl.length - 1; i++) {
                const q = closestOnSegment(p, pl[i], pl[i + 1]);
                const d = Math.hypot(p.x - q.x, p.y - q.y);
                if (d < bd) { bd = d; bi = i; }
            }
            const partA = pl.slice(0, bi + 1);
            const partB = pl.slice(bi + 1);
            doc.entities = doc.entities.filter(e => e.id !== target.id);
            if (partA.length >= 2) doc.entities.push({ id: uid(), type: 'polyline', layer: target.layer, points: partA, closed: false });
            if (partB.length >= 2) doc.entities.push({ id: uid(), type: 'polyline', layer: target.layer, points: partB, closed: false });
            return { message: 'Полилиния разбита' };
        }
        if (target.type === 'circle') {
            const ang = Math.atan2(p.y - target.c[1], p.x - target.c[0]);
            const probe = [target.c[0] + target.r * Math.cos(ang + 0.2), target.c[1] + target.r * Math.sin(ang + 0.2)];
            let best = Infinity;
            for (const o of others) {
                for (const pl of entityPolylines(o, 0.1)) {
                    for (let i = 0; i < pl.length - 1; i++) {
                        const d = distToSeg({ x: probe[0], y: probe[1] }, pl[i], pl[i + 1]);
                        if (d < best) best = d;
                    }
                }
            }
            if (best > Math.max(0.5, target.r * 0.05)) return { error: 'Нужна пересекающая линия' };
            doc.entities = doc.entities.filter(e => e.id !== target.id);
            const gap = 4 * Math.PI / 180;
            doc.entities.push({ id: uid(), type: 'arc', layer: target.layer, c: target.c.slice(), r: target.r, a1: ang + gap, a2: ang - gap, cw: true, span: TAU - 2 * gap });
            return { message: 'Окружность разрезана' };
        }
        if (target.type === 'arc') {
            const ang = Math.atan2(p.y - target.c[1], p.x - target.c[0]);
            const span = target.span === undefined ? arcSpan(target.a1, target.a2, target.cw) : target.span;
            const dir = target.cw ? -1 : 1;
            const local = dir > 0 ? normAngle(ang - target.a1) : normAngle(target.a1 - ang);
            if (local < 0.02 || local > span - 0.02) return { error: 'Точка обрезки вне дуги' };
            const gap = 0.02;
            doc.entities = doc.entities.filter(e => e.id !== target.id);
            const s1 = local - gap, s2 = span - local - gap;
            if (s1 > gap) doc.entities.push({ id: uid(), type: 'arc', layer: target.layer, c: target.c.slice(), r: target.r, a1: target.a1, a2: target.a1 + dir * s1, cw: target.cw, span: s1 });
            if (s2 > gap) doc.entities.push({ id: uid(), type: 'arc', layer: target.layer, c: target.c.slice(), r: target.r, a1: ang + dir * gap, a2: target.a2, cw: target.cw, span: s2 });
            return { message: 'Дуга обрезана' };
        }
        return { error: 'Операция не поддерживается для этого объекта' };
    }

    function extendAtPoint(doc, p) {
        const lines = doc.entities.filter(e => e.type === 'line');
        let target = null, td = Infinity;
        for (const e of lines) {
            const d = distPointEntity(p, e);
            if (d < td) { td = d; target = e; }
        }
        if (!target) return { error: 'Нет линий для удлинения' };
        const others = doc.entities.filter(e => e.id !== target.id && ['line', 'polyline', 'rect'].indexOf(e.type) >= 0);
        const nearA = dist(p, target.a) < dist(p, target.b);
        let bestT = null, bestP = null, bestLen = Infinity;
        for (const o of others) {
            for (const pl of entityPolylines(o, 0.15)) {
                for (let i = 0; i < pl.length - 1; i++) {
                    const ix = lineIntersection(target.a, target.b, pl[i], pl[i + 1], true);
                    if (!ix) continue;
                    if (nearA && ix.t >= -EPS) continue;
                    if (!nearA && ix.t <= 1 + EPS) continue;
                    const far = nearA ? -ix.t : ix.t;
                    if (far < bestLen) { bestLen = far; bestP = [ix.x, ix.y]; bestT = ix.t; }
                }
            }
        }
        if (!bestP) return { error: 'Нет линии, до которой можно удлинить' };
        if (nearA) target.a = bestP; else target.b = bestP;
        return { message: 'Линия удлинена' };
    }

    function joinLines(lines) {
        const chains = [];
        const used = new Array(lines.length).fill(false);
        for (let i = 0; i < lines.length; i++) {
            if (used[i]) continue;
            used[i] = true;
            let pts = [lines[i].a.slice(), lines[i].b.slice()];
            let changed = true;
            while (changed) {
                changed = false;
                for (let j = 0; j < lines.length; j++) {
                    if (used[j]) continue;
                    const l = lines[j];
                    const ends = [pts[0], pts[pts.length - 1]];
                    for (const [a, b] of [[l.a, l.b], [l.b, l.a]]) {
                        let done = false;
                        for (let k = 0; k < 2; k++) {
                            if (dist(ends[k], a) < 1e-6) {
                                if (k === 0) pts.unshift(b.slice()); else pts.push(b.slice());
                                used[j] = true; changed = true; done = true; break;
                            }
                        }
                        if (done) break;
                    }
                    if (changed) break;
                }
            }
            chains.push({ id: uid(), type: 'polyline', layer: lines[i].layer, points: pts, closed: pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-6 });
        }
        return chains;
    }

    function breakAtPoint(doc, p) {
        const vs = doc.entities.filter(e => ['line', 'polyline'].indexOf(e.type) >= 0);
        let target = null, td = Infinity;
        for (const e of vs) {
            const d = distPointEntity(p, e);
            if (d < td) { td = d; target = e; }
        }
        if (!target) return { error: 'Нет линии или полилинии рядом' };
        if (target.type === 'line') {
            const q = closestOnSegment(p, target.a, target.b);
            if (q.t < 1e-4 || q.t > 1 - 1e-4) return { error: 'Точка разрыва в конце линии' };
            const a = target.a.slice(), b = target.b.slice();
            doc.entities = doc.entities.filter(e => e.id !== target.id);
            doc.entities.push({ id: uid(), type: 'line', layer: target.layer, a: a, b: [q.x, q.y] });
            doc.entities.push({ id: uid(), type: 'line', layer: target.layer, a: [q.x, q.y], b: b });
            return { message: 'Линия разорвана' };
        }
        const pl = polylinePoints(target);
        let bi = 0, bd = Infinity;
        for (let i = 0; i < pl.length - 1; i++) {
            const q = closestOnSegment(p, pl[i], pl[i + 1]);
            const d = Math.hypot(p.x - q.x, p.y - q.y);
            if (d < bd) { bd = d; bi = i; }
        }
        const q = closestOnSegment(p, pl[bi], pl[bi + 1]);
        const partA = pl.slice(0, bi + 1).concat([[q.x, q.y]]);
        const partB = [[q.x, q.y]].concat(pl.slice(bi + 1));
        doc.entities = doc.entities.filter(e => e.id !== target.id);
        doc.entities.push({ id: uid(), type: 'polyline', layer: target.layer, points: partA, closed: false });
        doc.entities.push({ id: uid(), type: 'polyline', layer: target.layer, points: partB, closed: false });
        return { message: 'Полилиния разорвана' };
    }

    /* ---------------- DXF ---------------- */

    function dxfPair(code, value) {
        return String(code).padStart(3, ' ') + '\r\n' + String(value) + '\r\n';
    }

    function exportDXF(doc) {
        let s = '';
        s += dxfPair(0, 'SECTION') + dxfPair(2, 'HEADER');
        s += dxfPair(9, '$ACADVER') + dxfPair(1, 'AC1015');
        s += dxfPair(9, '$INSBASE') + dxfPair(10, 0) + dxfPair(20, 0) + dxfPair(30, 0);
        s += dxfPair(0, 'ENDSEC');
        s += dxfPair(0, 'SECTION') + dxfPair(2, 'TABLES');
        s += dxfPair(0, 'TABLE') + dxfPair(2, 'LAYER') + dxfPair(70, doc.layers.length);
        for (const l of doc.layers) {
            s += dxfPair(0, 'LAYER') + dxfPair(2, l.name) + dxfPair(70, 0) + dxfPair(62, colorToACI(l.color)) + dxfPair(6, 'CONTINUOUS');
        }
        s += dxfPair(0, 'ENDTAB');
        s += dxfPair(0, 'TABLE') + dxfPair(2, 'LTYPE') + dxfPair(70, 1);
        s += dxfPair(0, 'LTYPE') + dxfPair(2, 'CONTINUOUS') + dxfPair(70, 0) + dxfPair(3, 'Solid line') + dxfPair(72, 65) + dxfPair(73, 0) + dxfPair(40, 0);
        s += dxfPair(0, 'ENDTAB');
        s += dxfPair(0, 'ENDSEC');
        s += dxfPair(0, 'SECTION') + dxfPair(2, 'ENTITIES');
        for (const e of doc.entities) s += dxfEntity(e);
        s += dxfPair(0, 'ENDSEC');
        s += dxfPair(0, 'EOF');
        return s;
    }

    function dxfEntity(e) {
        let s = '';
        if (e.type === 'line') {
            s += dxfPair(0, 'LINE') + dxfPair(8, e.layer);
            s += dxfPair(10, round6(e.a[0])) + dxfPair(20, round6(e.a[1])) + dxfPair(30, 0);
            s += dxfPair(11, round6(e.b[0])) + dxfPair(21, round6(e.b[1])) + dxfPair(31, 0);
        } else if (e.type === 'polyline') {
            const pts = polylinePoints(e);
            s += dxfPair(0, 'POLYLINE') + dxfPair(8, e.layer) + dxfPair(66, 1) + dxfPair(70, e.closed ? 1 : 0);
            for (const p of pts) {
                s += dxfPair(0, 'VERTEX') + dxfPair(8, e.layer) + dxfPair(10, round6(p[0])) + dxfPair(20, round6(p[1])) + dxfPair(30, 0);
            }
            s += dxfPair(0, 'SEQEND');
        } else if (e.type === 'circle') {
            s += dxfPair(0, 'CIRCLE') + dxfPair(8, e.layer) + dxfPair(10, round6(e.c[0])) + dxfPair(20, round6(e.c[1])) + dxfPair(30, 0) + dxfPair(40, round6(e.r));
        } else if (e.type === 'arc') {
            const a1 = e.cw ? e.a2 : e.a1;
            const a2 = e.cw ? e.a1 : e.a2;
            s += dxfPair(0, 'ARC') + dxfPair(8, e.layer) + dxfPair(10, round6(e.c[0])) + dxfPair(20, round6(e.c[1])) + dxfPair(30, 0) + dxfPair(40, round6(e.r));
            s += dxfPair(50, round6(deg(normAngle(a1)))) + dxfPair(51, round6(deg(normAngle(a2))));
        } else if (e.type === 'rect') {
            const pts = entityPolylines(e, 0.5)[0];
            s += dxfEntity({ layer: e.layer, type: 'polyline', points: pts.slice(0, -1), closed: true });
        } else if (e.type === 'text') {
            s += dxfPair(0, 'TEXT') + dxfPair(8, e.layer) + dxfPair(10, round6(e.x)) + dxfPair(20, round6(e.y)) + dxfPair(30, 0);
            s += dxfPair(40, round6(e.height)) + dxfPair(1, e.text);
            if (e.rotation) s += dxfPair(50, round6(e.rotation));
            if (e.align === 'center' || e.align === 'right') {
                s += dxfPair(72, e.align === 'center' ? 1 : 2) + dxfPair(11, round6(e.x)) + dxfPair(21, round6(e.y)) + dxfPair(31, 0);
            }
        } else if (e.type === 'dim') {
            const g = dimGeometry(e);
            s += dxfEntity({ type: 'line', layer: e.layer, a: g.dim[0], b: g.dim[1] });
            s += dxfEntity({ type: 'line', layer: e.layer, a: g.witnessA[0], b: g.witnessA[1] });
            s += dxfEntity({ type: 'line', layer: e.layer, a: g.witnessB[0], b: g.witnessB[1] });
            const ang = Math.atan2(g.dir[1], g.dir[0]) * 180 / Math.PI;
            s += dxfEntity({ type: 'text', layer: e.layer, x: g.mid[0], y: g.mid[1] + e.height * 0.35, text: g.label, height: e.height, rotation: ang, align: 'center' });
        }
        return s;
    }

    function colorToACI(hex) {
        if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) return 7;
        const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max - min < 24) return 7;
        let h = 0;
        if (max === r) h = ((g - b) / (max - min) + (g < b ? 6 : 0)) * 60;
        else if (max === g) h = ((b - r) / (max - min) + 2) * 60;
        else h = ((r - g) / (max - min) + 4) * 60;
        h = ((h % 360) + 360) % 360;
        if (h < 15 || h >= 345) return 10;
        if (h < 45) return 30;
        if (h < 75) return 50;
        if (h < 150) return 90;
        if (h < 195) return 130;
        if (h < 255) return 150;
        if (h < 285) return 190;
        return 210;
    }

    function loadDoc(doc) {
        return sanitizeDoc(doc);
    }

    function saveDoc(doc) {
        return JSON.stringify(doc, null, 2);
    }

    function segmentsOf(entities) {
        const segs = [];
        for (const e of entities) {
            if (e.type === 'text' || e.type === 'dim') continue;
            for (const line of entityPolylines(e, 0.5)) {
                for (let i = 0; i < line.length - 1; i++) segs.push({ a: line[i], b: line[i + 1] });
            }
        }
        return segs.filter(s => dist(s.a, s.b) > EPS);
    }

    function detectPreset(entities, units) {
        if (!entities || !entities.length) return null;
        const segs = segmentsOf(entities);
        if (!segs.length) return null;
        const lens = segs.map(s => dist(s.a, s.b));
        const maxLen = Math.max.apply(null, lens);
        const angleSet = new Set();
        for (const s of segs) {
            let a = deg(Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0])) % 180;
            if (a < 0) a += 180;
            if (a >= 179.999) a = 0;
            angleSet.add(Math.round(a));
        }
        const angles = Array.from(angleSet);
        const orthogonal = angles.length > 0 && angles.every(a => a < 0.5 || a > 179.5 || Math.abs(a - 90) < 0.5);
        const parallel = angles.length <= 2;
        const closed = countClosed(entities);
        return {
            title: orthogonal ? 'ортогональная заготовка' : 'контур с наклонными линиями',
            lines: [
                ['ортогональ', orthogonal ? 'да' : 'нет'],
                ['параллельно/перп', parallel ? 'да' : 'нет'],
                ['замкнутых контуров', String(closed)],
                ['главная сторона', fmt(maxLen, 1)]
            ],
            steps: [
                'Проверить линейные размеры: главная сторона ' + fmt(maxLen, 1) + ' ' + (units || 'мм') + '.',
                'Добавить размеры на чертеже командой DIM.',
                'Проверить линии слоя «0» и перенести их в нужный слой.'
            ]
        };
    }

    function countClosed(entities) {
        const segs = segmentsOf(entities);
        const n = entities.length;
        let closed = 0;
        for (const e of entities) {
            if ((e.type === 'polyline' || e.type === 'rect') && e.closed !== false) closed++;
            else if (e.type === 'circle') closed++;
        }
        return Math.max(closed, 0) + (segs.length === 0 ? 0 : 0);
    }

    const api = {
        EPS: EPS, TAU: TAU,
        uid: uid, num: num, clamp: clamp, normAngle: normAngle, deg: deg, rad: rad,
        fmt: fmt, round6: round6, asPts: asPts, asPt: asPt, dist: dist, midpoint: midpoint,
        closestOnSegment: closestOnSegment, lineIntersection: lineIntersection,
        arcSpan: arcSpan, arcToPolyline: arcToPolyline, circleToPolyline: circleToPolyline,
        polylinePoints: polylinePoints, entityPolylines: entityPolylines,
        dimGeometry: dimGeometry, distPointEntity: distPointEntity, distToSeg: distToSeg,
        entityBBox: entityBBox, docBBox: docBBox,
        translateEntity: translateEntity, rotateEntity: rotateEntity, scaleEntity: scaleEntity,
        mirrorEntity: mirrorEntity, explodeEntity: explodeEntity,
        offsetEntity: offsetEntity, trimAtPoint: trimAtPoint, extendAtPoint: extendAtPoint,
        breakAtPoint: breakAtPoint, joinLines: joinLines, circumcenter: circumcenter,
        defaultLayers: defaultLayers, newDoc: newDoc, sanitizeDoc: sanitizeDoc,
        sanitizeEntity: sanitizeEntity, loadDoc: loadDoc, saveDoc: saveDoc,
        exportDXF: exportDXF, colorToACI: colorToACI,
        detectPreset: detectPreset,
        evaluatePrompt: evaluatePrompt, parseUserPoint: parseUserPoint,
        CadCommands: CadCommands,
        lcm: lcm, gcd: gcd, primeFactors: primeFactors
    };

    root.GeoDraft = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
