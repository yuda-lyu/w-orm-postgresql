import assert from 'assert/strict'
import { spawnSync } from 'child_process'
import pgUtils from 'pg/lib/utils.js'
import { copyForEvent } from '../src/copyRows.mjs'
import { columnTypes, unfitOf } from '../src/cvWrite.mjs'
import { fakeOf, build, runOp } from './tools/fakePg.mjs'


//rulebook R26: insert、insertBulk、save之值為undefined之欄視為未給; save以存入後之內容判定是否相同; 給定之欄整個取代現值
//rulebook R27: 一批之列以陣列之元素為單位([row, row]為兩列, [{}]為一列沒有主鍵之資料); 沒有資料時仍檢核選項; save同批同主鍵依輸入次序套用
//rulebook R28: 列之第一層欄位為ArrayBuffer、SharedArrayBuffer者以其位元組存入; 為Blob(含File)者明確失敗; JSON、JSONB欄收到之陣列以JSON存入;
//  數值、日期、布林欄之位元組值與BYTEA欄之陣列會存成他值, 明確失敗; 錯誤訊息指出列與欄(S77)
//  欄名超過63位元組者會被伺服器截短而指到他欄, 明確失敗(S78); 寫入途中發出之事件所帶之列為獨立之複本(S79); 呼叫端之資料於呼叫當下複製, select之快取亦不與外部共用內容(S80)
//  以假pg.Client驗送出之語句與回傳(不連線, 不需docker); 真PostgreSQL之儲存內容另見api-write-safety
//  標red者於修改前為紅, 標control者修改前後皆同


let NOPK = (k = 0) => `invalid id: primary key is missing at [data[${k}].id]`
let UNREADABLE = (nm) => `invalid ${nm}: must be a readable value`

let revoked = () => {
    let r = Proxy.revocable({}, {})
    r.revoke()
    return r.proxy
}

let OID = {
    'text': 25,
    'int8': 20,
    'json': 114,
    'jsonb': 3802,
    'bytea': 17,
    'varchar': 1043,
    'uuid': 2950,
    'unknown': 99999,
    'bool': 16,
    'int2': 21,
    'int4': 23,
    'oid': 26,
    'float4': 700,
    'float8': 701,
    'numeric': 1700,
    'money': 790,
    'date': 1082,
    'time': 1083,
    'timetz': 1266,
    'timestamp': 1114,
    'timestamptz': 1184,
    'interval': 1186,
    'int4[]': 1007,
    'text[]': 1009,
    'jsonb[]': 3807,
}

//mk, 實例與假驅動; row為預讀所得之列(null為查無), oids為其欄型別, cols為資料表之欄型別(未給時欄同row, 型別同oids), ups為UPSERT所回傳之inserted(null為未回傳列), upd為UPDATE所回傳之modified(null為查無)
let mk = ({ row = null, oids = {}, cols = null, ups = true, upd = true, opt = {} } = {}) => {
    let fields = Object.keys(cols || row || {}).map((name) => ({ name, dataTypeID: OID[(cols || oids)[name] || 'text'] }))
    let Fake = fakeOf({
        query: (t) => {
            if (t === TYPES) {
                return { rows: [], fields, rowCount: 0 }
            }
            if (t.startsWith('select')) {
                return { rows: row === null ? [] : [row], fields, rowCount: row === null ? 0 : 1 }
            }
            if (t.startsWith('insert')) {
                return ups === null ? { rows: [], rowCount: 0 } : { rows: [{ inserted: ups }], rowCount: 1 }
            }
            if (t.startsWith('update')) {
                return upd === null ? { rows: [], rowCount: 0 } : { rows: [{ modified: upd }], rowCount: 1 }
            }
            return undefined
        },
    })
    let w = build(Fake, opt)
    return { Fake, w }
}

//sent, 實際送出之語句與參數(交易控制除外)
let sent = (Fake) => Fake.raw.filter((q) => typeof q !== 'string' && !/^(BEGIN|COMMIT|ROLLBACK)/.test(q.text)).map((q) => [q.text, q.values])

//errs, error事件之[操作別, 訊息]
let errs = (evs) => evs.map((v) => [v.m, v.e instanceof Error ? v.e.message : v.e])

let SEL = 'select * from "tdiag" as "$t" where "id" = $1'

//TYPES, insert、insertBulk查各欄型別之語句(只於有陣列或位元組值時送出)
let TYPES = 'select * from "tdiag" limit 0'

//wire, 驅動就綁定值實際送出之內容(真驅動之prepareValue)
let wire = pgUtils.prepareValue

//expRej, 整批reject、error事件恰一次、不連線
let expRej = (r, op, msg, Fake) => {
    assert.equal(r.has, true, `${op}: 應reject而實際resolve ${JSON.stringify(r.ok)}`)
    assert.equal(r.rej.message, msg)
    assert.deepEqual(errs(r.evs), [[op, msg]])
    assert.deepEqual(Fake.calls, [])
}


describe('unit-rowinput: the element of the array is the unit of a row (R27)', function() {

    for (let autoInsert of [undefined, true, false]) {
        it(`red: save([{}]), autoInsert ${autoInsert}: one row without a primary key, rejected as a whole without connecting`, async function() {
            let { Fake, w } = mk()
            expRej(await runOp(w, (w) => w.save([{}], { autoInsert })), 'save', NOPK(), Fake)
        })
    }

    for (let op of ['insert', 'insertBulk']) {
        it(`red: ${op}([{}]): one row without a primary key, rejected as a whole without connecting`, async function() {
            let { Fake, w } = mk()
            expRej(await runOp(w, (w) => w[op]([{}])), op, NOPK(), Fake)
        })
    }

    it('red: insert([{}], { returnList: true }): rejected in the same way', async function() {
        let { Fake, w } = mk()
        expRej(await runOp(w, (w) => w.insert([{}], { returnList: true })), 'insert', NOPK(), Fake)
    })

    it('red: del([{}]): ok 0 with err for that row, like the same element of a longer array', async function() {
        let bad = (k) => ({ n: 0, nDeleted: 0, ok: 0, err: NOPK(k) })
        let a = mk()
        let r = await runOp(a.w, (w) => w.del([{}]))
        assert.deepEqual(r.ok, [bad(0)])
        assert.deepEqual(errs(r.evs), [['del', NOPK()]])
        assert.deepEqual(a.Fake.calls, [])
        let b = mk()
        assert.deepEqual((await runOp(b.w, (w) => w.del([{}, {}]))).ok, [bad(0), bad(1)])
    })

    it('red: a lone row that has no own enumerable field in any other form is treated like [{}]', async function() {
        let forms = [
            Object.create(null),
            Object.create({ id: 'a' }),
            Object.defineProperty({}, 'id', { value: 'a', enumerable: false }),
            { [Symbol('id')]: 'a' },
        ]
        for (let v of forms) {
            for (let op of ['insert', 'insertBulk', 'save']) {
                let { Fake, w } = mk()
                expRej(await runOp(w, (w) => w[op]([v])), op, NOPK(), Fake)
            }
        }
    })

    it('control: a lone {} outside an array, [] and data of other types are no data', async function() {
        for (let v of [{}, [], null, undefined, 5, 'x']) {
            for (let [op, want] of [['insert', { n: 0, nInserted: 0, ok: 1 }], ['insertBulk', { n: 0, nInserted: 0, ok: 1 }], ['save', []], ['del', []]]) {
                let { Fake, w } = mk()
                let r = await runOp(w, (w) => w[op](v))
                assert.deepEqual(r.ok, want, `${op} ${JSON.stringify(v)}`)
                assert.deepEqual(errs(r.evs), [])
                assert.deepEqual(Fake.calls, [])
            }
        }
    })

    //makes, 未帶主鍵之各種形態
    let makes = [
        ['no id key', () => ({ name: 'x' })],
        ['id undefined', () => ({ id: undefined, name: 'x' })],
        ['id null', () => ({ id: null, name: 'x' })],
        ['id empty string', () => ({ id: '', name: 'x' })],
    ]
    for (let [nm, make] of makes) {
        for (let op of ['insert', 'insertBulk', 'save']) {
            it(`control: ${op}([row, row]), ${nm}: this package supplies no primary key, the whole batch is rejected`, async function() {
                let { Fake, w } = mk()
                let row = make()
                let r = await runOp(w, (w) => w[op]([row, row]))
                assert.equal(r.has, true)
                assert.match(r.rej.message, /^invalid id: /)
                assert.equal(r.evs.length, 1)
                assert.deepEqual(Fake.calls, [])
                assert.deepEqual(row, make()) //呼叫端之物件不被補值
            })
        }
    }

})


describe('unit-rowinput: options are checked also when there is no data (R27)', function() {

    let empties = [['[]', []], ['{}', {}], ['null', null], ['undefined', undefined], ['5', 5]]
    let thrower = (k) => Object.defineProperty({}, k, {
        enumerable: true,
        get() {
            throw new Error('S3cretPw')
        },
    })

    for (let [nm, v] of empties) {

        it(`red: save(${nm}): an unreadable option or option.autoInsert rejects like it does with data`, async function() {
            for (let [option, msg] of [[revoked(), UNREADABLE('option')], [thrower('autoInsert'), UNREADABLE('option.autoInsert')]]) {
                for (let data of [v, { id: 'a', name: 'x' }]) {
                    let { Fake, w } = mk()
                    expRej(await runOp(w, (w) => w.save(data, option)), 'save', msg, Fake)
                }
            }
        })

        it(`control: insert(${nm}): an unreadable option or option.returnList rejects like it does with data`, async function() {
            for (let [option, msg] of [[revoked(), UNREADABLE('option')], [thrower('returnList'), UNREADABLE('option.returnList')]]) {
                for (let data of [v, { id: 'a', name: 'x' }]) {
                    let { Fake, w } = mk()
                    expRej(await runOp(w, (w) => w.insert(data, option)), 'insert', msg, Fake)
                }
            }
        })

        it(`control: save(${nm}): options that are accepted with data give the empty result`, async function() {
            for (let option of [undefined, {}, null, 5, { autoInsert: false }, { autoInsert: revoked() }]) {
                let { Fake, w } = mk()
                let r = await runOp(w, (w) => w.save(v, option))
                assert.deepEqual(r.ok, [])
                assert.deepEqual(r.evs, [])
                assert.deepEqual(Fake.calls, [])
            }
        })

    }

    it('control: unreadable data comes before the option in save', async function() {
        let { Fake, w } = mk()
        expRej(await runOp(w, (w) => w.save(revoked(), revoked())), 'save', UNREADABLE('data'), Fake)
    })

})


describe('unit-rowinput: a field whose value is undefined is not given (R26)', function() {

    for (let op of ['insert', 'insertBulk']) {
        it(`control: ${op}: the column is left out, or gets DEFAULT when another row gives it`, async function() {
            let a = mk()
            await runOp(a.w, (w) => w[op]({ id: 'a', name: undefined, v: 1 }))
            assert.match(sent(a.Fake)[0][0], /^insert into "tdiag" \("id", "v"\) values \(\$1, \$2\)/)
            assert.deepEqual(sent(a.Fake)[0][1], ['a', 1])
            let b = mk()
            await runOp(b.w, (w) => w[op]([{ id: 'a', name: undefined }, { id: 'b', name: 'n' }]))
            assert.match(sent(b.Fake)[0][0], /values \(\$1, DEFAULT\), \(\$2, \$3\)/)
        })
    }

    for (let autoInsert of [true, false]) {

        it(`red: save, autoInsert ${autoInsert}: undefined fields next to unchanged fields are not a change and nothing is sent`, async function() {
            let { Fake, w } = mk({ row: { id: 'a', name: 'n', v: 'x' } })
            let r = await runOp(w, (w) => w.save({ id: 'a', name: undefined, v: 'x' }, { autoInsert }))
            assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 1 }])
            assert.deepEqual(r.evs, [])
            assert.deepEqual(sent(Fake), [[SEL, ['a']]])
        })

        it(`red: save, autoInsert ${autoInsert}: only undefined fields: ok 1, nModified 0 and nothing is sent`, async function() {
            let { Fake, w } = mk({ row: { id: 'a', name: 'n' } })
            let r = await runOp(w, (w) => w.save({ id: 'a', name: undefined, other: undefined }, { autoInsert }))
            assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 1 }])
            assert.deepEqual(r.evs, [])
            assert.deepEqual(sent(Fake), [[SEL, ['a']]])
        })

        it(`control: save, autoInsert ${autoInsert}: the other fields are written, the undefined one is not in the statement`, async function() {
            let { Fake, w } = mk({ row: { id: 'a', name: 'n', v: 'x' }, ups: false })
            let v = { id: 'a', name: undefined, v: 'y' }
            let r = await runOp(w, (w) => w.save(v, { autoInsert }))
            assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 1, ok: 1 }])
            assert.ok(!sent(Fake)[1][0].includes('"name"'))
            assert.deepEqual(Object.keys(v), ['id', 'name', 'v']) //呼叫端之物件不被改寫
        })

        it(`control: save, autoInsert ${autoInsert}: null is a value and is compared and written`, async function() {
            let { Fake, w } = mk({ row: { id: 'a', name: 'n' }, ups: false })
            let r = await runOp(w, (w) => w.save({ id: 'a', name: null }, { autoInsert }))
            assert.equal(r.ok[0].nModified, 1)
            assert.equal(sent(Fake).length, 2)
            let b = mk({ row: { id: 'a', name: null } })
            let s = await runOp(b.w, (w) => w.save({ id: 'a', name: null }, { autoInsert }))
            assert.equal(s.ok[0].nModified, 0)
            assert.equal(sent(b.Fake).length, 1)
        })

    }

    it('control: save, autoInsert false, no such row and only undefined fields: n is 0', async function() {
        let { Fake, w } = mk()
        let r = await runOp(w, (w) => w.save({ id: 'a', name: undefined }, { autoInsert: false }))
        assert.deepEqual(r.ok, [{ n: 0, nInserted: 0, nModified: 0, ok: 1 }])
        assert.deepEqual(sent(Fake), [[SEL, ['a']]])
    })

    it('control: save, a new row with only undefined fields is inserted with its primary key only', async function() {
        let { Fake, w } = mk()
        let r = await runOp(w, (w) => w.save({ id: 'a', name: undefined }))
        assert.equal(r.ok[0].nInserted, 1)
        assert.match(sent(Fake)[1][0], /^insert into "tdiag" as "\$t" \("id"\) values \(\$1\) ON CONFLICT \("id"\) DO NOTHING|^insert into "tdiag" \("id"\) values \(\$1\) ON CONFLICT \("id"\) DO NOTHING/)
    })

})


describe('unit-rowinput: save compares with what is stored (R26)', function() {

    //sames, [說明, 欄型別, 現值(驅動讀回), 待寫入值]: 可由預讀確定相同者, 不送出寫入語句
    let sames = [
        ['BIGINT read back as text, number given', 'int8', '5', 5],
        ['BIGINT read back as text, bigint given', 'int8', '9007199254740993', 9007199254740993n],
        ['TEXT, number given', 'text', '5', 5],
        ['TEXT, boolean given', 'text', 'true', true],
        ['JSONB, nested undefined key', 'jsonb', { a: 1 }, { a: 1, b: undefined }],
        ['JSONB, undefined and NaN in a nested array', 'jsonb', { a: [null, null, 1] }, { a: [undefined, NaN, 1] }],
        ['JSONB, nested Date', 'jsonb', { d: '2020-01-01T00:00:00.000Z' }, { d: new Date('2020-01-01T00:00:00.000Z') }],
        ['JSON, nested undefined key', 'json', { a: { b: 1 } }, { a: { b: 1, c: undefined } }],
        ['JSONB, a toJSON method', 'jsonb', { k: 1 }, { toJSON: () => ({ k: 1 }) }],
        ['JSONB, undefined and NaN in an array', 'jsonb', [null, null, 1], [undefined, NaN, 1]],
        ['JSON, undefined key in an array', 'json', [{ a: 1 }], [{ a: 1, b: undefined }]],
        ['BYTEA, ArrayBuffer given', 'bytea', Buffer.from([1, 2]), new Uint8Array([1, 2]).buffer],
    ]
    for (let [nm, type, cur, v] of sames) {
        for (let autoInsert of [true, false]) {
            it(`red: ${nm}, autoInsert ${autoInsert}: nModified 0 and nothing is sent`, async function() {
                let { Fake, w } = mk({ row: { id: 'a', c: cur }, oids: { c: type }, ups: false })
                let r = await runOp(w, (w) => w.save({ id: 'a', c: v }, { autoInsert }))
                assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 1 }])
                assert.deepEqual(sent(Fake), [[SEL, ['a']]])
            })
        }
    }

    //diffs, [說明, 欄型別, 現值, 待寫入值, 修改前是否為紅]: 不能由預讀確定相同者, 一律送出語句由資料庫判定
    let circ = { a: 1 }
    circ.me = circ
    let diffs = [
        ['another value', 'text', '5', 6],
        ['null stored, text null given', 'text', null, 'null'],
        ['text stored, null given', 'text', 'null', null],
        ['TEXT holding JSON text, object given', 'text', '{"a":1}', { a: 1 }],
        ['JSONB, a key less', 'jsonb', { a: 1, b: 2 }, { a: 1 }],
        ['JSONB, a shorter nested array', 'jsonb', { a: [1, 2] }, { a: [1] }],
        ['JSONB, text given: numbers may exceed the precision of JS', 'jsonb', { a: 1 }, '{"a":1}'],
        ['JSONB null read back as null, object whose JSON is null given', 'jsonb', null, { toJSON: () => null }],
        ['JSONB, another array given', 'jsonb', [1], [1, 2]],
        ['JSONB, a string that equals the stored string: the string given is JSON text', 'jsonb', '5', '5', true],
        ['JSON, a string that equals the stored string', 'json', 'abc', 'abc', true],
        ['an array column, undefined given where null is stored', 'text[]', [null], [undefined]],
        ['JSONB, toPostgres given: the driver does not send it as JSON', 'jsonb', { a: 1 }, { a: 1, toPostgres: () => '{"a":2}' }],
        ['JSONB, cannot be serialized', 'jsonb', { a: 1 }, circ],
        ['a column that the table does not have', 'text', undefined, 'x'],
    ]
    for (let [nm, type, cur, v, red] of diffs) {
        for (let autoInsert of [true, false]) {
            it(`${red ? 'red' : 'control'}: ${nm}, autoInsert ${autoInsert}: the statement is sent`, async function() {
                let row = cur === undefined ? { id: 'a' } : { id: 'a', c: cur }
                let { Fake, w } = mk({ row, oids: { c: type }, ups: false })
                let r = await runOp(w, (w) => w.save({ id: 'a', c: v }, { autoInsert }))
                assert.equal(r.ok[0].nModified, 1)
                assert.equal(sent(Fake).length, 2)
            })
        }
    }

    it('red: autoInsert true: the statement lets PostgreSQL skip the update when the stored content would not change', async function() {
        let { Fake, w } = mk({ row: { id: 'a', d: 'x', e: 'y' }, ups: null })
        let r = await runOp(w, (w) => w.save({ id: 'a', d: '2020-01-01', e: 'z' }))
        assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 1 }]) //未回傳列: 未更新
        assert.deepEqual(r.evs, [])
        assert.equal(sent(Fake)[1][0], 'insert into "tdiag" as "$t" ("id", "d", "e") values ($1, $2, $3) ON CONFLICT ("id") DO UPDATE SET "d" = EXCLUDED."d", "e" = EXCLUDED."e" WHERE ROW("$t"."d", "$t"."e")::record *<> ROW(EXCLUDED."d", EXCLUDED."e")::record RETURNING (xmax = 0) AS inserted')
    })

    it('red: autoInsert false: the statement tells whether the stored content changed, in the same statement', async function() {
        let wants = [[true, { n: 1, nInserted: 0, nModified: 1, ok: 1 }], [false, { n: 1, nInserted: 0, nModified: 0, ok: 1 }], [null, { n: 0, nInserted: 0, nModified: 0, ok: 1 }]]
        for (let [upd, want] of wants) {
            let { Fake, w } = mk({ row: { id: 'a', d: 'x', e: 'y' }, upd })
            let r = await runOp(w, (w) => w.save({ id: 'a', d: '2020-01-01', e: 'z' }, { autoInsert: false }))
            assert.deepEqual(r.ok, [want])
            assert.deepEqual(r.evs, [])
            assert.deepEqual(sent(Fake), [[SEL, ['a']], ['update "tdiag" as "$t" set "d" = $1, "e" = $2 from (select "d", "e" from "tdiag" where "id" = $3 for no key update) as "$o" where "$t"."id" = $3 returning ROW("$o"."d", "$o"."e")::record *<> ROW("$t"."d", "$t"."e")::record as modified', ['2020-01-01', 'z', 'a']]])
        }
    })

    it('control: autoInsert false, a column that the table does not have: a plain update, so that the error names the table', async function() {
        let { Fake, w } = mk({ row: { id: 'a', d: 'x' } })
        await runOp(w, (w) => w.save({ id: 'a', d: 'x', zz: 1 }, { autoInsert: false }))
        assert.match(sent(Fake)[1][0], /^update "tdiag" set "d" = \$1, "zz" = \$2 where "id" = \$3/)
    })

    it('control: only the strict false of option.autoInsert keeps a missing row from being inserted', async function() {
        for (let [v, want] of [[false, 0], [undefined, 1], [null, 1], [0, 1], ['', 1], ['false', 1], [true, 1]]) {
            let { w } = mk()
            let r = await runOp(w, (w) => w.save({ id: 'a', name: 'x' }, { autoInsert: v }))
            assert.equal(r.ok[0].nInserted, want, String(v))
        }
    })

    it('control: rows of one batch with the same primary key are applied in the order given, one statement after the other', async function() {
        let { Fake, w } = mk()
        await runOp(w, (w) => w.save([{ id: 'a', name: '1' }, { id: 'a', v: '2' }, { id: 'a', name: '3' }]))
        assert.deepEqual(sent(Fake).filter(([t]) => t.startsWith('insert')).map(([, vs]) => vs), [['a', '1'], ['a', '2'], ['a', '3']])
    })

})


describe('unit-rowinput: an ArrayBuffer or a SharedArrayBuffer in a field is stored as its bytes (R28)', function() {

    let shared = (bs) => {
        let v = new SharedArrayBuffer(bs.length)
        new Uint8Array(v).set(bs)
        return v
    }
    let kinds = [
        ['ArrayBuffer', new Uint8Array([1, 0, 255]).buffer, [1, 0, 255]],
        ['an empty ArrayBuffer', new ArrayBuffer(0), []],
        ['SharedArrayBuffer', shared([1, 0, 255]), [1, 0, 255]],
        ['an empty SharedArrayBuffer', shared([]), []],
    ]
    let ops = [
        ['insert', (w, v) => w.insert(v), {}],
        ['insert, returnList', (w, v) => w.insert(v, { returnList: true }), {}],
        ['insertBulk', (w, v) => w.insertBulk(v), {}],
        ['save, new row', (w, v) => w.save(v), {}],
        ['save, existing row', (w, v) => w.save(v), { row: { id: 'a', b: null }, ups: false }],
        ['save, autoInsert false', (w, v) => w.save(v, { autoInsert: false }), { row: { id: 'a', b: null } }],
    ]
    for (let [on, op, s] of ops) {
        for (let [nm, v, bs] of kinds) {
            it(`red: ${on}: ${nm}`, async function() {
                let { Fake, w } = mk(s)
                let row = { id: 'a', b: v }
                let r = await runOp(w, (w) => op(w, row))
                assert.equal(r.has, false)
                assert.deepEqual(r.evs, [])
                let vs = sent(Fake).pop()[1].filter((x) => Buffer.isBuffer(x))
                assert.deepEqual(vs, [Buffer.from(bs)])
                assert.equal(row.b, v) //呼叫端之物件不被改寫
            })
        }
    }

    it('red: the change event carries the row as it was written', async function() {
        let { w } = mk({ opt: {} })
        let got = null
        w.on('change', (m, d) => {
            got = d
        })
        await w.insert({ id: 'a', b: new Uint8Array([1]).buffer, c: 1 })
        assert.deepEqual(got, [{ id: 'a', b: Buffer.from([1]), c: 1 }])
    })

    it('red: a row that lodash can not copy is not modified, and keeps its other fields', async function() {
        class Tagged {
            constructor(b) {
                this.id = 'a'
                this.b = b
                this.c = NaN
            }

            get [Symbol.toStringTag]() {
                return 'Tagged'
            }
        }
        let { Fake, w } = mk()
        let row = new Tagged(new Uint8Array([7]).buffer)
        await w.insert([row])
        assert.ok(row.b instanceof ArrayBuffer)
        assert.deepEqual(sent(Fake).pop()[1], ['a', Buffer.from([7]), NaN])
    })

    it('control: views are left to the driver, which sends exactly the part that they show', async function() {
        let mem = new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9]).buffer
        let want = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])
        for (let [nm, v] of [
            ['Uint8Array', new Uint8Array(mem, 8, 8)],
            ['Uint16Array', new Uint16Array(mem, 8, 4)],
            ['Float64Array', new Float64Array(mem, 8, 1)],
            ['BigInt64Array', new BigInt64Array(mem, 8, 1)],
            ['DataView', new DataView(mem, 8, 8)],
            ['Buffer', Buffer.from(mem, 8, 8)],
        ]) {
            let { Fake, w } = mk()
            await w.insert({ id: 'a', b: v })
            assert.deepEqual(wire(sent(Fake).pop()[1][1]), want, nm)
        }
    })

    it('control: inside an object the bytes are what JSON.stringify gives', async function() {
        let { Fake, w } = mk()
        await w.insert({ id: 'a', j: { b: Buffer.from([1]), u: new Uint8Array([1]), m: new Uint8Array([1]).buffer } })
        assert.deepEqual(JSON.parse(wire(sent(Fake)[0][1][1])), { b: { type: 'Buffer', data: [1] }, u: { 0: 1 }, m: {} })
    })

})


describe('unit-rowinput: a Blob in a field is an error (R28)', function() {

    let MSG = (k, c = 'b') => `invalid data: a Blob can not be stored at [data[${k}].${c}]`
    let blobs = [
        ['Blob', () => new Blob(['BLOB-TEXT'])],
        ['an empty Blob', () => new Blob([])],
        ['File', () => new File(['BLOB-TEXT'], 'BLOB-NAME.txt')],
    ]
    for (let [nm, make] of blobs) {

        for (let op of ['insert', 'insertBulk']) {
            it(`red: ${op}: ${nm} rejects the whole batch without connecting`, async function() {
                let a = mk()
                expRej(await runOp(a.w, (w) => w[op]({ id: 'a', b: make() })), op, MSG(0), a.Fake)
                let b = mk()
                expRej(await runOp(b.w, (w) => w[op]([{ id: 'a' }, { id: 'b', x: 1, b: make() }])), op, MSG(1), b.Fake)
            })
        }

        for (let autoInsert of [true, false]) {
            it(`red: save, autoInsert ${autoInsert}: ${nm} fails that row only`, async function() {
                let bad = (k) => ({ n: 1, nInserted: 0, nModified: 0, ok: 0, err: MSG(k) })
                let { Fake, w } = mk({ row: { id: 'a', x: 1 }, ups: false })
                let r = await runOp(w, (w) => w.save([{ id: 'b', b: make() }, { id: 'a', x: 2 }], { autoInsert }))
                assert.deepEqual(r.ok, [bad(0), { n: 1, nInserted: 0, nModified: 1, ok: 1 }])
                assert.deepEqual(errs(r.evs), [['save', MSG(0)]])
                assert.equal(sent(Fake).length, 2)
                //無其他待處理之筆者不連線
                let b = mk()
                let s = await runOp(b.w, (w) => w.save({ id: 'b', b: make() }, { autoInsert }))
                assert.deepEqual(s.ok, [bad(0)])
                assert.deepEqual(b.Fake.calls, [])
            })
        }

    }

    it('red: the message names the first such field of the row; a control character in the name is replaced', async function() {
        for (let [row, c] of [
            [{ id: 'a', x: 1, c2: new Blob([]), c1: new Blob([]) }, 'c2'],
            [{ 'id': 'a', 'a b"c': new Blob([]) }, 'a b"c'],
            [{ 'id': 'a', '': new Blob([]) }, ''],
            [{ 'id': 'a', 'a\r\nb': new Blob([]) }, 'a??b'],
        ]) {
            let { Fake, w } = mk()
            expRej(await runOp(w, (w) => w.insert(row)), 'insert', MSG(0, c), Fake)
        }
    })

    it('control: a Blob that provides its own content (toJSON, toPostgres) is stored as that content', async function() {
        for (let [k, want] of [['toJSON', '{"k":1}'], ['toPostgres', 'text']]) {
            let v = new Blob(['x'])
            v[k] = () => (k === 'toJSON' ? { k: 1 } : 'text')
            let { Fake, w } = mk()
            let r = await runOp(w, (w) => w.insert({ id: 'a', b: v }))
            assert.equal(r.has, false, k)
            assert.equal(wire(sent(Fake)[0][1][1]), want)
        }
    })

    it('control: a field whose value is not a Blob but looks like one is stored', async function() {
        let { Fake, w } = mk()
        await w.insert({ id: 'a', b: { size: 1, type: 't', [Symbol.toStringTag]: 'Blob' } })
        assert.equal(wire(sent(Fake)[0][1][1]), '{"size":1,"type":"t"}')
    })

    it('control: the primary key is checked before the fields', async function() {
        let { Fake, w } = mk()
        expRej(await runOp(w, (w) => w.insert({ b: new Blob([]) })), 'insert', NOPK(), Fake)
    })

})


describe('unit-rowinput: bytes in a numeric, date or boolean column, and an array in a BYTEA column, are an error (R28)', function() {

    let MSG = (what, k, c = 'b') => `invalid data: ${what} can not be stored at [data[${k}].${c}]`
    let bytes = {
        'Buffer': () => Buffer.from('1234'),
        'an empty Buffer': () => Buffer.alloc(0),
        'Uint8Array': () => new Uint8Array([0, 0, 0, 5]),
        'DataView': () => new DataView(new ArrayBuffer(8)),
        'ArrayBuffer': () => new ArrayBuffer(4),
        'SharedArrayBuffer': () => new SharedArrayBuffer(4),
    }
    //bads, [欄型別, 值之名稱, 各種值]
    let bads = [
        ...['bool', 'int2', 'int4', 'int8', 'oid', 'float4', 'float8', 'numeric', 'money', 'date', 'time', 'timetz', 'timestamp', 'timestamptz', 'interval'].map((tp) => [tp, 'bytes', bytes]),
        ['bytea', 'an array', { '[1, 2, 255]': () => [1, 2, 255], '[]': () => [], '["a"]': () => ['a'] }],
    ]
    let cols = (tp) => ({ id: 'text', x: 'text', b: tp })

    for (let [tp, what, values] of bads) {

        for (let op of ['insert', 'insertBulk']) {
            it(`red: ${op}: ${what} in a column of type ${tp}: the whole call rejects, no write statement is sent`, async function() {
                for (let [nm, make] of Object.entries(values)) {
                    let { Fake, w } = mk({ cols: cols(tp) })
                    let data = [{ id: 'a' }, { id: 'b', x: 'y', b: make() }]
                    let r = await runOp(w, (w) => w[op](data))
                    assert.equal(r.rej?.message, MSG(what, 1), nm)
                    assert.deepEqual(errs(r.evs), [[op, MSG(what, 1)]], nm)
                    assert.deepEqual(Fake.calls, ['new', 'connect', TYPES, 'end'], nm)
                    assert.deepEqual(data[1].b, make(), nm)
                }
            })
        }

        for (let autoInsert of [true, false]) {
            it(`red: save, autoInsert ${autoInsert}: ${what} in a column of type ${tp}: that row fails, the others are saved`, async function() {
                for (let [nm, make] of Object.entries(values)) {
                    let { Fake, w } = mk({ cols: cols(tp), row: { id: 'a', x: 'old', b: null }, ups: false })
                    let r = await runOp(w, (w) => w.save([{ id: 'a', x: 'y', b: make() }, { id: 'a', x: 'z' }], { autoInsert }))
                    assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 0, err: MSG(what, 0) }, { n: 1, nInserted: 0, nModified: 1, ok: 1 }], nm)
                    assert.deepEqual(errs(r.evs), [['save', MSG(what, 0)]], nm)
                    assert.deepEqual(sent(Fake).map(([t]) => t.slice(0, 6)), ['select', 'select', autoInsert ? 'insert' : 'update'], nm)
                }
            })
        }

    }

    it('red: save: the row fails also when it does not exist', async function() {
        for (let autoInsert of [true, false]) {
            let { w } = mk({ cols: cols('int4') })
            let r = await runOp(w, (w) => w.save({ id: 'a', b: Buffer.from('1234') }, { autoInsert }))
            assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 0, err: MSG('bytes', 0) }])
        }
    })

    it('red: save: the error event of such a row holds a copy of that row only', async function() {
        let { w } = mk({ cols: cols('int4') })
        let ds = []
        w.on('error', (m, d) => ds.push(d))
        let row = { id: 'b', b: Buffer.from('1234') }
        await w.save([{ id: 'a', x: 'y' }, row])
        assert.deepEqual(ds, [[row]])
        assert.ok(ds[0][0] !== row)
    })

    for (let op of ['insert', 'insertBulk', 'save']) {
        it(`red: ${op}: the message names the column, the first of the row when there are several`, async function() {
            for (let [row, what, c] of [
                [{ id: 'a', t: Buffer.from('x'), n: Buffer.from('1234'), b: [1] }, 'bytes', 'n'],
                [{ id: 'a', t: ['x'], b: [1], n: Buffer.from('1234') }, 'an array', 'b'],
                [{ 'id': 'a', 'a b"c': new Uint8Array(4) }, 'bytes', 'a b"c'],
            ]) {
                let { w } = mk({ cols: { 'id': 'text', 't': 'text', 'n': 'int4', 'b': 'bytea', 'a b"c': 'date' } })
                let r = await runOp(w, (w) => w[op]([{ id: 'z' }, row]))
                assert.deepEqual(errs(r.evs), [[op, MSG(what, 1, c)]])
            }
        })
    }

    it('red: the types of the columns are looked up only for the fields that hold bytes or an array', function() {
        let n = 0
        let names = Array.from({ length: 64 }, (_, i) => `c${i}`)
        let types = columnTypes(names.map((name) => ({ name, dataTypeID: 23 })))
        let counted = {
            get: (k) => {
                n++
                return types.get(k)
            },
        }
        let row = Object.fromEntries(names.map((k) => [k, 1]))
        assert.equal(unfitOf(row, counted), null)
        assert.equal(n, 0)
        assert.deepEqual(unfitOf({ ...row, c1: Buffer.from('1234') }, counted), { what: 'bytes', col: 'c1' })
        assert.equal(n, 1)
        assert.equal(unfitOf({ ...row, zz: Buffer.from('1234') }, counted), null)
    })

    it('control: a value that brings its own toPostgres is sent as that returns it, whatever the column', async function() {
        let { Fake, w } = mk({ cols: cols('int4') })
        let r = await runOp(w, (w) => w.insert({ id: 'a', b: { toPostgres: () => Buffer.from('1234') } }))
        assert.deepEqual([r.has, r.evs], [false, []])
        assert.deepEqual(wire(sent(Fake).pop()[1][1]), Buffer.from('1234'))
    })

    for (let op of ['insert', 'insertBulk']) {
        it(`control: ${op}: the row is sent as before when the driver reports no columns`, async function() {
            let Fake = fakeOf({ query: (t) => (t === TYPES ? { rows: [], rowCount: 0 } : (t.startsWith('insert') ? { rows: [], rowCount: 1 } : undefined)) })
            let r = await runOp(build(Fake), (w) => w[op]({ id: 'a', b: Buffer.from('1234') }))
            assert.deepEqual([r.ok, r.evs], [{ n: 1, nInserted: 1, ok: 1 }, []])
        })
    }

    for (let op of ['insert', 'insertBulk', 'save']) {
        it(`control: ${op}: bytes in a column of another type, and an array in a column that is not BYTEA, are sent as before`, async function() {
            for (let tp of ['bytea', 'text', 'varchar', 'uuid', 'json', 'jsonb', 'unknown']) {
                let { Fake, w } = mk({ cols: cols(tp) })
                let r = await runOp(w, (w) => w[op]([{ id: 'a', b: Buffer.from('1234'), x: [1] }]))
                assert.deepEqual([r.has, r.evs], [false, []], tp)
                assert.deepEqual(sent(Fake).pop()[1], ['a', Buffer.from('1234'), [1]], tp)
            }
        })
    }

    it('control: a value in a numeric column that is not bytes, and a field that is undefined, are sent as before', async function() {
        let { Fake, w } = mk({ cols: cols('int4') })
        await w.insert([{ id: 'a', b: 5, x: Buffer.from('x') }, { id: 'b', b: null }, { id: 'c', b: undefined }])
        assert.deepEqual(sent(Fake).pop()[1], ['a', 5, Buffer.from('x'), 'b', 'c'])
    })

})


describe('unit-rowinput: a field name longer than 63 bytes is an error (R28)', function() {

    let MSG = (k) => `invalid data key: column name is too long (> 63 bytes) at [data[${k}].<invalid key>]`
    //names, [欄名, 位元組數]; 伺服器以UTF-8之位元組數計, 超過63者只取前段而可能指到他欄
    let names = [
        ['n'.repeat(63), 63],
        ['n'.repeat(64), 64],
        ['中'.repeat(21), 63],
        ['中'.repeat(21) + 'x', 64],
        ['x' + '中'.repeat(21), 64],
        ['é'.repeat(31) + 'x', 63],
        ['é'.repeat(32), 64],
        ['😀'.repeat(15) + 'xyz', 63],
        ['😀'.repeat(16), 64],
        ['a b"'.repeat(16), 64],
        ['n'.repeat(5000), 5000],
    ]

    for (let [name, len] of names) {
        let nm = `${JSON.stringify(name.slice(0, 2))}..., ${len} bytes`
        let bad = len > 63

        for (let op of ['insert', 'insertBulk']) {
            it(`${bad ? 'red' : 'control'}: ${op}: ${nm}`, async function() {
                assert.equal(Buffer.byteLength(name, 'utf8'), len)
                let { Fake, w } = mk()
                let r = await runOp(w, (w) => w[op]([{ id: 'a' }, { id: 'b', x: 1, [name]: 'v' }]))
                if (bad) {
                    expRej(r, op, MSG(1), Fake)
                    return
                }
                assert.deepEqual([r.has, r.evs], [false, []])
                assert.deepEqual(sent(Fake).pop()[1], ['a', 'b', 1, 'v'])
            })
        }

        it(`${bad ? 'red' : 'control'}: save: ${nm}`, async function() {
            let { Fake, w } = mk({ row: { id: 'a', x: 1 }, ups: false })
            let r = await runOp(w, (w) => w.save([{ id: 'b', [name]: 'v' }, { id: 'a', x: 2 }]))
            let ok = { n: 1, nInserted: 0, nModified: 1, ok: 1 }
            if (bad) {
                assert.deepEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 0, err: MSG(0) }, ok])
                assert.deepEqual(errs(r.evs), [['save', MSG(0)]])
                assert.equal(sent(Fake).length, 2)
                return
            }
            assert.deepEqual([r.ok, r.evs.filter((v) => v.e), sent(Fake).length], [[ok, ok], [], 4])
        })

    }

    it('control: save, autoInsert false: such a name rejects the whole call without connecting, like every name that is not an identifier', async function() {
        let { Fake, w } = mk()
        let r = await runOp(w, (w) => w.save([{ id: 'a' }, { id: 'b', ['n'.repeat(64)]: 1 }], { autoInsert: false }))
        expRej(r, 'save', 'invalid data[1]: column name is too long (> 63 bytes)', Fake)
    })

    it('control: such a name whose value is undefined is not given', async function() {
        let { Fake, w } = mk()
        let r = await runOp(w, (w) => w.insert({ id: 'a', ['n'.repeat(64)]: undefined }))
        assert.equal(r.has, false)
        assert.deepEqual(sent(Fake).pop()[1], ['a'])
    })

    it('red: a row whose other field is a Blob: the name is checked first', async function() {
        let { Fake, w } = mk()
        expRej(await runOp(w, (w) => w.insert({ id: 'a', b: new Blob([]), ['n'.repeat(64)]: 1 })), 'insert', MSG(0), Fake)
    })

})


describe('unit-rowinput: the rows given to the events during a write are copies (R28)', function() {

    let kinds = {
        'Buffer': () => Buffer.from('12345678'),
        'Uint8Array': () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
        'BigInt64Array': () => new BigInt64Array([5n]),
        'DataView': () => new DataView(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer),
        'ArrayBuffer': () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
        'SharedArrayBuffer': () => {
            let v = new SharedArrayBuffer(8)
            new Uint8Array(v).set([1, 2, 3, 4, 5, 6, 7, 8])
            return v
        },
    }
    let viewOf = (v) => (ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : Buffer.from(v))
    let zero = (v) => viewOf(v).fill(0)
    let hex = (v) => viewOf(v).toString('hex')

    for (let [nm, make] of Object.entries(kinds)) {
        for (let how of ['bytes in a numeric column', 'a field name that is too long']) {
            it(`${nm === 'BigInt64Array' || !how.startsWith('bytes') ? 'red' : 'control'}: save: a listener that overwrites the ${nm} of a failed row (${how}) does not change the row that is written after it`, async function() {
                let v = make()
                let { Fake, w } = mk({ cols: { id: 'text', n: 'int4', b: 'bytea' } })
                let ds = []
                w.on('error', (m, d) => {
                    ds.push(d[0])
                    zero(Object.values(d[0])[1])
                })
                let r = await w.save([{ id: 'a', [how.startsWith('bytes') ? 'n' : 'n'.repeat(64)]: v }, { id: 'b', b: v }])
                assert.deepEqual(r.map((v) => v.ok), [0, 1])
                assert.equal(ds.length, 1)
                assert.deepEqual([hex(wire(sent(Fake).pop()[1][1])), hex(v)], [hex(make()), hex(make())])
            })
        }
    }

    //spy, 記下各事件之[事件, 操作別, 該列之位元組, 訊息]後將該列之位元組清零
    let spy = (w) => {
        let evs = []
        for (let ev of ['change', 'error']) {
            w.on(ev, (mode, data, res) => {
                if (data.length === 1) {
                    evs.push([ev, mode, data[0].id, hex(data[0].b), res])
                    zero(data[0].b)
                }
            })
        }
        return evs
    }

    for (let [nm, make] of Object.entries(kinds)) {
        let red = nm === 'BigInt64Array' ? 'red' : 'control'

        it(`${red}: save: a listener that overwrites the ${nm} of a new row, or of a row that PostgreSQL refused, does not change the rows after it`, async function() {
            let v = make()
            let want = hex(v)
            let n = 0
            let Fake = fakeOf({
                query: (t) => {
                    if (t.startsWith('select')) {
                        return { rows: [], fields: [{ name: 'id', dataTypeID: 25 }, { name: 'b', dataTypeID: 17 }], rowCount: 0 }
                    }
                    return ++n === 2 ? { throws: new Error('refused') } : { rows: [{ inserted: true }], rowCount: 1 }
                },
            })
            let w = build(Fake)
            let evs = spy(w)
            let r = await w.save([{ id: 'a', b: v }, { id: 'b', b: v }, { id: 'c', b: v }])
            assert.deepEqual(r.map((v) => v.ok), [1, 0, 1])
            let ins = { n: 1, nInserted: 1, nModified: 0, ok: 1 }
            assert.deepEqual(evs, [['change', 'insert', 'a', want, ins], ['error', 'save', 'b', want, 'refused'], ['change', 'insert', 'c', want, ins]])
            assert.deepEqual(sent(Fake).filter(([t]) => t.startsWith('insert')).map(([, vs]) => hex(wire(vs[1]))), [want, want, want])
            assert.equal(hex(v), want)
        })

        it(`${red}: del: a listener that overwrites the ${nm} of a failed row changes neither the rows after it nor what was given`, async function() {
            let v = make()
            let want = hex(v)
            let Fake = fakeOf({ query: (t) => (t.startsWith('delete') ? { throws: new Error('refused') } : undefined) })
            let w = build(Fake)
            let evs = spy(w)
            let r = await w.del([{ b: v }, { id: 'b', b: v }, { id: 'c', b: v }])
            assert.deepEqual(r.map((v) => v.ok), [0, 0, 0])
            assert.deepEqual(evs, [['error', 'del', undefined, want, NOPK()], ['error', 'del', 'b', want, 'refused'], ['error', 'del', 'c', want, 'refused']])
            assert.equal(hex(v), want)
        })

    }

    //SITES, [呼叫, 各列]; 各列依序落在不同之發出處, 其最末之整批事件帶同一批之列
    let SITES = {
        'save: refused before connecting, refused for its column, inserted, refused by PostgreSQL': [
            (w, rows) => w.save(rows),
            [{ id: 'a', ['n'.repeat(64)]: 1 }, { id: 'b', n: Buffer.from('ab') }, { id: 'c', b: Buffer.from('cd') }, { id: 'd', b: Buffer.from('ef') }],
            [0, 0, 1, 0],
        ],
        'del: refused before connecting, refused by PostgreSQL, deleted': [
            (w, rows) => w.del(rows),
            [{ n: 1 }, { id: 'b', n: 2 }, { id: 'c', n: 3 }],
            [0, 0, 1],
        ],
    }
    for (let [nm, [run, rows, oks]] of Object.entries(SITES)) {
        it(`control: ${nm}: a listener that rewrites the row it receives does not change that row in the change event of the whole call`, async function() {
            let n = 0
            let Fake = fakeOf({
                query: (t) => {
                    if (t.startsWith('select')) {
                        return { rows: [], fields: [['id', 25], ['n', 23], ['b', 17]].map(([name, dataTypeID]) => ({ name, dataTypeID })), rowCount: 0 }
                    }
                    if (t.startsWith('insert')) {
                        return ++n === 2 ? { throws: new Error('refused') } : { rows: [{ inserted: true }], rowCount: 1 }
                    }
                    return t.startsWith('delete') ? (++n === 1 ? { throws: new Error('refused') } : { rows: [], rowCount: 1 }) : undefined
                },
            })
            let w = build(Fake)
            let textOf = (row) => Object.entries(row).map(([k, v]) => [k, Buffer.isBuffer(v) ? hex(v) : v])
            let want = rows.map(textOf)
            let singles = []
            let whole = []
            for (let ev of ['change', 'error']) {
                w.on(ev, (mode, data) => {
                    if (data.length > 1) {
                        whole.push(data.map(textOf))
                        return
                    }
                    singles.push(textOf(data[0]))
                    for (let k of Object.keys(data[0])) {
                        data[0][k] = 'rewritten'
                    }
                    data[0].more = 1
                })
            }
            let r = await run(w, rows)
            assert.deepEqual(r.map((v) => v.ok), oks)
            assert.deepEqual(singles, want.filter((v, k) => nm.startsWith('save') || oks[k] === 0)) //del成功者沒有逐筆事件
            assert.deepEqual(whole, [want])
            assert.deepEqual(rows.map(textOf), want)
        })
    }

    it('red: copyForEvent: a Buffer is copied also under the condition of the bundled dist, where cloneDeep of lodash shares its memory', function() {
        //打包後之lodash得見exports與module, 其cloneDeep即改以buffer.slice()複製Buffer; 於子行程造出相同條件, 並以cloneDeep之結果證明條件成立
        let code = `
            globalThis.exports = {}
            globalThis.module = { exports: globalThis.exports }
            let { default: cloneDeep } = await import('lodash-es/cloneDeep.js')
            let { copyForEvent } = await import(process.argv[1])
            let b = Buffer.from('ab')
            let [x, y] = [cloneDeep({ b }).b, copyForEvent({ b })[0].b]
            b.fill(0)
            console.log(JSON.stringify([x.toString('hex'), y.toString('hex')]))`
        let r = spawnSync(process.execPath, ['--input-type=module', '-e', code, new URL('../src/copyRows.mjs', import.meta.url).href], { encoding: 'utf8', timeout: 30000, windowsHide: true })
        assert.deepEqual([r.stdout.trim(), r.stderr], ['["0000","6162"]', ''])
    })

    for (let [nm, make] of Object.entries(kinds)) {
        for (let fn of ['insert', 'insertBulk', 'save']) {
            it(`${['BigInt64Array', 'SharedArrayBuffer'].includes(nm) ? 'red' : 'control'}: ${fn}: the caller overwrites a ${nm} right after the call, the row that is sent still holds the bytes of the call`, async function() {
                let v = make()
                let want = hex(v)
                let { Fake, w } = mk({ cols: { id: 'text', b: 'bytea' } })
                let pm = w[fn]([{ id: 'a', b: v }])
                zero(v)
                await pm
                assert.deepEqual(Fake.raw.flatMap((q) => q.values || []).filter((x) => ArrayBuffer.isView(x)).map(hex), [want])
            })
        }
    }

    it('red: under the condition of the bundled dist, the bytes given to insert, insertBulk and save, and the rows kept for select, are not shared with the caller', function() {
        //條件之造法同上一案; 假驅動記下送出之值
        let code = `
            globalThis.exports = {}
            globalThis.module = { exports: globalThis.exports }
            let { default: cloneDeep } = await import('lodash-es/cloneDeep.js')
            let { fakeOf, build } = await import(process.argv[1])
            let hex = (v) => Buffer.from(v).toString('hex')
            let x = Buffer.from('ab')
            let y = cloneDeep({ x }).x
            x.fill(0)
            let r = [hex(y)]
            let Fake = fakeOf({
                query: (t) => {
                    if (t.startsWith('insert')) {
                        return { rows: [{ inserted: true }], rowCount: 1 }
                    }
                    return t.startsWith('select') ? { rows: t.includes('limit 0') || Fake.empty ? [] : [{ id: 'a', b: Buffer.from('ab') }], fields: [], rowCount: 0 } : undefined
                },
            })
            Fake.empty = true
            let w = build(Fake, { useCache: true })
            for (let fn of ['insert', 'insertBulk', 'save']) {
                let b = Buffer.from('ab')
                let pm = w[fn]([{ id: 'a', b }])
                b.fill(0)
                await pm
            }
            r.push(...Fake.raw.flatMap((q) => q.values || []).filter((v) => Buffer.isBuffer(v)).map(hex))
            Fake.empty = false
            for (let i = 0; i < 3; i++) {
                let [row] = await w.select()
                r.push(hex(row.b))
                row.b.fill(0)
            }
            r.push(Fake.calls.filter((t) => t.startsWith('select') && !t.includes('limit 0')).length)
            console.log(JSON.stringify(r))`
        let r = spawnSync(process.execPath, ['--input-type=module', '-e', code, new URL('./tools/fakePg.mjs', import.meta.url).href], { encoding: 'utf8', timeout: 30000, windowsHide: true })
        assert.deepEqual([r.stdout.trim(), r.stderr], [JSON.stringify(['0000', '6162', '6162', '6162', '6162', '6162', '6162', 2]), '']) //2: save之預讀1次, 三次select只查詢1次
    })

    it('red: copyForEvent: the bytes of a row are copied, whatever holds them, and only the part that is shown', function() {
        let mem = new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9]).buffer
        let vs = [...Object.values(kinds).map((f) => f()), Buffer.from(mem, 8, 8), new Float64Array(mem, 8, 1), new DataView(mem, 8, 8), new ArrayBuffer(0), new SharedArrayBuffer(0)]
        for (let v of vs) {
            let want = hex(v)
            for (let get of [(r) => r.v, (r) => r.o[0]]) {
                let c = get(copyForEvent({ id: 'a', v, o: [v] })[0])
                assert.deepEqual([c, hex(c), Object.getPrototypeOf(c)], [v, want, Object.getPrototypeOf(v)])
                zero(c)
                assert.equal(hex(v), want)
            }
        }
        class Tagged {
            constructor() {
                this.id = 'a'
                this.b = Buffer.from('ab')
            }

            get [Symbol.toStringTag]() {
                return 'Tagged'
            }
        }
        let t = new Tagged()
        let r = copyForEvent(t)[0]
        assert.ok(r !== t && r.b !== t.b)
        assert.deepEqual({ ...r }, { id: 'a', b: Buffer.from('ab') })
        assert.equal(Object.getPrototypeOf(r), Tagged.prototype)
    })

})


describe('unit-rowinput: an array in a JSON column is stored as JSON (R28)', function() {

    let cols = { id: 'text', j: 'jsonb', k: 'json', n: 'int4[]', t: 'text[]', m: 'jsonb[]', s: 'text' }
    let arrays = [[], [1, 2], [{ a: 1 }], [[1], [2]], [null, 'x'], [undefined, 1], [new Date(0)], ['a"b', 'c\\d']]
    let show = (v) => JSON.stringify(v)

    let ops = [
        ['insert', (w, v) => w.insert(v), {}],
        ['insert, returnList', (w, v) => w.insert(v, { returnList: true }), {}],
        ['insertBulk', (w, v) => w.insertBulk(v), {}],
        ['save, new row', (w, v) => w.save(v), {}],
        ['save, existing row', (w, v) => w.save(v), { row: { id: 'a', j: 1, k: 1, n: null, t: null, m: null }, ups: false }],
        ['save, autoInsert false', (w, v) => w.save(v, { autoInsert: false }), { row: { id: 'a', j: 1, k: 1, n: null, t: null, m: null } }],
    ]
    for (let [on, op, s] of ops) {
        for (let v of arrays) {
            it(`red: ${on}: ${show(v)}`, async function() {
                let { Fake, w } = mk({ cols, ...s })
                let r = await runOp(w, (w) => op(w, { id: 'a', j: v, k: v, n: [1, 2], t: ['x', null], m: [{ a: 1 }], s: 5 }))
                assert.equal(r.has, false)
                assert.deepEqual(r.evs, [])
                let vs = sent(Fake).pop()[1].map((x) => wire(x)).filter((x) => x !== 'a')
                assert.deepEqual(vs, [show(v), show(v), '{"1","2"}', '{"x",NULL}', '{"{\\"a\\":1}"}', '5'])
            })
        }
    }

    for (let op of ['insert', 'insertBulk']) {

        it(`red: ${op}: the types of the columns are asked for once, before the transaction`, async function() {
            let { Fake, w } = mk({ cols })
            await w[op]([{ id: 'a' }, { id: 'b', j: [] }, { id: 'c', j: [1], n: [1] }])
            assert.deepEqual(Fake.calls.map((t) => t.slice(0, 30)), ['new', 'connect', TYPES, 'BEGIN', 'insert into "tdiag" ("id", "j"', 'COMMIT', 'end'])
        })

        it(`red: ${op}: the types of the columns are asked for once also when a field holds bytes`, async function() {
            for (let v of [Buffer.from('x'), new Uint8Array(2), new DataView(new ArrayBuffer(2)), new ArrayBuffer(2), new SharedArrayBuffer(2)]) {
                let { Fake, w } = mk({ cols })
                await w[op]([{ id: 'a' }, { id: 'b', s: v }, { id: 'c', s: v }])
                assert.deepEqual(Fake.calls.map((t) => t.slice(0, 30)), ['new', 'connect', TYPES, 'BEGIN', 'insert into "tdiag" ("id", "s"', 'COMMIT', 'end'])
            }
        })

        it(`control: ${op}: nothing is asked for when no field holds an array or bytes`, async function() {
            let { Fake, w } = mk({ cols })
            await w[op]([{ id: 'a', j: { a: [1], b: Buffer.from('x') }, s: 'x' }, { id: 'b', k: undefined, t: null, n: 1, s: new Date(0) }])
            assert.deepEqual(Fake.calls.map((t) => t.slice(0, 30)), ['new', 'connect', 'BEGIN', 'insert into "tdiag" ("id", "j"', 'COMMIT', 'end'])
        })

        it(`red: ${op}: an error of that statement rejects the call and nothing is written`, async function() {
            let e = Object.assign(new Error('permission denied for table tdiag'), { code: '42501' })
            let Fake = fakeOf({ query: (t) => (t === TYPES ? { throws: e } : undefined) })
            let r = await runOp(build(Fake), (w) => w[op]({ id: 'a', j: [] }))
            assert.equal(r.rej, e)
            assert.deepEqual(errs(r.evs), [[op, e.message]])
            assert.deepEqual(Fake.calls, ['new', 'connect', TYPES, 'end'])
        })

    }

    it('red: insert, returnList: the rows sent again one by one are converted too', async function() {
        let n = 0
        let Fake = fakeOf({
            query: (t) => {
                if (t === TYPES) {
                    return { rows: [], fields: [{ name: 'j', dataTypeID: 3802 }], rowCount: 0 }
                }
                return t.startsWith('insert') ? { rows: [], rowCount: n++ < 2 ? 1 : 0 } : undefined
            },
        })
        let r = await runOp(build(Fake), (w) => w.insert([{ id: 'a', j: [] }, { id: 'b', j: [1] }], { returnList: true }))
        assert.deepEqual(r.ok, [{ n: 1, nInserted: 1, ok: 1 }, { n: 1, nInserted: 0, ok: 1 }])
        assert.deepEqual(sent(Fake).filter(([t]) => t.startsWith('insert')).map(([, vs]) => vs.map((x) => wire(x))), [['a', '[]', 'b', '[1]'], ['a', '[]'], ['b', '[1]']])
    })

    for (let autoInsert of [true, false]) {
        it(`control: save, autoInsert ${autoInsert}: no other statement than the read before writing and the write`, async function() {
            let { Fake, w } = mk({ cols, row: { id: 'a', j: 1 }, ups: false })
            await w.save({ id: 'a', j: [1] }, { autoInsert })
            assert.equal(sent(Fake).length, 2)
            assert.equal(sent(Fake)[0][0], SEL)
        })
    }

    it('control: events carry the arrays as given', async function() {
        let { w } = mk({ cols })
        let got = []
        w.on('change', (m, d) => got.push(d))
        await w.insert({ id: 'a', j: [1] })
        await w.save({ id: 'a', j: [1] })
        assert.deepEqual(got[0], [{ id: 'a', j: [1] }])
        assert.deepEqual(got[1], [{ id: 'a', j: [1] }])
        let Fake = fakeOf({ query: (t) => (t === TYPES ? { rows: [], fields: [{ name: 'j', dataTypeID: 3802 }] } : t.startsWith('insert') ? { throws: new Error('x') } : undefined) })
        let evs = []
        let b = build(Fake)
        b.on('error', (m, d) => evs.push(d))
        await b.insert({ id: 'a', j: [1] }).catch(() => {})
        assert.deepEqual(evs, [[{ id: 'a', j: [1] }]])
    })

    it('control: a column that the table does not have is left to the write statement to report', async function() {
        let { Fake, w } = mk({ cols: { id: 'text' } })
        await w.insert({ id: 'a', zz: [1] })
        assert.deepEqual(sent(Fake).pop()[1], ['a', [1]])
    })

})
