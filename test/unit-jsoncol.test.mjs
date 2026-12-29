import assert from 'assert/strict'
import * as cvWrite from '../src/cvWrite.mjs'
import fakeTable, { OID } from './tools/fakeTable.mjs'


//rulebook R33: save之JSON、JSONB欄, 物件與陣列以JSON.stringify序列化恰一次, 比較與送出皆用該份文字;
//  json保留文字, 鍵之次序不同即為不同內容; jsonb不看鍵之次序; 自帶toPostgres者照其回傳值送出, 不判為相同
//  以假pg.Client(test/tools/fakeTable.mjs), 不需docker


//MODES, save之兩種路徑
let MODES = [{ autoInsert: true }, { autoInsert: false }]
let SAME = { n: 1, nInserted: 0, nModified: 0, ok: 1 }


describe('unit-jsoncol', function() {

    //run, 對現值為cur、型別為type之欄c儲存v, 回傳結果與寫入之內容(未送出寫入語句者為null)
    let run = async (type, cur, v, option, isNew = false) => {
        let { w, rows, evs } = fakeTable({ row: isNew ? null : { id: 'a', c: cur }, types: { c: type } })
        let [r] = await w.save({ id: 'a', c: v }, option)
        return { r, evs, sent: rows().length === 0 ? null : rows()[0].c }
    }

    for (let type of ['json', 'jsonb']) {
        for (let option of MODES) {
            let nm = `${type}, autoInsert ${option.autoInsert}`

            it(`${nm}: toJSON is called once in a save that writes, and once in a save that finds the same content`, async function() {
                let n = 0
                class V {
                    toJSON() {
                        n++
                        return { k: 1 }
                    }
                }
                let a = await run(type, { k: 2 }, new V(), option)
                assert.deepEqual([n, a.sent, a.r.ok], [1, '{"k":1}', 1])
                n = 0
                let b = await run(type, { k: 1 }, new V(), option)
                assert.deepEqual([n, b.sent, b.r], [1, null, SAME])
            })

            it(`${nm}: what is sent is the text that was compared, also when toJSON gives something else each time`, async function() {
                let n = 0
                let v = {
                    toJSON() {
                        n++
                        return { k: n }
                    },
                }
                assert.equal((await run(type, { k: 5 }, v, option)).sent, '{"k":1}')
                n = 0
                assert.equal((await run(type, { k: 1 }, v, option)).sent, null)
                assert.equal(n, 1)
            })

            it(`${nm}: an inherited toJSON that stores something other than the own fields is written, not taken as the same`, async function() {
                class V {
                    constructor() {
                        this.k = 1
                    }
                }
                Object.defineProperty(V.prototype, 'constructor', { value: Object })
                V.prototype.toJSON = () => ({ k: 9 })
                assert.equal((await run(type, { k: 1 }, new V(), option)).sent, '{"k":9}')
                assert.equal((await run(type, { k: 9 }, new V(), option)).sent, null)
            })

            it(`${nm}: a value with a toPostgres function is sent as it gives, and never taken as the same`, async function() {
                class V {
                    constructor() {
                        this.k = 1
                    }
                }
                Object.defineProperty(V.prototype, 'constructor', { value: Object })
                let n = 0
                V.prototype.toPostgres = () => {
                    n++
                    return '{"out":1}'
                }
                assert.equal((await run(type, { k: 1 }, new V(), option)).sent, '{"out":1}')
                assert.equal((await run(type, { out: 1 }, new V(), option)).sent, '{"out":1}')
                assert.ok(n > 0)
            })

            it(`${nm}: the order of the keys: ${type === 'json' ? 'another order is another content' : 'not looked at'}`, async function() {
                for (let [cur, v, text] of [
                    [{ a: 1, b: 2 }, { b: 2, a: 1 }, '{"b":2,"a":1}'],
                    [[{ a: 1, b: { c: 1, d: 2 } }], [{ a: 1, b: { d: 2, c: 1 } }], '[{"a":1,"b":{"d":2,"c":1}}]'],
                ]) {
                    let s = await run(type, cur, v, option)
                    assert.equal(s.sent, type === 'json' ? text : null)
                    assert.equal((await run(type, cur, structuredClone(cur), option)).sent, null)
                }
            })

            it(`${nm}: a value that can not be made into text: that row is ok 0 with the message of the failure`, async function() {
                let loop = {}
                loop.self = loop
                let boom = {
                    toJSON() {
                        throw new Error('boom')
                    },
                }
                for (let [v, re] of [[{ a: 5n }, /^Do not know how to serialize a BigInt$/], [[5n], /^Do not know how to serialize a BigInt$/], [loop, /^Converting circular structure to JSON/], [boom, /^boom$/]]) {
                    for (let isNew of [false, true]) {
                        let { r, evs, sent } = await run(type, { a: 1 }, v, option, isNew)
                        if (isNew && !option.autoInsert) {
                            assert.deepEqual(r, { n: 0, nInserted: 0, nModified: 0, ok: 1 }) //查無該列而不寫入者, 不序列化
                            continue
                        }
                        assert.deepEqual([r.n, r.nInserted, r.nModified, r.ok, sent], [1, 0, 0, 0, null])
                        assert.match(r.err, re)
                        assert.deepEqual(evs.filter((v) => v[0] === 'error').map((v) => [v[1], v[3]]), [['save', r.err]])
                    }
                }
            })

        }

        it(`${type}: an object whose toJSON gives undefined is written as NULL over other content`, async function() {
            for (let option of MODES) {
                let { r, sent } = await run(type, { k: 1 }, { toJSON: () => undefined }, option)
                assert.deepEqual([r, sent], [{ n: 1, nInserted: 0, nModified: 1, ok: 1 }, null])
            }
        })

        it(`${type}: a new row: toJSON is called once; no row and autoInsert false: not called`, async function() {
            let n = 0
            let v = {
                toJSON() {
                    n++
                    return [1]
                },
            }
            assert.equal((await run(type, null, v, {}, true)).sent, '[1]')
            assert.equal(n, 1)
            assert.deepEqual((await run(type, null, v, { autoInsert: false }, true)).r, { n: 0, nInserted: 0, nModified: 0, ok: 1 })
            assert.equal(n, 1)
        })

        it(`control: ${type}: what reads back as null is not taken as the same as an object that gives null or undefined`, async function() {
            assert.equal((await run(type, null, { toJSON: () => null }, {})).sent, 'null')
            assert.equal((await run(type, null, { toJSON: () => undefined }, {})).sent, null) //toJSON回傳undefined者送出NULL
        })

        it(`control: ${type}: numbers, booleans and null are compared as they are, a string is always sent`, async function() {
            for (let v of [5, true, null]) {
                assert.equal((await run(type, v, v, {})).sent, null)
            }
            assert.equal((await run(type, '5', '5', {})).sent, '5')
        })

    }

    it('control: other column types: an object is sent as JSON text by the driver, once', async function() {
        let n = 0
        let v = {
            toJSON() {
                n++
                return { k: 1 }
            },
        }
        let { w, rows } = fakeTable({ row: { id: 'a', c: 'x' }, types: { c: 'text' } })
        await w.save({ id: 'a', c: v })
        assert.equal(n, 1) //替身比照驅動於送出時取值1次, 本套件不另呼叫
        assert.equal(rows()[0].c, '{"k":1}')
    })

    it('jsonTexts: only objects and arrays of JSON columns are replaced; the given row stays; nothing to replace gives the row itself', function() {
        let { columnTypes, isSameStored, jsonTexts } = cvWrite
        let types = columnTypes(Object.entries({ a: 'json', b: 'jsonb', c: 'text', d: 'jsonb', e: 'jsonb', f: 'jsonb', g: 'jsonb' }).map(([name, t]) => ({ name, dataTypeID: OID[t] })))
        let d = new Date(0)
        let buf = Buffer.from('x')
        let out = { toPostgres: () => 'x' }
        let row = { a: { k: 1 }, b: [1], c: { k: 1 }, d, e: buf, f: out, g: 'x', h: { k: 1 } }
        let r = jsonTexts(row, types)
        assert.deepEqual([r.a.toPostgres(), r.b.toPostgres()], ['{"k":1}', '[1]'])
        assert.ok(['c', 'd', 'e', 'f', 'g', 'h'].every((k) => r[k] === row[k]))
        assert.deepEqual([row.a, row.b], [{ k: 1 }, [1]])
        let plain = { c: { k: 1 }, g: 'x' }
        assert.ok(jsonTexts(plain, types) === plain)
        assert.equal(isSameStored(r.a, { k: 1 }, OID.json), true)
    })

})
