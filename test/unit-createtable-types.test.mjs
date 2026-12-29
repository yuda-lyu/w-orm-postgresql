import assert from 'assert'
import vm from 'vm'
import { fakeOf, build, runOp } from './tools/fakePg.mjs'


//規則帳本 R21(createTable 之欄位型別推定)與 R22(訊息不回顯呼叫端輸入)(假驅動, 不連線、不需docker; 真資料庫之型別與讀回見api-returnlist-pk T1):
//  Y1 數值: int32內為INTEGER, int32外而int64內為BIGINT, 逾int64、Infinity、-Infinity、NaN、非整數為DOUBLE PRECISION
//  Y2 Date: 真Date(含自有屬性、子類別、null原型、跨realm)為TIMESTAMPTZ; 無效Date於送出任何語句之前以固定詞彙拒絕
//  Y3 字串: ISO字串須為實際存在之時刻才為TIMESTAMPTZ, 其餘(含+08:00、僅日期、不存在之日期時間)為TEXT
//  Y4 其他維持: 布林、null、物件、陣列、undefined
//  Y5 訊息不回顯: createTable樣本非有效物件之訊息為固定詞彙, select與selectByPk之結果型別防禦訊息為固定詞彙


//typeOf, 以樣本{ id: 1, v: <值> }建表, 取DDL中欄v之型別; 無效時回傳{ rej }
let typeOf = async (v) => {
    let F = fakeOf({})
    let r = await runOp(build(F), (w) => w.createTable('tdiag', 'id', { id: 1, v }))
    if (r.has) {
        return { rej: r.rej.message, calls: F.calls, evs: r.evs }
    }
    let ddl = F.calls.find((t) => /^CREATE TABLE/.test(t))
    let m = /\n {2}"v" ([A-Z ]+?)(,|\n)/.exec(ddl)
    assert.ok(m !== null, ddl)
    return m[1]
}


describe('Y1 createTable: number types', function() {
    let cases = [
        [0, 'INTEGER'], [1, 'INTEGER'], [-1, 'INTEGER'], [-0, 'INTEGER'], [2147483647, 'INTEGER'], [-2147483648, 'INTEGER'],
        [2147483648, 'BIGINT'], [-2147483649, 'BIGINT'], [3e9, 'BIGINT'], [2 ** 53, 'BIGINT'], [2 ** 62, 'BIGINT'],
        [2 ** 63 - 1024, 'BIGINT'], [-(2 ** 63) + 1024, 'BIGINT'],
        [2 ** 63, 'DOUBLE PRECISION'], [-(2 ** 63), 'DOUBLE PRECISION'], [-(2 ** 63) - 2048, 'DOUBLE PRECISION'], [1e20, 'DOUBLE PRECISION'], [Number.MAX_VALUE, 'DOUBLE PRECISION'],
        [Infinity, 'DOUBLE PRECISION'], [-Infinity, 'DOUBLE PRECISION'], [NaN, 'DOUBLE PRECISION'],
        [1.5, 'DOUBLE PRECISION'], [-0.5, 'DOUBLE PRECISION'], [Number.MIN_VALUE, 'DOUBLE PRECISION'],
    ]
    cases.forEach(([v, expect]) => {
        it(`${Object.is(v, -0) ? '-0' : String(v)} is ${expect}`, async function() {
            assert.strictEqual(await typeOf(v), expect)
        })
    })

    //R21 之 BIGINT 不變式: 凡被推為BIGINT之數值, 其十進位文字(驅動以文字綁定數值)必落在int64內; -2^63之String為-9223372036854776000而逾下界, 故不為BIGINT
    it('every number typed BIGINT has a decimal text inside int64 (the bind text must be accepted by a BIGINT column)', async function() {
        let lo = -(2n ** 63n)
        let hi = 2n ** 63n - 1n
        let edge = [2 ** 63 - 1024, 2 ** 63 - 2048, -(2 ** 63) + 1024, -(2 ** 63) + 2048, -(2 ** 63), 2 ** 63, 2147483648, -2147483649]
        let nBig = 0
        for (let v of edge) {
            if (await typeOf(v) === 'BIGINT') {
                let b = BigInt(String(v))
                assert.ok(b >= lo && b <= hi, `${String(v)} typed BIGINT but its text is outside int64`)
                nBig++
            }
        }
        assert.ok(nBig >= 5, `the edge set must contain BIGINT values (${nBig})`) //鑑別力前提: 邊界集內須確有被推為BIGINT者
        assert.ok(BigInt(String(-(2 ** 63))) < lo, 'premise: the text of -2^63 is below int64 (so it must not be BIGINT)')
    })

    it('a numeric string is TEXT (not a number): the sample type follows the JS type of the value', async function() {
        assert.strictEqual(await typeOf('123'), 'TEXT')
        assert.strictEqual(await typeOf('3000000000'), 'TEXT')
    })
})


describe('Y2 createTable: Date', function() {
    class MyDate extends Date {}
    let decorated = new Date('2025-01-01T10:00:00Z')
    decorated.extra = 1
    let nullProto = new Date('2025-01-01T10:00:00Z')
    Object.setPrototypeOf(nullProto, null)
    let cross = vm.runInNewContext('new Date(1735725600000)')
    let valid = [
        ['a valid Date', new Date('2025-01-01T10:00:00Z')],
        ['the epoch', new Date(0)],
        ['a Date before 1970', new Date('1900-01-01T00:00:00Z')],
        ['a subclass instance', new MyDate('2025-01-01T10:00:00Z')],
        ['a Date with an own property', decorated],
        ['a null-prototype Date', nullProto],
        ['a cross-realm Date', cross],
    ]
    valid.forEach(([name, v]) => {
        it(`${name} is TIMESTAMPTZ`, async function() {
            assert.strictEqual(await typeOf(v), 'TIMESTAMPTZ')
        })
    })

    let invalid = [
        ['an invalid Date', new Date('x')],
        ['an invalid subclass instance', new MyDate(NaN)],
        ['an invalid cross-realm Date', vm.runInNewContext('new Date(NaN)')],
    ]
    invalid.forEach(([name, v]) => {
        it(`${name} fails createTable with a fixed message before any statement (no connection)`, async function() {
            let r = await typeOf(v)
            assert.strictEqual(r.rej, 'invalid createTable: invalid date value at [1]')
            assert.deepStrictEqual(r.calls, [])
            assert.strictEqual(r.evs.length, 1)
            assert.strictEqual(r.evs[0].e, 'invalid createTable: invalid date value at [1]')
        })
    })

    it('a Date whose own valueOf / toISOString throw is still just a Date: its methods are never called', async function() {
        let d = new Date('2025-01-01T10:00:00Z')
        d.valueOf = () => {
            throw new Error('called valueOf')
        }
        d.toISOString = () => {
            throw new Error('called toISOString')
        }
        d.getTime = () => {
            throw new Error('called getTime')
        }
        assert.strictEqual(await typeOf(d), 'TIMESTAMPTZ')
    })

    it('a Proxy around a Date is not a Date (JSONB, as any other object)', async function() {
        assert.strictEqual(await typeOf(new Proxy(new Date(), {})), 'JSONB')
    })
})


describe('Y3 createTable: ISO strings', function() {
    let ts = [
        '2025-01-01T10:00:00Z', '2025-01-01T10:00:00', '2025-01-01T10:00:00.123Z', '2025-01-01T10:00:00.123456', '2025-01-01T10:00:00.1234567891Z',
        '2024-02-29T00:00:00Z', '2000-02-29T23:59:59Z', '2025-12-31T23:59:59Z', '2025-01-01T00:00:00Z', '0001-01-01T00:00:00Z', '9999-12-31T23:59:59Z',
    ]
    ts.forEach((s) => {
        it(`${s} (a moment that exists) is TIMESTAMPTZ`, async function() {
            assert.strictEqual(await typeOf(s), 'TIMESTAMPTZ')
        })
    })

    let text = [
        '2026-02-30T10:00:00Z', '2023-02-29T00:00:00Z', '1900-02-29T00:00:00Z', '2025-04-31T00:00:00Z', '2025-13-01T00:00:00Z', '2025-00-10T00:00:00Z', '2025-01-00T00:00:00Z',
        '2025-01-01T24:00:00Z', '2025-01-01T23:60:00Z', '2025-01-01T23:59:60Z', '0000-01-01T00:00:00Z',
        '2025-01-01T10:00:00+08:00', '2025-01-01T10:00:00.5+08:00', '2025-01-01T10:00:00-05:00', '2025-01-01', '2025-01-01 10:00:00', '2025-01-01T10:00Z',
        '', 'abc', ' 2025-01-01T10:00:00Z', '2025-01-01T10:00:00Z ', '2025-01-01T10:00:00Z\n', '2025-01-01T10:00:00ZZ',
    ]
    text.forEach((s) => {
        it(`${JSON.stringify(s)} is TEXT`, async function() {
            assert.strictEqual(await typeOf(s), 'TEXT')
        })
    })
})


describe('Y4 createTable: other values keep their types', function() {
    let cases = [
        [true, 'BOOLEAN'], [false, 'BOOLEAN'], [null, 'TEXT'], [undefined, 'JSONB'], [{ a: 1 }, 'JSONB'], [[1, 2], 'JSONB'], [[], 'JSONB'], [Buffer.from('a'), 'JSONB'],
    ]
    cases.forEach(([v, expect]) => {
        it(`${JSON.stringify(v)} is ${expect}`, async function() {
            assert.strictEqual(await typeOf(v), expect)
        })
    })
})


describe('Y5 messages do not echo the caller input', function() {
    let secret = 'SECRET-VALUE-7731'

    it('createTable: a sample that is not an effective object is rejected with a fixed message, whatever its text is', async function() {
        class Bad {
            toString() {
                return secret
            }
        }
        let withText = Object.create({ toString: () => secret })
        let samples = [secret, 5, true, Symbol(secret), Object.create(null), new Bad(), withText, [secret], [5], [], {}]
        for (let s of samples) {
            let r = await runOp(build(fakeOf({})), (w) => w.createTable('tdiag', 'id', s))
            assert.ok(r.has, String(typeof s))
            assert.strictEqual(r.rej.message, 'invalid createTable: sample is not an effective object')
            assert.ok(!r.rej.message.includes(secret))
            assert.strictEqual(r.evs.length, 1)
            assert.strictEqual(r.evs[0].e, 'invalid createTable: sample is not an effective object')
        }
    })

    it('createTable: the error event still carries the given sample as data (readable but invalid input, unchanged)', async function() {
        let w = build(fakeOf({}))
        let got = []
        w.on('error', (m, d, e) => got.push({ m, d, e }))
        await w.createTable('tdiag', 'id', secret).catch(() => {})
        assert.strictEqual(got.length, 1)
        assert.strictEqual(got[0].d, secret)
    })

    it('select: a result without rows array is rejected with a fixed message (no condition echoed)', async function() {
        let F = fakeOf({ query: () => ({ rows: undefined, rowCount: 0 }) })
        let r = await runOp(build(F), (w) => w.select({ id: secret }))
        assert.ok(r.rej instanceof Error, 'rejects with an Error object like every other function')
        assert.strictEqual(r.rej.message, 'can not select by find')
        assert.strictEqual(r.evs[0].e, 'can not select by find')
    })

    it('selectByPk: a result without rows array is rejected with a fixed message (no key echoed)', async function() {
        let F = fakeOf({ query: () => ({ rows: undefined, rowCount: 0 }) })
        let r = await runOp(build(F), (w) => w.selectByPk(secret))
        assert.strictEqual(r.rej.message, 'can not select by pk')
        assert.strictEqual(r.evs[0].e, 'can not select by pk')
    })
})


describe('Y6 createTable never sends a zero-column table, even when the keys of the sample change between two reads', function() {
    //樣本為Proxy: 第j次讀取自有鍵清單(ownKeys陷阱)時回傳空清單, 其餘回傳真實鍵; j取遍createTable期間讀取之全部次數
    //(iseobj判定、欄位讀取等不論哪一次讀到空清單, 皆不得送出零欄之CREATE TABLE: 任一次判定後之欄位以實際讀得之欄位為準)
    it('for every read that returns no keys: the statement is never sent with zero columns', async function() {
        let calls = 0
        let failAt = Infinity
        let mkSample = () => new Proxy({ id: 1, v: 'a' }, {
            ownKeys(t) {
                calls++
                return calls === failAt ? [] : Reflect.ownKeys(t)
            },
        })
        let fixedMsgs = ['invalid createTable: sample is not an effective object', 'invalid sample: must be a readable value']
        calls = 0
        let r0 = await runOp(build(fakeOf({})), (w) => w.createTable('tdiag', 'id', mkSample()))
        assert.strictEqual(r0.has, false)
        let total = calls
        assert.ok(total >= 2, `reads: ${total}`)
        let nRej = 0
        for (let j = 1; j <= total; j++) {
            calls = 0
            failAt = j
            let F = fakeOf({})
            let r = await runOp(build(F), (w) => w.createTable('tdiag', 'id', mkSample()))
            let ddl = F.calls.find((t) => /^CREATE TABLE/.test(t))
            if (ddl === undefined) {
                nRej++
                assert.strictEqual(r.has, true, `read ${j}`)
                //拒絕一律為固定詞彙(不回顯樣本之任何文字)
                assert.ok(fixedMsgs.includes(r.rej.message), `read ${j}: ${r.rej.message}`)
                continue
            }
            assert.ok(/\(\n {2}"/.test(ddl), `read ${j}: ${JSON.stringify(ddl)}`) //至少一欄
        }
        assert.ok(nRej >= 1, 'at least one read must have been turned into a rejection (the check is exercised)')
    })
})


describe('Y7 createTable: the primary key must be a key of the sample (R9)', function() {
    let msg = 'invalid createTable: the primary key must be a key of the sample'

    for (let [nm, pk, sample, opt] of [
        ['pk given', 'key', { id: 1, v: 'a' }, {}],
        ['pk of the constructor', undefined, { key: 1, v: 'a' }, {}],
        ['the default pk', null, { id: 1 }, { pk: undefined }],
        ['another case', 'ID', { id: 1 }, {}],
        ['in an array', 'key', [{ id: 1 }, { key: 1 }], {}],
        ['only on the prototype', 'id', Object.assign(Object.create({ id: 1 }), { v: 1 }), {}],
    ]) {
        it(`${nm}: rejected before connecting, one error event with the given sample`, async function() {
            let F = fakeOf({})
            let w = build(F, opt)
            let got = []
            w.on('error', (m, d, e) => got.push([m, d === sample, e]))
            let r = await runOp(w, (w) => w.createTable('tdiag', pk, sample))
            assert.strictEqual(r.has, true)
            assert.ok(r.rej instanceof Error)
            assert.strictEqual(r.rej.message, msg)
            assert.deepStrictEqual(got, [['createTable', true, msg]])
            assert.deepStrictEqual(F.calls, [])
        })
    }

    it('control: other reasons to reject come first; a sample that has the key is created with it as the primary key', async function() {
        for (let [args, want] of [
            [['bad;name', 'key', { id: 1 }], 'invalid createTable: invalid table name'],
            [['tdiag', 'bad pk', { id: 1 }], 'invalid createTable: invalid pk name'],
            [['tdiag', 'key', { 'bad key': 1 }], 'invalid createTable: unsupported column name at [0]'],
            [['tdiag', 'key', { id: new Date(NaN) }], 'invalid createTable: invalid date value at [0]'],
            [['tdiag', 'key', {}], 'invalid createTable: sample is not an effective object'],
        ]) {
            assert.strictEqual((await runOp(build(fakeOf({})), (w) => w.createTable(...args))).rej.message, want)
        }
        let F = fakeOf({})
        assert.deepStrictEqual((await runOp(build(F), (w) => w.createTable('tdiag', undefined, { v: 1, id: undefined }))).ok, { ok: 1 })
        assert.ok(F.calls.some((t) => /\n {2}"id" JSONB PRIMARY KEY/.test(t)))
    })
})
