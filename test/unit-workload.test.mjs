import assert from 'assert/strict'
import fakeTable from './tools/fakeTable.mjs'
import { fakeOf, build, runOp } from './tools/fakePg.mjs'


//rulebook R4: 一個實例之快取至多100組, 逾者移除最早放入者
//rulebook R34: save之欄型別查找次數與欄數成正比; insert、insertBulk之分批以列數乘欄名聯集之數不逾65535逐列累計
//  以假pg.Client(test/tools/fakePg.mjs), 不需docker


describe('unit-workload', function() {


    describe('R4: the cache of select holds at most 100 results', function() {

        //mk, 每次查詢回傳帶流水號之列, 供分辨是否取自快取
        let mk = () => {
            let n = 0
            let Fake = fakeOf({ query: (t) => t.startsWith('select') ? { rows: [{ id: 'a', n: ++n }], fields: [], rowCount: 1 } : undefined })
            return { w: build(Fake, { useCache: true }), nQuery: () => n }
        }

        it('100 different conditions are all kept, the 101st removes the oldest one only', async function() {
            let { w, nQuery } = mk()
            for (let i = 0; i < 100; i++) {
                await w.select({ id: `k${i}` })
            }
            for (let i = 0; i < 100; i++) {
                assert.equal((await w.select({ id: `k${i}` }))[0].n, i + 1)
            }
            assert.equal(nQuery(), 100)
            await w.select({ id: 'k100' })
            for (let i = 1; i <= 100; i++) {
                await w.select({ id: `k${i}` })
            }
            assert.equal(nQuery(), 101)
            assert.equal((await w.select({ id: 'k0' }))[0].n, 102)
        })

        it('the oldest is the one put in first, being read does not keep it; selectByPk and select count together', async function() {
            let { w, nQuery } = mk()
            await w.selectByPk('k0')
            for (let i = 1; i < 100; i++) {
                await w.select({ id: `k${i}` })
            }
            await w.select({ id: 'k0' })
            assert.equal(nQuery(), 100)
            await w.select({}, { id: 'asc' })
            await w.selectByPk('k1')
            assert.equal(nQuery(), 101)
            await w.selectByPk('k0')
            assert.equal(nQuery(), 102)
        })

        it('control: a write removes all of them', async function() {
            let { w, nQuery } = mk()
            await w.select({ id: 'a' })
            await w.select({ id: 'b' })
            await w.del({ id: 'zz' })
            await w.select({ id: 'a' })
            await w.select({ id: 'b' })
            assert.equal(nQuery(), 4)
        })

    })


    describe('R34: the work is in proportion to the columns and the rows', function() {

        //mkWide, n欄之資料表, 計數讀取欄名之次數
        let mkWide = (n, type) => {
            let cnt = { n: 0 }
            let names = Array.from({ length: n }, (v, k) => `c${k}`)
            let fields = ['id', ...names].map((name) => ({
                get name() {
                    cnt.n++
                    return name
                },
                dataTypeID: name === 'id' ? 25 : type,
            }))
            return { cnt, names, fields }
        }

        for (let [op, option] of [['save', {}], ['save', { autoInsert: false }], ['insert', {}], ['insertBulk', {}]]) {
            for (let [nm, type, mkV] of [['arrays in JSON columns', 3802, (k) => [k]], ['bytes', 17, (k) => Buffer.from([k % 256])], ['text', 25, (k) => `t${k}`]]) {
                it(`${op} ${JSON.stringify(option)}: a row of 1000 columns, ${nm}: the names of the columns are read once each`, async function() {
                    let { cnt, names, fields } = mkWide(1000, type)
                    for (let isSame of [true, false]) {
                        cnt.n = 0
                        let cur = Object.fromEntries([['id', 'a'], ...names.map((c, k) => [c, mkV(isSame ? k : k + 1)])])
                        let Fake = fakeOf({ query: (t) => t.startsWith('select') ? { rows: t.endsWith('limit 0') ? [] : [cur], fields, rowCount: 1 } : { rows: [{ inserted: false, modified: true }], rowCount: 1 } })
                        let r = await runOp(build(Fake), (w) => w[op](Object.fromEntries([['id', 'a'], ...names.map((c, k) => [c, mkV(k)])]), option))
                        assert.deepEqual([r.has, r.evs], [false, []])
                        assert.ok(cnt.n <= 1001, `${cnt.n}`)
                    }
                })
            }
        }

        //batchesOf, 各INSERT語句之[列數, 欄數, 語句長度]
        let batchesOf = (sent) => sent().filter((q) => q.text.startsWith('insert')).map((q) => {
            let m = /\((.*?)\) values (.*)$/s.exec(q.text)
            return [m[2].split('), (').length, m[1].split(', ').length, q.text.length]
        })

        for (let op of ['insert', 'insertBulk']) {

            it(`${op}: rows whose columns all differ: each statement stays within 65535 cells, the length of the statements is in proportion to the rows, the content is what was given`, async function() {
                let mkRows = (n) => Array.from({ length: n }, (v, k) => ({ id: `a${k}`, [`c${k}`]: `v${k}` }))
                let len = {}
                for (let n of [400, 800]) {
                    let { w, sent, rows } = fakeTable()
                    assert.deepEqual(await w[op](mkRows(n)), { n, nInserted: n, ok: 1 })
                    let bs = batchesOf(sent)
                    assert.ok(bs.every(([r, c]) => r * c <= 65535))
                    assert.ok(bs.slice(0, -1).every(([r, c]) => (r + 1) * (c + 1) > 65535)) //再加一列即逾上限才另起一批
                    len[n] = bs.reduce((s, v) => s + v[2], 0)
                    assert.deepEqual(rows(), mkRows(n))
                }
                assert.ok(len[800] < len[400] * 2.5, JSON.stringify(len))
                assert.ok(len[800] < 800 * 256 * 12)
            })

            it(`control: ${op}: rows with the same columns: the same batches as 65535 divided by the number of columns`, async function() {
                for (let [n, extra, want] of [[21846, { v: 1 }, [21845, 1]], [32768, {}, [32767, 1]], [21846, { v: undefined }, [21845, 1]]]) {
                    let { w, sent } = fakeTable()
                    await w[op](Array.from({ length: n }, (v, k) => ({ id: `a${k}`, u: 1, ...extra })))
                    assert.deepEqual(batchesOf(sent).map((v) => v[0]), extra.v === 1 || 'v' in extra ? want : [32767, 1])
                }
            })

            it(`${op}: a row of more than 65535 columns is a batch of its own, the rows before and after it are not joined to it`, async function() {
                let wide = Object.fromEntries([['id', 'w'], ...Array.from({ length: 66000 }, (v, k) => [`c${k}`, null])])
                let { w, sent } = fakeTable()
                await w[op]([{ id: 'a' }, wide, { id: 'b' }, { id: 'c' }])
                assert.deepEqual(batchesOf(sent).map((v) => v.slice(0, 2)), [[1, 1], [1, 66001], [2, 1]])
            })

        }

        it('insert, returnList true: the results of several batches are in the order of the input', async function() {
            let { w, sent } = fakeTable()
            let r = await w.insert(Array.from({ length: 600 }, (v, k) => ({ id: `a${k}`, [`c${k}`]: 1 })), { returnList: true })
            assert.ok(batchesOf(sent).length > 1)
            assert.deepEqual(r, Array.from({ length: 600 }, () => ({ n: 1, nInserted: 1, ok: 1 })))
        })

    })

})
