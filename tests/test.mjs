import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const corePath = path.join(__dirname, '..', 'core.js');
const src = fs.readFileSync(corePath, 'utf8');
const sandbox = { console, Math, Date, JSON, Number, String, Array, Object, Set, Map, parseFloat, parseInt };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'core.js' });
const D = sandbox.GeoDraft;

let passed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  ok  ' + name);
    } catch (e) {
        console.error('  FAIL ' + name + ': ' + (e && e.stack || e));
        process.exitCode = 1;
    }
}

async function run(cmdName, inputs, doc, objects) {
    const cmds = new D.CadCommands();
    const cmd = cmds[cmdName](doc, { doc, objects: objects || doc.entities.map(e => ({ id: e.id, enti: e })) });
    if (!cmd) throw new Error('нет команды ' + cmdName);
    const st = { step: 0 };
    let pi = 0;
    let last = null;
    const ctl = { zoomExtents() {}, resetZoom() {}, undo() {}, redo() {} };
    for (const input of inputs) {
        if (st.done) break;
        const pr = typeof cmd.prompts[pi] === 'function' ? cmd.prompts[pi](pi, ctl) : cmd.prompts[pi];
        const res = await cmd.run(st, input, pr, ctl);
        if (res && res.error) throw new Error('ошибка команды: ' + res.error);
        last = res;
        pi = (pi + 1) % Math.max(1, cmd.prompts.length);
    }
    if (cmd.finalize) {
        const f = cmd.finalize(st);
        if (f && f.message) last = f;
    }
    return { doc, st, last };
}

console.log('GeoDraft core tests');

test('простые формы', () => {
    assert.strictEqual(D.arcSpan(0, Math.PI / 2, false), Math.PI / 2);
    assert.ok(Math.abs(D.arcSpan(0, Math.PI / 2, true) - 3 * Math.PI / 2) < 1e-9);
    const sq = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    assert.strictEqual(sq.length, 5);
});

test('DXF экспорт', () => {
    const doc = D.newDoc();
    doc.entities.push({ id: '1', type: 'line', layer: '0', a: [0, 0], b: [100, 0] });
    doc.entities.push({ id: '2', type: 'circle', layer: 'Стены', c: [50, 50], r: 20 });
    doc.entities.push({ id: '3', type: 'text', layer: 'Размеры', x: 10, y: 10, text: 'Привет', height: 2.5, rotation: 0, align: 'left' });
    const dxf = D.exportDXF(doc);
    assert.ok(dxf.includes('SECTION'));
    assert.ok(dxf.includes('ENTITIES'));
    assert.ok(dxf.includes('LINE'));
    assert.ok(dxf.includes('CIRCLE'));
    assert.ok(dxf.includes('TEXT'));
    assert.ok(dxf.trim().endsWith('EOF'));
});

test('LINE создаёт линию', () => {
    const doc = D.newDoc();
    const p = run('LINE', ['0,0', '10,0', '10,10']);
    return p.then(r => {
        assert.strictEqual(r.doc.entities.length, 2);
        assert.ok(Math.abs(D.dist(r.doc.entities[1].a, r.doc.entities[1].b) - 10) < 1e-9);
    });
});

test('POLYLINE создаёт сегменты и закрывается', () => {
    const doc = D.newDoc();
    return run('PLINE', ['0,0', '10,0', '10,10', 'з'], doc).then(r => {
        assert.ok(r.doc.entities.length >= 2);
    });
});

test('RECTANG и CIRCLE', () => {
    const doc = D.newDoc();
    return run('RECTANG', ['0,0', '20,10'], doc).then(() => run('CIRCLE', ['5,5', '3'], doc)).then(() => {
        assert.strictEqual(doc.entities.filter(e => e.type === 'rect').length, 1);
        assert.strictEqual(doc.entities.filter(e => e.type === 'circle').length, 1);
        assert.strictEqual(doc.entities.find(e => e.type === 'circle').r, 3);
    });
});

test('ARC строит окружность через 3 точки', () => {
    const doc = D.newDoc();
    return run('ARC', ['0,0', '10,0', '5,5'], doc).then(() => {
        const arc = doc.entities.find(e => e.type === 'arc');
        assert.ok(arc);
        assert.ok(Math.abs(arc.c[0] - 5) < 0.2);
    });
});

test('TEXT и DIMLINEAR', () => {
    const doc = D.newDoc();
    return run('TEXT', ['1,1', '2.5', 'Привет'], doc).then(() => run('DIMLINEAR', ['0,0', '10,0', '5'], doc)).then(() => {
        assert.ok(doc.entities.some(e => e.type === 'text' && e.text === 'Привет'));
        const dim = doc.entities.find(e => e.type === 'dim');
        assert.ok(dim);
        assert.ok(D.dimGeometry(dim).value > 9.9 && D.dimGeometry(dim).value < 10.1);
    });
});

test('MOVE', () => {
    const doc = D.newDoc();
    return run('LINE', ['0,0', '10,0'], doc).then(() => run('MOVE', ['0,0', '5,5'], doc)).then(() => {
        assert.deepStrictEqual(doc.entities[0].a, [5, 5]);
        assert.deepStrictEqual(doc.entities[0].b, [15, 5]);
    });
});

test('COPY', () => {
    const doc = D.newDoc();
    return run('LINE', ['0,0', '10,0'], doc).then(() => run('COPY', ['0,0', '0,10'], doc)).then(() => {
        assert.strictEqual(doc.entities.length, 2);
        assert.deepStrictEqual(doc.entities[1].a, [0, 10]);
    });
});

test('ROTATE', () => {
    const doc = D.newDoc();
    return run('LINE', ['0,0', '10,0'], doc).then(() => run('ROTATE', ['0,0', '90'], doc)).then(() => {
        assert.ok(Math.abs(doc.entities[0].b[0]) < 1e-9);
        assert.ok(Math.abs(doc.entities[0].b[1] - 10) < 1e-9);
    });
});

test('SCALE', () => {
    const doc = D.newDoc();
    return run('LINE', ['0,0', '10,0'], doc).then(() => run('SCALE', ['0,0', '2'], doc)).then(() => {
        assert.ok(Math.abs(doc.entities[0].b[0] - 20) < 1e-9);
    });
});

test('MIRROR', () => {
    const doc = D.newDoc();
    return run('LINE', ['0,0', '10,0'], doc).then(() => run('MIRROR', ['0,0', '0,10'], doc)).then(() => {
        assert.ok(Math.abs(doc.entities[0].a[0]) < 1e-9);
        assert.ok(Math.abs(doc.entities[0].b[0] + 10) < 1e-9);
    });
});

test('OFFSET линии', () => {
    const doc = D.newDoc();
    return run('LINE', ['0,0', '10,0'], doc).then(() => run('OFFSET', ['2', '5,5'], doc)).then(() => {
        assert.strictEqual(doc.entities.length, 2);
        assert.ok(Math.abs(doc.entities[1].a[1] - 2) < 1e-9);
    });
});

test('TRIM и EXTEND', () => {
    const doc = D.newDoc();
    return run('LINE', ['0,0', '10,0'], doc).then(() => run('LINE', ['5,-5', '5,5'], doc)).then(() => {
        const res = D.trimAtPoint(doc, { x: 7, y: 0 });
        assert.ok(!res.error, res.error);
        assert.strictEqual(doc.entities.filter(e => e.type === 'line').length, 3);
    }).then(() => {
        const doc2 = D.newDoc();
        doc2.entities.push({ id: 'a', type: 'line', layer: '0', a: [0, 0], b: [4, 0] });
        doc2.entities.push({ id: 'b', type: 'line', layer: '0', a: [10, -5], b: [10, 5] });
        const r = D.extendAtPoint(doc2, { x: 3, y: 0 });
        assert.ok(!r.error, r.error);
        assert.ok(Math.abs(doc2.entities[0].b[0] - 10) < 1e-9);
    });
});

test('EXPLODE и JOIN', () => {
    const doc = D.newDoc();
    return run('RECTANG', ['0,0', '10,5'], doc).then(() => {
        const rect = doc.entities[0];
        const parts = D.explodeEntity(rect);
        assert.strictEqual(parts.length, 4);
        const chain = D.joinLines(parts);
        assert.strictEqual(chain.length, 1);
        assert.strictEqual(chain[0].points.length, 5);
    });
});

test('настройки документа и санитизация', () => {
    const d = D.sanitizeDoc({ layers: [{ name: 'X', color: '#ff0000' }], entities: [{ type: 'line', a: [0, 0], b: [1, 1], layer: 'X' }, { type: 'bad' }] });
    assert.ok(d.layers.some(l => l.name === '0'));
    assert.ok(d.entities.length === 1);
    const saved = D.saveDoc(d);
    assert.ok(saved.includes('"entities"'));
});

setTimeout(() => {
    if (process.exitCode === 0) console.log('\nВсе тесты пройдены: ' + passed);
}, 50);
