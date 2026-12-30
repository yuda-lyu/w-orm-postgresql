import assert from 'assert/strict'
import vm from 'vm'
import hasRows, { isRow } from '../src/hasRows.mjs'
import fakeTable, { getRej } from './tools/fakeTable.mjs'


//rulebook R31: 是否為陣列只看Array.isArray; insert、insertBulk、save之批次內有不是一列之元素者, 先於主鍵判定與任何寫入整批拒絕, 訊息為invalid data[<k>]: must be an object;
//  帶自訂Symbol.toStringTag而有欄位之物件為一列; del為該筆ok為0
//rulebook R27: 無數據之形態
//  以假pg.Client(test/tools/fakeTable.mjs), 不需docker


let WRITES = ['insert', 'insertBulk', 'save']
let NOPK = (k) => `invalid id: primary key is missing at [data[${k}].id]`

//tagged, 帶自訂標籤之物件: 標籤為自有或繼承
let tagged = (o, tag) => Object.defineProperty({ ...o }, Symbol.toStringTag, { value: tag })
//trapId, 令v之id為讀取即拋錯之自有可列舉存取器
let trapId = (v) => Object.defineProperty(v, 'id', {
    get() {
        throw new Error('READ')
    },
    enumerable: true,
})
class Named {
    constructor(o) {
        Object.assign(this, o)
    }

    get [Symbol.toStringTag]() {
        return 'Named'
    }
}


describe('unit-rowshape', function() {

    //ODDS, 不是一列之元素
    let ODDS = [
        ['null', () => null],
        ['undefined', () => undefined],
        ['a number', () => 5],
        ['NaN', () => NaN],
        ['a string', () => 'abc'],
        ['an empty string', () => ''],
        ['a boolean', () => true],
        ['a bigint', () => 5n],
        ['a symbol', () => Symbol('s')],
        ['an array', () => [{ id: 'n' }]],
        ['an array with an own id', () => Object.assign([1], { id: 'n' })],
        ['an empty array', () => []],
        ['a function', () => Object.assign(() => 'f', { id: 'n' })],
        ['a Date', () => new Date(0)],
        ['a Map with an own id', () => Object.assign(new Map([['id', 'n']]), { id: 'n' })],
        ['a Set', () => new Set(['n'])],
        ['a RegExp', () => /n/],
        ['an Error', () => Object.assign(new Error('e'), { id: 'n' })],
        ['a String object', () => Object('abc')],
        ['a Buffer', () => Buffer.from('n')],
        ['an ArrayBuffer', () => new ArrayBuffer(1)],
        ['a Blob', () => new Blob(['n'])],
        ['a Promise', () => Promise.resolve(1)],
        ['an arguments object', () => (function() {
            return Object.assign(arguments, { id: 'n' }) // eslint-disable-line prefer-rest-params
        })()],
        ['a Date made in another context', () => vm.runInNewContext('new Date(0)')],
        ['a Blob with an own id', () => Object.assign(new Blob(['n']), { id: 'n' })],
        ['a File with an own id', () => Object.assign(new File(['n'], 'n'), { id: 'n' })],
        ['a URL with an own id', () => Object.assign(new URL('http://127.0.0.1/'), { id: 'n' })],
        ['an instance of a subclass of Map with an own id', () => Object.assign(new (class M extends Map {})(), { id: 'n' })],
        ['an Error whose id throws while being read', () => trapId(new Error('e'))],
        ['a function whose id throws while being read', () => trapId(() => 'f')],
        ['a Map whose id throws while being read', () => trapId(new Map())],
        ['an array whose id throws while being read', () => trapId([1])],
        ['a Blob whose id throws while being read', () => trapId(new Blob(['n']))],
    ]

    for (let [nm, make] of ODDS) {
        for (let op of WRITES) {
            it(`${op}: ${nm} among rows: the whole batch rejects before connecting, one error event`, async function() {
                let { w, Fake, evs } = fakeTable()
                let msg = 'invalid data[1]: must be an object'
                assert.equal(await getRej(w[op]([{ id: 'ok' }, make(), { id: 'ok2' }])), msg)
                assert.deepEqual(evs.map((v) => [v[0], v[1], v[2].length, v[3]]), [['error', op, 3, msg]])
                assert.deepEqual(Fake.calls, [])
            })
        }

        it(`del: ${nm} among rows: that element is ok 0, the others are deleted`, async function() {
            let { w, evs, deleted } = fakeTable()
            let r = await w.del([{ id: 'a' }, make(), { id: 'b' }])
            assert.deepEqual(r, [{ n: 1, nDeleted: 1, ok: 1 }, { n: 0, nDeleted: 0, ok: 0, err: NOPK(1) }, { n: 1, nDeleted: 1, ok: 1 }])
            assert.deepEqual(evs.map((v) => v.slice(0, 2)), [['error', 'del'], ['change', 'del']])
            assert.deepEqual(deleted(), [['a'], ['b']])
        })
    }

    for (let op of WRITES) {

        it(`${op}: the smallest index is reported, before a row that misses its key or has a bad one`, async function() {
            let { w, Fake } = fakeTable()
            assert.equal(await getRej(w[op]([{ v: 1 }, { id: {} }, { id: 'a\uD800' }, null, 5])), 'invalid data[3]: must be an object')
            assert.equal(await getRej(w[op]([5, null])), 'invalid data[0]: must be an object')
            assert.equal(await getRej(w[op]([5])), 'invalid data[0]: must be an object')
            assert.equal(await getRej(w[op]([new Map()])), 'invalid data[0]: must be an object')
            assert.deepEqual(Fake.calls, [])
        })

        it(`control: ${op}: no data stays no data: no event, no connection`, async function() {
            let { w, Fake, evs } = fakeTable()
            let want = op === 'save' ? [] : { n: 0, nInserted: 0, ok: 1 }
            for (let v of [[], [null], [undefined], [''], [NaN], [[]], {}, null, 5, 'abc', new Map([['id', 'n']]), new Date(0), () => 1, Buffer.from('n')]) {
                assert.deepEqual(await w[op](v), want)
            }
            assert.deepEqual([evs, Fake.calls], [[], []])
        })

        it(`${op}: an object with a tag of its own is one row, on its own and in an array; only its own fields are stored`, async function() {
            for (let [k, make] of [
                (id) => tagged({ id, v: 1 }, 'Array'),
                (id) => tagged({ id, v: 1 }, 'Date'),
                (id) => new Named({ id, v: 1 }),
            ].entries()) {
                let { w, evs, rows, deleted } = fakeTable({ types: { v: 'int4' } })
                await w[op](make('a'))
                await w[op]([make('b')])
                await w[op]([make('c'), { id: 'd' }])
                assert.deepEqual(rows(), [{ id: 'a', v: '1' }, { id: 'b', v: '1' }, { id: 'c', v: '1' }, { id: 'd' }], String(k))
                assert.deepEqual(evs.filter((v) => v[0] === 'error'), [])
                await w.del([make('a'), make('b')])
                await w.del(make('c'))
                assert.deepEqual(deleted(), [['a'], ['b'], ['c']])
            }
        })

        it(`${op}: an array with a tag of its own is still an array`, async function() {
            let { w, rows } = fakeTable()
            await w[op](Object.defineProperty([{ id: 'a' }, { id: 'b' }], Symbol.toStringTag, { value: 'Object' }))
            assert.deepEqual(rows(), [{ id: 'a' }, { id: 'b' }])
            assert.equal(await getRej(w[op](Object.defineProperty([{ id: 'c' }, 5], Symbol.toStringTag, { value: 'Object' }))), 'invalid data[1]: must be an object')
        })

        it(`control: ${op}: an array whose tag throws while being read is unreadable`, async function() {
            let msg = 'invalid data: must be a readable value'
            let data = Object.defineProperty([{ id: 'a' }, { id: 'b' }], Symbol.toStringTag, {
                get() {
                    throw new Error('TAG')
                },
            })
            let { w, Fake, evs } = fakeTable()
            assert.equal(await getRej(w[op](data)), msg)
            assert.deepEqual([evs, Fake.calls], [[['error', op, null, msg]], []])
        })

        it(`${op}: an object with a tag of its own whose keys or only element throw while being read is unreadable, not no data`, async function() {
            let msg = 'invalid data: must be a readable value'
            let makes = [
                () => new Proxy(tagged({ id: 'a' }, 'Foo'), {
                    ownKeys() {
                        throw new Error('KEYS')
                    },
                }),
                () => Object.defineProperty(tagged({}, 'Foo'), 'id', {
                    get() {
                        throw new Error('GET')
                    },
                    enumerable: true,
                }),
            ]
            for (let make of makes) {
                for (let wrap of [(v) => v, (v) => [v], (v) => [{ id: 'b' }, v]]) {
                    let { w, Fake, evs } = fakeTable()
                    assert.equal(await getRej(w[op](wrap(make()))), msg)
                    assert.deepEqual([evs, Fake.calls], [[['error', op, null, msg]], []])
                }
            }
        })

        it(`control: ${op}: the message for a value that can not be stored names the row in the batch and the place in the row`, async function() {
            let msg = 'invalid data: string contains lone surrogate at [data[1].s.t[0]]'
            let { w, rows } = fakeTable()
            let p = w[op]([{ id: 'a' }, { id: 'b', s: { t: ['\u{d800}'] } }])
            if (op === 'save') {
                let r = await p
                assert.deepEqual(r.map((v) => [v.ok, v.err]), [[1, undefined], [0, msg]])
                assert.deepEqual(rows(), [{ id: 'a' }])
                return
            }
            assert.equal(await getRej(p), msg)
            assert.deepEqual(rows(), [])
        })

    }

    it('control: isRow: a built-in object is not a row, also with a field of its own', function() {
        let args = (function() {
            return arguments // eslint-disable-line prefer-rest-params
        })(1)
        for (let v of [new Date(0), new Map(), new Set(), /n/, new Error('e'), Object('abc'), new Uint8Array(1), new DataView(new ArrayBuffer(1)), new ArrayBuffer(1), new SharedArrayBuffer(1), Promise.resolve(1), new WeakMap(), new WeakSet(), args, []]) {
            v.a = 1
            assert.deepEqual([Object.keys(v).includes('a'), isRow(v), hasRows(v)], [true, false, false], Object.prototype.toString.call(v))
        }
    })

    it('hasRows, isRow: what is a row', function() {
        for (let [nm, make] of ODDS) {
            assert.equal(isRow(make()), false, nm)
        }
        for (let v of [{}, { a: 1 }, Object.create(null), new Named({ a: 1 }), tagged({ a: 1 }, 'Array')]) {
            assert.equal(isRow(v), true)
            assert.equal(hasRows([v]), true)
            assert.equal(hasRows(v), Object.keys(v).length > 0)
        }
        assert.equal(isRow(new URL('http://127.0.0.1/')), false)
        assert.equal(isRow(new Named({})), false)
        assert.deepEqual([hasRows([5]), hasRows([null, null]), hasRows([null])], [true, true, false])
        let { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        assert.deepEqual([hasRows(proxy), hasRows([proxy])], [false, false]) //不可讀者不拋錯, 由呼叫端另行區分
    })

})
