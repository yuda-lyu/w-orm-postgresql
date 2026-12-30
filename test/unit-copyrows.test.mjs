import assert from 'assert/strict'
import vm from 'vm'
import cloneRows from '../src/cloneRows.mjs'
import copyRows, { chkRows, copyForEvent, isForeignNative } from '../src/copyRows.mjs'
import { bytesToBuffer, jsonArrays, jsonTexts } from '../src/cvWrite.mjs'
import accRows, { EXTRAS, textOf } from './tools/accRows.mjs'
import fakeTable, { getRej } from './tools/fakeTable.mjs'


//rulebook R32: 複製後之檢核與寫入不執行繼承而來之存取器, 檢核通過之值即寫入之值
//rulebook R28: 位元組值為獨立之複本; 他領域(vm)之內建值, 結果與本領域者相同; 緩衝區已分離者整批拒絕
//rulebook R5: 主鍵收他領域之真Date, 帶自有屬性或子類別者照舊拒絕
//rulebook R35: 條件、排序、主鍵、選項與資料皆於呼叫當下取成複本
//  以假pg.Client(test/tools/fakeTable.mjs), 不需docker


let WRITES = ['insert', 'insertBulk', 'save']
let H = 'a\uD800'
let MSG_DATA = 'invalid data: must be a readable value'
let NOPK = (k) => `invalid id: primary key is missing at [data[${k}].id]`

//hex, 送出之內容轉為可比對者
let hex = (v) => Buffer.isBuffer(v) ? `hex:${v.toString('hex')}` : v

//withGetter, 令o之原型帶一個存取器k, 讀取時計次並執行effect
let withGetter = (o, k, effect, enumerable = true) => {
    let cnt = { n: 0 }
    Object.setPrototypeOf(o, Object.create(Object.prototype, {
        [k]: {
            get() {
                cnt.n++
                return effect(this)
            },
            enumerable,
            configurable: true,
        },
    }))
    return cnt
}

//detached, 於緩衝區上建立C(預設Uint8Array)後將緩衝區轉移
let detached = (C = Uint8Array) => {
    let b = new ArrayBuffer(3)
    let v = C === Buffer ? Buffer.from(b) : new C(b)
    structuredClone(b, { transfer: [b] })
    return v
}


//SHRUNK, 緩衝區縮小至容不下該檢視者, 與以自有之buffer屬性遮住已分離之緩衝區者
let SHRUNK = [
    ...[Uint8Array, DataView].map((C) => () => {
        let b = new ArrayBuffer(8, { maxByteLength: 8 })
        let v = new C(b, 4, 4)
        b.resize(2)
        return v
    }),
    () => Object.defineProperty(detached(), 'buffer', { value: new ArrayBuffer(3) }),
]


describe('unit-copyrows', function() {

    describe('accessors on the prototype', function() {

        //EFFECTS, 存取器讀取時對該列之改寫
        let EFFECTS = {
            'makes the date invalid': (self) => {
                self.d = new Date(NaN)
            },
            'makes the date invalid in place': (self) => {
                self.d.setTime(NaN)
            },
            'points the key at another stored row': (self) => {
                self.id = 'k0'
            },
            'removes the key': (self) => {
                delete self.id
            },
            'puts a lone surrogate into the text': (self) => {
                self.s = H
            },
            'puts a lone surrogate into the nested text': (self) => {
                self.o.s = H
            },
            'removes a field': (self) => {
                delete self.s
            },
            'throws': () => {
                throw new Error('TRAP')
            },
            'returns a lone surrogate': () => H,
        }

        let types = { s: 'text', d: 'timestamptz', o: 'jsonb' }
        let give = () => ({ id: 'a', s: 'x', d: new Date(0), o: { s: 'y' } })

        for (let [name, effect] of Object.entries(EFFECTS)) {
            for (let op of WRITES) {
                it(`${op}: an enumerable accessor that ${name}: called 0 times, what is sent is what was given`, async function() {
                    let ref = fakeTable({ types })
                    await ref.w[op]([give()])
                    for (let k of ['flip', '0', 'toString', 'zz', 'toPostgres']) {
                        for (let row of op === 'save' ? [null, { id: 'a', s: 'old', d: null, o: null }] : [null]) {
                            for (let option of row === null ? [{}] : [{}, { autoInsert: false }]) {
                                let { w, evs, rows } = fakeTable({ row, types })
                                let v = give()
                                let cnt = withGetter(v, k, effect)
                                await w[op]([v], option)
                                assert.equal(cnt.n, 0, k)
                                assert.deepEqual(rows(), ref.rows())
                                assert.deepEqual(evs.filter((v) => v[0] === 'error'), [])
                                assert.deepEqual(v.o, { s: 'y' })
                            }
                        }
                    }
                })
            }
        }

        it('del: an enumerable accessor that points the key at another row: called 0 times, only the given row is deleted', async function() {
            let { w, deleted } = fakeTable()
            let row = { id: 'a' }
            let cnt = withGetter(row, 'flip', EFFECTS['points the key at another stored row'])
            assert.deepEqual(await w.del([row]), [{ n: 1, nDeleted: 1, ok: 1 }])
            assert.deepEqual([cnt.n, deleted()], [0, [['a']]])
        })

        for (let enumerable of [true, false]) {

            for (let op of [...WRITES, 'del']) {
                it(`${op}: an ${enumerable ? 'enumerable' : 'non-enumerable'} accessor named as the primary key: called 0 times, the row counts as having no key`, async function() {
                    let { w, Fake } = fakeTable()
                    let row = { v: 1 }
                    let cnt = withGetter(row, 'id', () => 'k0', enumerable)
                    if (op === 'del') {
                        assert.deepEqual((await w.del([row]))[0], { n: 0, nDeleted: 0, ok: 0, err: NOPK(0) })
                    }
                    else {
                        assert.equal(await getRej(w[op]([{ id: 'b' }, row])), NOPK(1))
                    }
                    assert.deepEqual([cnt.n, Fake.calls], [0, []])
                })
            }

            for (let op of WRITES) {
                it(`${op}: ${enumerable ? 'enumerable' : 'non-enumerable'} accessors with the names read when the values are sent, on the row and inside it: called 0 times, the own fields are sent`, async function() {
                    for (let k of ['toPostgres', 'toJSON', 'constructor', Symbol.toStringTag]) {
                        let { w, rows } = fakeTable({ types: { o: 'jsonb', l: 'jsonb' } })
                        let n = 0
                        let mkO = (o) => Object.setPrototypeOf(o, Object.create(Object.prototype, {
                            [k]: {
                                get() {
                                    //複製時於原物件讀取constructor與標籤, 不計; 複製之後才讀者計入, 其餘一律計入
                                    n += this === o && ['constructor', Symbol.toStringTag].includes(k) ? 0 : 1
                                    return k === Symbol.toStringTag ? 'Object' : () => 'BAD'
                                },
                                enumerable,
                            },
                        }))
                        await w[op]([mkO({ id: 'a', o: mkO({ p: 1 }), l: [mkO({ q: 2 })] })])
                        assert.deepEqual([n, rows()], [0, [{ id: 'a', o: '{"p":1}', l: '[{"q":2}]' }]], String(k))
                    }
                })
            }

        }

        for (let op of WRITES) {

            it(`${op}: accessors on the prototype of nested objects, array elements and entries of a Map or a Set: called 0 times`, async function() {
                let { w, rows } = fakeTable({ types: { o: 'jsonb', l: 'jsonb', m: 'jsonb', s: 'jsonb' } })
                let vs = [{ p: 1 }, { q: 2 }, { r: 3 }, { t: 4 }]
                let cs = vs.map((v) => withGetter(v, 'flip', () => H))
                await w[op]([{ id: 'a', o: vs[0], l: [vs[1]], m: new Map([['k', vs[2]]]), s: new Set([vs[3]]) }])
                assert.deepEqual(cs.map((v) => v.n), [0, 0, 0, 0])
                assert.deepEqual(rows(), [{ id: 'a', o: '{"p":1}', l: '[{"q":2}]', m: '{}', s: '{}' }]) //Map與Set依JSON.stringify皆為{}
            })

            it(`${op}: a Proxy on the prototype chain is not asked after the copy, only the own fields are sent`, async function() {
                let { w, rows, deleted } = fakeTable({ types: { o: 'jsonb' } })
                let n = 0
                let row = { id: 'a', o: { p: 1 } }
                let mkProto = (o) => new Proxy({}, {
                    get(t, k, r) {
                        n += r === o || Object.hasOwn(o, k) ? 0 : 1 //自有欄位之同名鍵於複製階段賦值時讀取, 不計
                        return ['toPostgres', 'toJSON'].includes(k) ? () => 'BAD' : t[k]
                    },
                    ownKeys() {
                        throw new Error('KEYS')
                    },
                    getOwnPropertyDescriptor() {
                        throw new Error('DESC')
                    },
                })
                Object.setPrototypeOf(row, mkProto(row))
                Object.setPrototypeOf(row.o, mkProto(row.o))
                await w[op]([row])
                assert.deepEqual([n, rows()], [0, [{ id: 'a', o: '{"p":1}' }]])
                await w.del(row)
                assert.deepEqual(deleted(), [['a']])
            })

            it(`control: ${op}: an own accessor is read once and its value sent; a data field on the prototype is not sent; toPostgres and toJSON methods on a prototype are used`, async function() {
                let { w, rows } = fakeTable({ types: { v: 'int4', o: 'jsonb', t: 'text' } })
                let n = 0
                let row = Object.defineProperty({ id: 'a' }, 'v', {
                    get() {
                        n++
                        return n
                    },
                    enumerable: true,
                })
                await w[op]([row])
                assert.deepEqual([n, rows().pop()], [1, { id: 'a', v: '1' }])

                await w[op]([Object.assign(Object.create({ inh: 'ok' }), { id: 'b' })])
                assert.deepEqual(rows().pop(), { id: 'b' })

                class Sub {
                    get twice() {
                        return this.p * 2
                    }

                    toJSON() {
                        return { j: this.twice }
                    }
                }
                class Out {
                    toPostgres() {
                        return `out${this.p}`
                    }
                }
                await w[op]([{ id: 'd', o: Object.assign(new Sub(), { p: 1 }), t: Object.assign(new Out(), { p: 5 }) }])
                assert.deepEqual(rows().pop(), { id: 'd', o: '{"j":2}', t: 'out5' })
            })

        }

        it('an accessor on the prototype reads as undefined in the data of the events', async function() {
            let { w, evs } = fakeTable()
            let row = { id: 'a', v: 1 }
            let cnt = withGetter(row, 'flip', () => 5)
            await w.insert([row])
            let v = evs[0][2][0]
            assert.deepEqual([Object.keys(v), v.flip, cnt.n], [['id', 'v'], undefined, 0])
        })

        //EVENTS, 六種寫入於成功、於檢核不合格、於資料庫拒絕時之事件; 逐筆事件(save、del)與整批事件皆須讀不到原型上之存取器
        let colTypes = { b: 'bytea', o: 'jsonb', l: 'jsonb', s: 'text', n: 'int4' }
        let known = { id: 'a', b: null, o: null, l: null, s: 'old', n: null }
        let badText = { s: H }
        let FNS = {
            'insert': [{}, (w, v) => w.insert(v), ['insert']],
            'insert, returnList': [{}, (w, v) => w.insert(v, { returnList: true }), ['insert']],
            'insertBulk': [{}, (w, v) => w.insertBulk(v), ['insertBulk']],
            'save, new row': [{}, (w, v) => w.save(v), ['insert', 'save']],
            'save, known row': [{ row: known }, (w, v) => w.save(v, { autoInsert: false }), ['save']],
            'del': [{}, (w, v) => w.del(v), ['del']],
        }
        for (let [nm, [cfg, run, modes]] of Object.entries(FNS)) {
            let op = modes[modes.length - 1]
            let batch = op.startsWith('insert') //整批失敗者, 沒有change事件

            //CASES, [該次之設定, 該列另帶之欄, 事件]; 檢核不合格者(整批或逐筆)其位元組值於insert、insertBulk、del不換算
            let CASES = {
                'success': [{}, {}, modes.map((m) => ['change', m])],
                'refused by the check': [{}, op === 'del' ? { id: undefined } : badText, batch ? [['error', op]] : [['error', op], ['change', op]]],
                'refused by the database': [{ refuse: /^(insert|update|delete)/ }, { s: 'x' }, batch ? [['error', op]] : [['error', op], ['change', op]]],
                ...(op === 'del' ? {} : { 'a value that does not fit its column': [{}, { n: Buffer.from('ab') }, batch ? [['error', op]] : [['error', op], ['change', op]]] }),
            }
            for (let [how, [more, extra, wants]] of Object.entries(CASES)) {
                it(`${nm}, ${how}: the rows of every event read undefined for the accessors on the prototypes, which are called 0 times`, async function() {
                    for (let [name, give] of Object.entries(EXTRAS)) {
                        let { cnt, make, listen } = accRows()
                        let { w } = fakeTable({ types: colTypes, listen: false, ...cfg, ...more })
                        let evs = listen(w)
                        let row = () => ({ id: 'a', ...give(), ...extra })
                        await run(w, [make(row())]).catch(() => {})
                        let text = textOf(row(), op !== 'del' && !(batch && how === 'refused by the check'))
                        assert.deepEqual(evs.map((v) => [v[0], v[1], v[3]]), wants.map((v) => [...v, text]), name)
                        assert.deepEqual(evs.flatMap((v) => v[2]).filter((v) => v[0] !== undefined || v[1] !== undefined), [], name)
                        assert.equal(cnt.n, 0, name)
                    }
                })
            }
        }

        it('copyRows: hides by own non-enumerable data properties only; the own fields and the prototype stay; what is not copied is left alone', function() {
            let row = { a: 1 }
            withGetter(row, 'flip', () => 5)
            let r = copyRows(row)
            assert.deepEqual(Object.getOwnPropertyDescriptor(r[0], 'flip'), { value: undefined, writable: true, enumerable: false, configurable: true })
            assert.ok(Object.getPrototypeOf(r[0]) === Object.getPrototypeOf(row))
            assert.deepEqual([Object.keys(r[0]), Reflect.ownKeys(row)], [['a'], ['a']])

            //plain, 沒有存取器者不增加任何屬性(__proto__不為可列舉者)
            assert.deepEqual(Reflect.ownKeys(copyRows([{ a: { b: 1 } }])[0].a), ['b'])

            //存取器之上層有資料屬性者, 取其值
            let up = Object.create(Object.create({ toJSON: 7 }, { toJSON: { get: () => 5 } }))
            assert.equal(copyRows([up])[0].toJSON, 7)

            //原型鏈較遠處為Proxy者, 於其前之存取器亦不詢問Proxy
            let far = Object.create(Object.create(new Proxy({}, { getOwnPropertyDescriptor: () => assert.fail('asked') }), { toJSON: { get: () => 5 } }))
            assert.ok(Object.getPrototypeOf(copyRows([far])[0]) === Object.prototype)

            //原型鏈近處之資料屬性已遮住遠處之存取器者, 不增加屬性
            let near = Object.create(Object.create(Object.create({}, { k: { get: () => 5, enumerable: true } }), { k: { value: 1 } }))
            let c1 = copyRows([near])[0]
            assert.deepEqual([c1.k, Reflect.ownKeys(c1)], [1, []])

            let e = Object.setPrototypeOf(new Error('e'), Object.create(Error.prototype, { flip: { get: () => 5, enumerable: true } }))
            let u = new URL('http://127.0.0.1/')
            let z = Object.freeze(Object.create(Object.create({}, { flip: { get: () => 5, enumerable: true } })))
            let keys = [e, u, z].map((v) => Reflect.ownKeys(v))
            let k = copyRows([{ e, u, z }])[0]
            assert.deepEqual([k.e === e, k.u === u, k.z === z], [true, true, false])
            assert.deepEqual([e, u, z].map((v) => Reflect.ownKeys(v)), keys)

            //自訂標籤之列, 與逐筆事件所用之再複製: 未複製者同樣為呼叫端之原物件, 不得改動
            let kt = copyRows([{ [Symbol.toStringTag]: 'T', e, u }])[0]
            let ke = copyForEvent(k)[0]
            assert.deepEqual([kt.e === e, kt.u === u, ke.e === e, ke.u === u, ke.z === k.z], [true, true, true, true, false])
            assert.deepEqual([e, u].map((v) => Reflect.ownKeys(v)), keys.slice(0, 2))

            //循環與共用參照
            let c = { a: 1 }
            withGetter(c, 'flip', () => 5)
            c.self = c
            assert.equal(copyRows([c])[0].self.flip, undefined)
        })

        it('copyRows, copyForEvent, bytesToBuffer: work the same while Object.prototype has a field named get', function() {
            let row = Object.assign(Object.create(Object.create({}, { flip: { get: () => 5, enumerable: true } })), { id: 'a', b: new ArrayBuffer(1) })
            let r = null
            Object.defineProperty(Object.prototype, 'get', { value: () => 6, configurable: true }) // eslint-disable-line no-extend-native
            try {
                let v = bytesToBuffer(copyRows([row])[0])
                r = [v, copyForEvent(v)[0]]
            }
            finally {
                delete Object.prototype.get
            }
            assert.deepEqual(r.map((v) => [v.flip, Object.keys(v), Buffer.isBuffer(v.b)]), [[undefined, ['id', 'b'], true], [undefined, ['id', 'b'], true]])
        })

        //另建一列之函數: 有須換算之欄者, 遮蔽所用之不可列舉屬性(含Symbol鍵)須照樣帶到新物件
        let oids = new Map([['j', 3802]])
        let REBUILDS = {
            'bytesToBuffer': [(v) => bytesToBuffer(v), () => new ArrayBuffer(2)],
            'jsonArrays': [(v) => jsonArrays(v, oids), () => [1]],
            'jsonTexts': [(v) => jsonTexts(v, oids), () => ({ p: 1 })],
        }
        for (let [nm, [fun, give]] of Object.entries(REBUILDS)) {
            it(`${nm}: a row built anew still hides the accessors on its prototype, also one named by a symbol; without such a value the row itself is given back`, function() {
                let n = 0
                let get = () => n++
                let row = Object.assign(Object.create(Object.create({ toString: 7 }, {
                    flip: { get, enumerable: true },
                    toString: { get, enumerable: false },
                    [Symbol.toPrimitive]: { get, enumerable: false },
                })), { id: 'a', j: give() })
                let v = copyRows([row])[0]
                let r = fun(v)
                assert.ok(r !== v && Object.getPrototypeOf(r) === Object.getPrototypeOf(row))
                assert.deepEqual([Object.keys(r), r.flip, r.toString, r[Symbol.toPrimitive], n], [['id', 'j'], undefined, 7, undefined, 0])
                assert.deepEqual(Object.getOwnPropertyDescriptor(r, 'flip'), { value: undefined, writable: true, enumerable: false, configurable: true })
                let same = copyRows([{ id: 'a', j: 'x' }])[0]
                assert.ok(nm === 'jsonTexts' || fun(same) === same)
            })
        }

        //FARS, 內建類別之子類別, 其原型上有存取器, 更遠處為Proxy
        let far = (C, args, cnt) => {
            let v = new C(...args)
            Object.setPrototypeOf(v, Object.create(new Proxy(C.prototype, {}), {
                toJSON: {
                    get() {
                        cnt.n++
                        return () => 'BAD'
                    },
                },
            }))
            return v
        }
        for (let op of WRITES) {
            it(`${op}: an accessor in front of a Proxy on the prototype chain of an array, a Map or a Set: called 0 times, the content is sent, the class is kept for the events`, async function() {
                for (let [C, args, text] of [[Array, ['x', 'y'], '["x","y"]'], [Map, [], '{}'], [Set, [], '{}']]) {
                    let cnt = { n: 0 }
                    let { w, rows, evs } = fakeTable({ types: { o: 'jsonb' } })
                    await w[op]([{ id: 'a', o: far(C, args, cnt) }])
                    assert.deepEqual([cnt.n, rows()], [0, [{ id: 'a', o: text }]], C.name)
                    let v = evs[0][2][0].o
                    assert.deepEqual([Object.getPrototypeOf(v) === C.prototype, v.toJSON, cnt.n], [true, undefined, 0], C.name)
                }
            })
        }

    })


    describe('copyRows, chkRows', function() {

        it('a single object and an array both give an array of separate copies; a row with a tag of its own keeps its prototype', function() {
            let o = { a: { b: 1 } }
            for (let r of [copyRows(o), copyRows([o])]) {
                assert.deepEqual(r, [o])
                assert.ok(r[0] !== o && r[0].a !== o.a)
            }
            let rs = copyRows([o, o])
            assert.ok(rs[0] !== rs[1])

            class Tag {
                get [Symbol.toStringTag]() {
                    return 'Tag'
                }
            }
            let t = Object.assign(new Tag(), { id: 'a', o })
            let c = copyRows([t])[0]
            assert.ok(c !== t && c.o !== o && Object.getPrototypeOf(c) === Tag.prototype)
            assert.deepEqual({ ...c }, { id: 'a', o })
        })

        it('an element that is not a row is given back as it is, its members are not read; bytes are still copied', function() {
            let args = (function() {
                return arguments // eslint-disable-line prefer-rest-params
            })(1, 'a')
            let trap = () => ({
                get() {
                    throw new Error('READ')
                },
                enumerable: true,
            })
            let vs = [args, new Date(NaN), Object.defineProperty(new Error('e'), 'id', trap()), Object.defineProperty(() => 1, 'id', trap()), Object.defineProperty(new Map(), 'id', trap()), Object.defineProperty([1], 'id', trap())]
            for (let v of vs) {
                let r = copyRows([{ id: 'a' }, v])
                assert.ok(r[1] === v)
                assert.deepEqual([r[0], chkRows(r)], [{ id: 'a' }, 'invalid data[1]: must be an object'])
            }
            let b = Buffer.from('ab')
            let c = copyRows([{ id: 'a' }, b])[1]
            b.fill(0)
            assert.equal(c.toString(), 'ab')
        })

        it('copyForEvent: an array with one separate copy of the row, whatever setters its prototype has; what is not a row is given back as it is', function() {
            let n = 0
            let sym = Symbol('s')
            class Acc {

                get id() {
                    n++
                    return 'inherited'
                }

                set id(x) {
                    n++
                }

            }
            let row = Object.assign(new Acc(), { [sym]: 1 })
            row = copyRows([Object.defineProperty(row, 'o', { value: { b: Buffer.from('ab') }, enumerable: true })])[0]
            Object.defineProperty(row, 'id', { value: 'own', enumerable: true, writable: true, configurable: true })
            row.self = row.o
            let rs = copyForEvent(row)
            let r = rs[0]
            row.o.b.fill(0)
            assert.deepEqual([rs.length, r.id, r[sym], Object.keys(r).sort(), n], [1, 'own', 1, ['id', 'o', 'self'], 0])
            assert.ok(r !== row && r.self === r.o && r.o.b.toString() === 'ab' && Object.getPrototypeOf(r) === Acc.prototype)

            //訂閱函數可改寫、刪除所收到之列之欄位, 與一般物件相同
            assert.deepEqual(Object.getOwnPropertyDescriptor(r, 'id'), { value: 'own', writable: true, enumerable: true, configurable: true })
            for (let v of [null, 5, 'x', new Date(0), [1]]) {
                rs = copyForEvent(v)
                assert.ok(rs.length === 1 && rs[0] === v)
            }
        })

        it('cloneRows: the elements of an array are copied one by one, so that an object given twice gives two copies; inside one element it stays one', function() {
            let o = { a: 1 }
            let rs = cloneRows([o, o, { x: o, y: o }])
            assert.deepEqual(rs, [o, o, { x: o, y: o }])
            assert.ok(rs[0] !== o && rs[0] !== rs[1] && rs[2].x === rs[2].y)
        })

        it('chkRows: null when all are rows, else the message of the smallest index', function() {
            assert.equal(chkRows([{}, { a: 1 }]), null)
            assert.equal(chkRows([{}, null, 5]), 'invalid data[1]: must be an object')
            assert.equal(chkRows([5]), 'invalid data[0]: must be an object')
        })

    })


    describe('values made in another context, and bytes whose buffer is detached', function() {

        //VALS, 於本領域與他領域以同一程式建立之值與其欄型別
        let VALS = {
            'ArrayBuffer': ['bytea', 'new Uint8Array([1, 2, 3]).buffer'],
            'SharedArrayBuffer': ['bytea', '(() => { let b = new SharedArrayBuffer(3); new Uint8Array(b).set([1, 2, 3]); return b })()'],
            'Uint8Array': ['bytea', 'new Uint8Array([1, 2, 3])'],
            'Uint8Array on a SharedArrayBuffer': ['bytea', '(() => { let b = new Uint8Array(new SharedArrayBuffer(3)); b.set([1, 2, 3]); return b })()'],
            'Uint8ClampedArray': ['bytea', 'new Uint8ClampedArray([1, 2, 3])'],
            'Int16Array': ['bytea', 'new Int16Array([1, -2, 3])'],
            'Float64Array': ['bytea', 'new Float64Array([1.5, 2])'],
            'part of a Uint8Array': ['bytea', 'new Uint8Array([0, 1, 2, 3, 4]).subarray(1, 4)'],
            'DataView': ['bytea', 'new DataView(new Uint8Array([1, 2, 3]).buffer)'],
            'Date': ['timestamptz', 'new Date(1e12)'],
            'Map': ['jsonb', 'new Map([["k", { a: 1 }]])'],
            'Set': ['jsonb', 'new Set([1, "x"])'],
            'RegExp': ['jsonb', '/a/i'],
            'Object': ['jsonb', '({ a: { b: [1, "x", null] } })'],
            'Array': ['jsonb', '[1, [2], { a: 3 }]'],
        }
        for (let [name, [type, code]] of Object.entries(VALS)) {
            it(`${name}: what is sent, given back and emitted is the same as for a value made here`, async function() {
                let protos = []
                let get = async (op, v, row, option) => {
                    let { w, evs, sent, rows } = fakeTable({ row, types: { v: type, o: 'jsonb' } })
                    let r = await w[op]({ id: 'a', v, o: { v: [v] } }, option)
                    let o = evs.find((v) => v[1] === op)[2][0]
                    protos.push(Object.getPrototypeOf(o.v))
                    return [r, sent().map((q) => q.text), rows().map((v) => [v.id, hex(v.v), v.o]), Object.prototype.toString.call(o.v), o.v !== v]
                }
                for (let [op, row, option] of [['insert'], ['insertBulk'], ['save'], ['save', { id: 'a', v: null, o: null }, { autoInsert: false }]]) {
                    let local = await get(op, vm.runInThisContext(code), row, option)
                    let other = await get(op, vm.runInNewContext(code), row, option)
                    assert.deepEqual(other, local, op)
                    assert.equal(local[2].length, 1)

                    //事件之資料亦為本領域之型別(instanceof為真); 一般物件、陣列、RegExp不在此限
                    let [p0, p1] = protos.splice(0)
                    assert.ok(p0 === p1 || ['RegExp', 'Object', 'Array'].includes(name), op)
                }
            })
        }

        for (let op of WRITES) {

            it(`${op}: rows, the array and bytes of another context changed right after the call: what is sent does not change`, async function() {
                let { w, rows } = fakeTable({ types: { b: 'bytea', s: 'bytea', d: 'timestamptz', o: 'jsonb' } })
                let ref = fakeTable({ types: { d: 'timestamptz' } })
                await ref.w.insert({ id: 'a', d: new Date(0) })
                let ctx = vm.createContext({})
                let data = vm.runInContext('globalThis.u = new Uint8Array([1, 2, 3]); globalThis.s = new Uint8Array(new SharedArrayBuffer(2)); globalThis.rows = [{ id: "a", b: u, s, d: new Date(0), o: { p: 1 } }, { id: "b" }]; rows', ctx)
                let p = w[op](data)
                vm.runInContext('u.fill(9); s.fill(9); rows[0].d.setTime(5); rows[0].o.p = 2; rows[1].id = "z"; rows.push({ id: "c" })', ctx)
                await p
                let r = rows()
                assert.deepEqual([r.length, hex(r[0].b), hex(r[0].s), r[0].d, r[0].o, r[1]], [2, 'hex:010203', 'hex:0000', ref.rows()[0].d, '{"p":1}', { id: 'b' }])
            })

            it(`${op}: bytes that can not be read, at any depth: the whole batch rejects, one error event whose data is null, nothing is sent`, async function() {
                for (let make of [detached, () => detached().buffer, () => detached(Buffer), () => detached(DataView), ...SHRUNK]) {
                    for (let wrap of [(v) => v, (v) => ({ p: [v] }), (v) => new Map([['k', v]])]) {
                        let { w, Fake, evs } = fakeTable()
                        assert.equal(await getRej(w[op]([{ id: 'a' }, { id: 'k0', v: wrap(make()) }])), MSG_DATA)
                        assert.deepEqual([evs, Fake.calls], [[['error', op, null, MSG_DATA]], []])
                    }
                }
            })

        }

        it('del: bytes that can not be read: rejects, nothing is deleted', async function() {
            for (let make of [detached, ...SHRUNK]) {
                let { w, Fake, evs } = fakeTable()
                assert.equal(await getRej(w.del({ id: 'a', v: make() })), MSG_DATA)
                assert.deepEqual([evs, Fake.calls], [[['error', 'del', null, MSG_DATA]], []])
            }
        })

    })


    describe('a Date made in another context as the primary key', function() {

        let other = (code) => vm.runInNewContext(code)
        let run = {
            insert: (w, d) => w.insert({ id: d }),
            insertBulk: (w, d) => w.insertBulk({ id: d }),
            save: (w, d) => w.save({ id: d }),
            del: (w, d) => w.del({ id: d }),
            selectByPk: (w, d) => w.selectByPk(d),
        }
        let types = { id: 'timestamptz' }

        for (let [op, fn] of Object.entries(run)) {
            it(`${op}: the same statements and result as for a Date made here`, async function() {
                let get = async (d) => {
                    let { w, sent, evs } = fakeTable({ row: op === 'selectByPk' ? { id: new Date(1e12) } : null, types })
                    let r = await fn(w, d)
                    return [r, sent().map((q) => [q.text, q.values]), evs.filter((v) => v[0] === 'error')]
                }
                let local = await get(new Date(1e12))
                assert.ok(local[1].length > 0)
                assert.deepEqual(await get(other('new Date(1e12)')), local)
            })
        }

        it('control: a subclass, own properties, another prototype and an invalid time are still not a primary key', async function() {
            for (let d of [
                other('class D extends Date {}; new D(1e12)'),
                other('Object.assign(new Date(1e12), { a: 1 })'),
                other('Object.setPrototypeOf(new Date(1e12), {})'),
                other('Object.setPrototypeOf(new Date(1e12), null)'),
                other('new Date(NaN)'),
                new (class D extends Date {})(1e12),
                Object.assign(new Date(1e12), { a: 1 }),
            ]) {
                let { w, Fake } = fakeTable({ types })
                assert.equal(await w.selectByPk(d), null)
                assert.deepEqual(Fake.calls, [])
            }
            let bad = 'invalid id: unsupported primary key value at [data[0].id]'
            for (let code of ['class D extends Date {}; new D(1e12)', 'Object.assign(new Date(1e12), { a: 1 })', 'new Date(NaN)']) {
                let { w } = fakeTable({ types })
                assert.equal(await getRej(w.insert({ id: other(code) })), bad)
            }
        })

        it('isForeignNative: true only for a value whose prototype is exactly the one of the same built-in class of another context', function() {
            for (let [c, C] of [['new Date(0)', Date], ['new Map()', Map], ['new Set()', Set], ['new ArrayBuffer(1)', ArrayBuffer], ['new SharedArrayBuffer(1)', SharedArrayBuffer], ['new Uint8Array(1)', Uint8Array], ['new BigInt64Array(1)', BigInt64Array], ['new DataView(new ArrayBuffer(1))', DataView]]) {
                assert.equal(isForeignNative(other(c), C), true, c)
            }
            let fake = other('let p = Object.create(Date.prototype, { constructor: { value: Date } }); Object.setPrototypeOf(new Date(0), p)')
            for (let [v, C] of [
                [new Date(0), Date],
                [new (class D extends Date {})(0), Date],
                [other('class D extends Date {}; new D(0)'), Date],
                [other('Object.setPrototypeOf(new Date(0), null)'), Date],
                [other('new Map()'), Date],
                [Object.setPrototypeOf(new Date(0), new Proxy(Date.prototype, { getOwnPropertyDescriptor: () => assert.fail('asked') })), Date],
                [fake, Date],
                [new Uint8Array(1), Uint8Array],
                [Buffer.from('a'), Uint8Array],
                [other('class E extends Uint8Array {}; new E(1)'), Uint8Array],
            ]) {
                assert.equal(isForeignNative(v, C), false)
            }
        })

        it('copyRows, copyForEvent: a subclass made in another context keeps its class; a plain value of a built-in class gets the class of this context', function() {
            let r = copyRows([{ a: other('new Map([[1, 2]])'), b: other('class M extends Map {}; new M([[1, 2]])') }])[0]
            for (let v of [r, copyForEvent(r)[0]]) {
                assert.deepEqual([v.a instanceof Map, v.b instanceof Map, v.b.size], [true, false, 1])
            }
        })

    })


    describe('changed right after the call', function() {

        let texts = (sent) => sent().map((q) => [q.text, q.values])

        for (let op of ['select', 'delAll']) {
            it(`control: ${op}: the condition: changed values, added and removed keys have no effect`, async function() {
                let give = () => ({ id: { $in: ['a'] }, v: 1, d: new Date(5) })
                let ref = fakeTable()
                await ref.w[op](give())
                let { w, sent } = fakeTable()
                let find = give()
                let p = w[op](find)
                find.id.$in.push('b')
                find.v = 2
                find.d.setTime(9)
                find.other = 1
                delete find.id
                await p
                assert.deepEqual(texts(sent), texts(ref.sent))
            })
        }

        it('control: select: the order', async function() {
            let ref = fakeTable()
            await ref.w.select({}, { id: 'asc', v: 'desc' })
            let { w, sent } = fakeTable()
            let order = { id: 'asc', v: 'desc' }
            let p = w.select({}, order)
            order.id = 'desc'
            order.w = 'asc'
            delete order.v
            await p
            assert.deepEqual(texts(sent), texts(ref.sent))
        })

        it('control: selectByPk: a Date', async function() {
            let { w, sent } = fakeTable()
            let d = new Date(1e12)
            let p = w.selectByPk(d)
            d.setTime(5)
            await p
            assert.deepEqual(sent()[0].values, [new Date(1e12)])
        })

        it('control: del: the rows, their keys and the array', async function() {
            let { w, deleted } = fakeTable()
            let data = [{ id: 'a' }, { id: 'b' }, { id: 5 }]
            let p = w.del(data)
            data[0].id = 'c'
            delete data[1].id
            data[2].id = 6
            data.push({ id: 'd' })
            data.reverse()
            assert.equal((await p).length, 3)
            assert.deepEqual(deleted(), [['a'], ['b'], ['5']])
        })

        it('control: the options of insert and save', async function() {
            let { w, rows } = fakeTable()
            let a = { returnList: true }
            let p = w.insert({ id: 'a' }, a)
            a.returnList = false
            assert.deepEqual(await p, [{ n: 1, nInserted: 1, ok: 1 }])
            let b = { autoInsert: false }
            p = w.save({ id: 'b' }, b)
            delete b.autoInsert
            assert.equal((await p)[0].n, 0)
            b = {}
            p = w.save({ id: 'c' }, b)
            b.autoInsert = false
            assert.equal((await p)[0].nInserted, 1)
            assert.deepEqual(rows(), [{ id: 'a' }, { id: 'c' }])
        })

    })

})
