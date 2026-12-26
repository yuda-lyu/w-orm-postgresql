import assert from 'assert/strict'
import { fakeOf, build } from './tools/fakePg.mjs'


//規則帳本 R4(useCache之快取不得留下早於已完成寫入之值; 假驅動加記憶體內之資料表, 語句之回應可扣住, 不連線、不需docker):
//  G1 讀取進行中, 同一實例之另一呼叫完成寫入: 該讀取之結果不進快取, 其後之讀取重新查詢而得新值
//  G2 逐筆之事件(save之insert與error, del之error)內之讀取看得到先前已寫入或已刪除之各筆; 整批之事件(change, 及回覆遺失時之error)內之讀取看得到該次之結果
//  G3 對照: 無寫入時快取照常生效; 寫入先開始而讀取於其間完成者, 其值於寫入完成時被清除
//  G4 快取內容與呼叫端互相隔離: 改寫取得之結果(不論來自資料庫或快取), 其後之讀取仍得原值


//mkDb, 記憶體內之資料表(id -> v)與可扣住回應之假驅動: 語句於收到時即依當時之資料算定結果(同資料庫之快照), 被扣住者只延後送回
let mkDb = (init, s = {}) => {
    let rows = new Map(Object.entries(init))
    let hold = null
    let exec = (text, values) => {
        if (/^select/i.test(text)) {
            let ks = /where/i.test(text) ? [values[0]].filter((k) => rows.has(k)) : [...rows.keys()]
            return { rows: ks.map((k) => ({ id: k, v: rows.get(k) })), rowCount: ks.length }
        }
        if (/^insert/i.test(text)) {
            //本檔之資料恆為{ id, v }兩欄
            let out = []
            for (let i = 0; i < values.length; i += 2) {
                let has = rows.has(values[i])
                if (!has || /RETURNING/.test(text)) {
                    rows.set(values[i], values[i + 1])
                    out.push({ inserted: !has })
                }
            }
            return { rows: /RETURNING/.test(text) ? out : [], rowCount: out.length }
        }
        if (/^update/i.test(text)) {
            rows.set(values[1], values[0])
            return { rows: [{ modified: true }], rowCount: 1 }
        }
        if (/^delete/i.test(text)) {
            let ks = /where/i.test(text) ? [values[0]].filter((k) => rows.has(k)) : [...rows.keys()]
            ks.forEach((k) => rows.delete(k))
            return { rows: [], rowCount: ks.length }
        }
        return undefined
    }
    let F = fakeOf({
        query: (text, q) => {
            if (s.fail && s.fail(text, q.values)) {
                return { throws: new Error('refused') }
            }
            let r = exec(text, q.values)
            if (s.lost && s.lost(text)) {
                return { throws: new Error('lost') } //資料庫已執行而回覆遺失
            }
            if (hold !== null && hold.re.test(text)) {
                let h = hold
                hold = null
                h.arrive()
                return h.gate.then(() => r || { rows: [], rowCount: 0 })
            }
            return r
        },
    })
    return {
        F,
        list: () => [...rows].map(([id, v]) => ({ id, v })),
        one: (id) => (rows.has(id) ? { id, v: rows.get(id) } : null),
        nSel: () => F.calls.filter((t) => /^select/i.test(t)).length,

        //holdNext, 扣住下一個符合re之語句之回應: arrived於該語句抵達(結果已算定)時完成, release()放行
        holdNext: (re) => {
            let h = { re }
            let arrived = new Promise((resolve) => {
                h.arrive = resolve
            })
            h.gate = new Promise((resolve) => {
                h.release = resolve
            })
            hold = h
            return { arrived, release: h.release }
        },
    }
}

let READS = {
    select: [(w) => w.select(), (db) => db.list()],
    selectByPk: [(w) => w.selectByPk('a'), (db) => db.one('a')],
}

let WRITES = {
    save: (w) => w.save({ id: 'a', v: 1 }),
    insert: (w) => w.insert({ id: 'c', v: 1 }),
    insertBulk: (w) => w.insertBulk({ id: 'c', v: 1 }),
    del: (w) => w.del({ id: 'a' }),
    delAll: (w) => w.delAll(),
    createTable: (w) => w.createTable('tdiag', 'id', { id: 'a', v: 1 }),
}


describe('R4 G1 a write that completes while a read is in progress: the result of that read is not cached', function() {

    for (let r1 of Object.keys(READS)) {
        for (let wr of Object.keys(WRITES)) {
            it(`${r1} in progress, ${wr} completes: the next ${r1} asks the database again and gets the current value, which is then cached`, async function() {
                let [read, want] = READS[r1]
                let db = mkDb({ a: 0, b: 0 })
                let w = build(db.F, { useCache: true })
                let old = want(db)
                let h = db.holdNext(/^select/i)
                let p = read(w)
                await h.arrived
                await WRITES[wr](w)
                h.release()
                assert.deepEqual(await p, old, 'the read itself keeps the value it saw')
                let n = db.nSel()
                assert.deepEqual(await read(w), want(db))
                assert.equal(db.nSel(), n + 1, 'the result of the race must not be in the cache')
                assert.deepEqual(await read(w), want(db))
                assert.equal(db.nSel(), n + 1, 'the new result is cached')
            })
        }
    }

    it('select in progress, save completes: selectByPk gets the new value too', async function() {
        let db = mkDb({ a: 0 })
        let w = build(db.F, { useCache: true })
        let h = db.holdNext(/^select/i)
        let ps = [w.select({ id: 'a' })]
        await h.arrived
        await w.save({ id: 'a', v: 1 })
        h.release()
        assert.deepEqual(await ps[0], [{ id: 'a', v: 0 }])
        assert.deepEqual(await w.selectByPk('a'), { id: 'a', v: 1 })
        assert.deepEqual(await w.select({ id: 'a' }), [{ id: 'a', v: 1 }])
    })

})


describe('R4 G2 a read inside the event of a row sees the rows written so far', function() {

    //readIn, 於各事件內讀取全表, 依事件序回傳[事件, 讀得之id與v]
    let readIn = async (db, run) => {
        let w = build(db.F, { useCache: true })
        await w.select() //先令快取有值
        let ps = []
        let on = (tag) => (m) => ps.push(w.select().then((rs) => [`${tag}:${m}`, rs.map((r) => `${r.id}${r.v}`).join()]))
        w.on('change', on('change'))
        w.on('error', on('error'))
        await run(w)
        return Promise.all(ps)
    }

    it('save: the insert event of each row', async function() {
        let db = mkDb({ a: 0 })
        assert.deepEqual(await readIn(db, (w) => w.save([{ id: 'b', v: 1 }, { id: 'c', v: 2 }])), [
            ['change:insert', 'a0,b1'],
            ['change:insert', 'a0,b1,c2'],
            ['change:save', 'a0,b1,c2'],
        ])
    })

    it('save: the error event of a refused row, after a row that was updated (no event of its own)', async function() {
        for (let option of [{}, { autoInsert: false }]) {
            let db = mkDb({ a: 0, b: 0 }, { fail: (t, vs) => /^(insert|update)/i.test(t) && vs.includes('b') })
            assert.deepEqual(await readIn(db, (w) => w.save([{ id: 'a', v: 9 }, { id: 'b', v: 9 }], option)), [
                ['error:save', 'a9,b0'],
                ['change:save', 'a9,b0'],
            ])
        }
    })

    it('del: the error event of a refused row, after a row that was deleted', async function() {
        let db = mkDb({ a: 0, b: 0 }, { fail: (t, vs) => /^delete/i.test(t) && vs.includes('b') })
        assert.deepEqual(await readIn(db, (w) => w.del([{ id: 'a' }, { id: 'b' }])), [
            ['error:del', 'b0'],
            ['change:del', 'b0'],
        ])
    })

    //該筆之語句已執行而回覆遺失: 呼叫前之快取仍含舊值, 須於發出該筆之error事件之前清除
    for (let [wr, re, rows] of [
        ['save', /^(insert|update)/i, 'a1,b0'],
        ['del', /^delete/i, 'b0'],
    ]) {
        it(`${wr}: the server did the work but the answer is lost: a read inside the error event of the row sees the row as it is now`, async function() {
            let db = mkDb({ a: 0, b: 0 }, { lost: (t) => re.test(t) })
            assert.deepEqual(await readIn(db, WRITES[wr]), [
                [`error:${wr}`, rows],
                [`change:${wr}`, rows],
            ])
        })
    }

    //整批之事件: 快取先清除才發事件
    let AFTER = { save: 'a1,b0', insert: 'a0,b0,c1', insertBulk: 'a0,b0,c1', del: 'b0', delAll: '' }
    for (let [wr, rows] of Object.entries(AFTER)) {
        it(`${wr}: a read inside the change event of the call sees the result of the call`, async function() {
            let db = mkDb({ a: 0, b: 0 })
            assert.deepEqual(await readIn(db, WRITES[wr]), [[`change:${wr}`, rows]])
        })
    }

    for (let [wr, re, rows] of [
        ['insert', /^commit/i, 'a0,b0,c1'],
        ['insertBulk', /^commit/i, 'a0,b0,c1'],
        ['delAll', /^delete/i, ''],
        ['createTable', /^create/i, 'a0,b0'],
    ]) {
        it(`${wr}: the server did the work but the answer is lost: a read inside the error event asks the database again`, async function() {
            let db = mkDb({ a: 0, b: 0 }, { lost: (t) => re.test(t) })
            assert.deepEqual(await readIn(db, (w) => WRITES[wr](w).catch(() => {})), [[`error:${wr}`, rows]])
            assert.equal(db.nSel(), 2)
        })
    }

})


describe('R4 G3 without a write in between the cache works as before', function() {

    for (let r1 of Object.keys(READS)) {
        it(`${r1} twice: the second sends no statement; two at the same time are cached as well`, async function() {
            let [read, want] = READS[r1]
            let db = mkDb({ a: 0, b: 0 })
            let w = build(db.F, { useCache: true })
            assert.deepEqual(await read(w), want(db))
            assert.deepEqual(await read(w), want(db))
            assert.equal(db.nSel(), 1)

            let db2 = mkDb({ a: 0, b: 0 })
            let w2 = build(db2.F, { useCache: true })
            await Promise.all([read(w2), read(w2)])
            let n = db2.nSel()
            await read(w2)
            assert.equal(db2.nSel(), n)
        })
    }

    it('the cached result belongs to its condition and its order: only the same pair is answered from the cache', async function() {
        let db = mkDb({ a: 0, b: 1 })
        let w = build(db.F, { useCache: true })
        let n = async (find, order) => {
            let k = db.nSel()
            await w.select(find, order)
            return db.nSel() - k
        }
        assert.equal(await n({ id: 'a' }, { v: 'desc' }), 1)
        assert.equal(await n({ id: 'a' }, { v: 'desc' }), 0)
        assert.equal(await n({ id: 'a' }, { v: 'asc' }), 1)
        assert.equal(await n({ id: 'a' }), 1)
        assert.equal(await n({ id: 'b' }, { v: 'desc' }), 1)
        assert.equal(await n({}, { v: 'desc' }), 1)
        //各組之結果仍各自在快取內
        assert.equal(await n({ id: 'a' }, { v: 'desc' }), 0)
        assert.equal(await n({ id: 'b' }, { v: 'desc' }), 0)
        assert.deepEqual(await w.select({ id: 'b' }, { v: 'desc' }), [{ id: 'b', v: 1 }])
    })

    it('a write that started first, a read that completes while it runs: the cached old value is removed when the write completes', async function() {
        let db = mkDb({ a: 0 })
        let w = build(db.F, { useCache: true })
        let h = db.holdNext(/^insert/i)
        let old = await w.select()
        let p = w.insert({ id: 'c', v: 1 })
        await h.arrived
        await w.select()
        h.release()
        await p
        assert.deepEqual(old, [{ id: 'a', v: 0 }])
        assert.deepEqual(await w.select(), [{ id: 'a', v: 0 }, { id: 'c', v: 1 }])
    })

    //隔離: 放入快取與自快取取出皆為複本. 第一次之結果來自資料庫, 其後來自快取; 各次取得後連同巢狀之值一併改寫
    for (let r1 of Object.keys(READS)) {
        it(`G4 ${r1}: changing the result it returned, first read or cached, does not change what later reads return`, async function() {
            let read = READS[r1][0]
            let want = () => (r1 === 'select' ? [{ id: 'a', v: { n: 0 } }, { id: 'b', v: { n: 1 } }] : { id: 'a', v: { n: 0 } })
            let db = mkDb({ a: { n: 0 }, b: { n: 1 } })
            let w = build(db.F, { useCache: true })
            for (let i = 0; i < 3; i++) {
                let r = await read(w)
                assert.deepEqual(r, want(), `read ${i + 1}`)
                let row = r1 === 'select' ? r[0] : r
                row.v.n = 99
                row.id = 'changed'
                if (r1 === 'select') {
                    r.length = 1
                }
            }
            assert.equal(db.nSel(), 1, 'only the first read asked the database')
        })
    }

    it('without useCache every read asks the database', async function() {
        let db = mkDb({ a: 0 })
        let w = build(db.F)
        await w.select()
        await w.select()
        assert.equal(db.nSel(), 2)
    })

})
