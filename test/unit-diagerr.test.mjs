import util from 'util'
import assert from 'assert'
import { USER, PW, urlOf, leakErr, fakeOf, build, runOp, withDatePollution } from './tools/fakePg.mjs'
import { startFakePg, buildReal, okAct } from './tools/fakePgServer.mjs'
import { collectOp } from './tools/readableInputs.mjs'


//rulebook R18(依dspec〈診斷輸出與遮罩〉D3、wsemi R-DIAG-01): 對外錯誤值不含連線憑證之接線測試, 不連線、不需docker(假pg.Client逐一觸發各接縫與站點)
//  D3-a 外來值(驅動與後端之錯誤)經diag.err: 含憑證者為遮罩後之同類別副本(code等非秘密欄位保留), 無憑證者為原物件(身分不變); 單獨帳號不遮
//       使用端存取器與Proxy陷阱拋出之值(複製階段、option與樣本之讀取)不轉出, 一律本套件固定詞彙(第557項對齊A2、A3; F5、F6)
//  D3-b 本套件自身以固定詞彙組成之錯誤不經遮罩(對固定字串挖空會讓缺口反推短密碼): 密碼恰為其子字串時仍原樣
//  D3-c save與del逐筆結果之err、error事件之訊息引數皆與reject同源(接縫遮罩後之值), 不含憑證
//站點全集見sgud/rule/rulebook_diag.md〈R18〉之站點表; 下列各describe之編號(F1..F6、O1..)對應該表


let OPS = [
    ['createTable', (w) => w.createTable('tdiag', 'id', { id: 'x', v: 1 })],
    ['select', (w) => w.select({ id: 'a' })],
    ['selectByPk', (w) => w.selectByPk('a')],
    ['insert', (w) => w.insert({ id: 'a', v: 1 })],
    ['insertBulk', (w) => w.insertBulk([{ id: 'a', v: 1 }])],
    ['save', (w) => w.save({ id: 'a', v: 1 })],
    ['del', (w) => w.del({ id: 'a' })],
    ['delAll', (w) => w.delAll({ id: 'a' })],
]

let isTx = (t) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(t)
let isSelect = (t) => /^\s*select/i.test(t)

//textOf, 值之全部可見文字(含stack、自有屬性、不可列舉屬性), 供斷言不含憑證
let textOf = (v) => util.inspect(v, { depth: null, showHidden: true })

//noLeak, 不含密碼、帳號:密碼、整串連線字串(帳號單獨出現於對外錯誤值不遮, 故不檢)
let noLeak = (v, msg = '') => {
    let t = textOf(v)
    for (let s of [PW, `${USER}:${PW}`, urlOf()]) {
        assert.ok(t.indexOf(s) < 0, `${msg} 含憑證[${s}]: ${t.slice(0, 300)}`)
    }
}

//isLeakMasked, 遮罩後之副本: 同類別、code等非秘密欄位保留、帳號保留、憑證為***、非原物件
let isLeakMasked = (v, orig, msg = '') => {
    assert.ok(v instanceof Error && v !== orig, `${msg} 應為遮罩後之副本: ${textOf(v).slice(0, 200)}`)
    assert.strictEqual(v.code, '28P01', msg)
    assert.strictEqual(v.severity, 'FATAL', msg)
    assert.ok(v.message.indexOf('***') >= 0 && v.message.indexOf(`for user "${USER}"`) >= 0, `${msg} ${v.message}`)
    noLeak(v, msg)
}

//isLeakMaskedStr, 字串形態(save與del逐筆結果之err)
let isLeakMaskedStr = (v, msg = '') => {
    assert.strictEqual(typeof v, 'string', msg)
    assert.ok(v.indexOf('***') >= 0 && v.indexOf(`for user "${USER}"`) >= 0, `${msg} ${v}`)
    noLeak(v, msg)
}


describe('F1 pgClient: new pg.Client之同步拋出(驅動解析連線字串)為外來值', function() {

    for (let [name, run] of OPS) {
        it(`[${name}] 含憑證者reject遮罩副本、無憑證者reject原物件, 皆先發恰一次error事件(與連線失敗同一通道)`, async function() {
            let orig = leakErr()
            let r = await runOp(build(fakeOf({ nw: () => orig })), run)
            assert.ok(r.has, 'should reject')
            isLeakMasked(r.rej, orig, name)
            assert.deepStrictEqual(r.evs, [{ m: name, e: r.rej.message }], '恰一次, 訊息同reject之遮罩副本')
            let plain = new TypeError('Invalid URL')
            let r2 = await runOp(build(fakeOf({ nw: () => plain })), run)
            assert.strictEqual(r2.rej, plain, `${name} 無憑證者須為原物件`)
            assert.deepStrictEqual(r2.evs, [{ m: name, e: 'Invalid URL' }])
        })
    }

})


describe('F2 pgConnect: client.connect()之reject為外來值', function() {

    for (let [name, run] of OPS) {
        it(`[${name}] 含憑證之Error: reject與error事件之訊息皆遮罩, code保留; 無憑證者原物件; 字串reject亦遮罩`, async function() {
            let orig = leakErr()
            let r = await runOp(build(fakeOf({ conn: () => orig })), run)
            isLeakMasked(r.rej, orig, name)
            assert.strictEqual(r.evs.length, 1, `${name} error事件`)
            assert.strictEqual(typeof r.evs[0].e, 'string')
            assert.ok(r.evs[0].e.indexOf('***') >= 0, r.evs[0].e)
            noLeak(r.evs[0].e, `${name} 事件`)
            assert.strictEqual(r.evs[0].m, name)

            let plain = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })
            let r2 = await runOp(build(fakeOf({ conn: () => plain })), run)
            assert.strictEqual(r2.rej, plain, `${name} 無憑證者須為原物件(身分不變)`)

            let r3 = await runOp(build(fakeOf({ conn: () => `failed ${PW} ${urlOf()}/app` })), run)
            assert.strictEqual(typeof r3.rej, 'string')
            assert.ok(r3.rej.indexOf('***') >= 0 && r3.rej.indexOf('failed') === 0, r3.rej)
            noLeak(r3.rej, `${name} 字串`)
        })
    }

})


describe('F3 pgRun: client.query()之reject為外來值', function() {

    //首個非交易語句reject: del為逐筆結果之err(resolve), 其餘皆以Error物件reject
    let shapes = { createTable: 'err', select: 'err', selectByPk: 'err', insert: 'err', insertBulk: 'err', save: 'err', del: 'row', delAll: 'err' }

    for (let [name, run] of OPS) {
        it(`[${name}] 首個語句reject含憑證之錯誤(${shapes[name]}): 對外值與error事件皆遮罩`, async function() {
            let orig = leakErr()
            let r = await runOp(build(fakeOf({ query: (t) => (isTx(t) ? undefined : { throws: orig }) })), run)
            if (shapes[name] === 'row') {
                assert.ok(!r.has, 'del之資料庫錯誤為逐筆結果, 不reject')
                assert.strictEqual(r.ok.length, 1)
                assert.strictEqual(r.ok[0].ok, 0)
                isLeakMaskedStr(r.ok[0].err, `${name} 逐筆err`)
                assert.strictEqual(r.evs.length, 1)
                assert.strictEqual(r.evs[0].e, r.ok[0].err, '事件之訊息與逐筆err同源')
                return
            }
            assert.ok(r.has, 'should reject')
            isLeakMasked(r.rej, orig, name)
            assert.strictEqual(r.evs.length, 1)
            assert.strictEqual(r.evs[0].e, r.rej.message, '事件之訊息為字串且與reject同源')
            noLeak(r.evs[0].e, `${name} 事件`)
            assert.ok(r.evs[0].e.indexOf('***') >= 0, r.evs[0].e)
        })
    }

    it('insert、insertBulk之BEGIN失敗: reject為遮罩副本(交易控制語句亦為驅動呼叫)', async function() {
        for (let run of [OPS[3][1], OPS[4][1]]) {
            let orig = leakErr()
            let r = await runOp(build(fakeOf({ query: (t) => (t === 'BEGIN' ? { throws: orig } : undefined) })), run)
            isLeakMasked(r.rej, orig, 'BEGIN')
            noLeak(r.evs[0].e, 'BEGIN事件')
        }
    })

    it('insert、insertBulk之COMMIT失敗: ROLLBACK照送, reject為遮罩副本; ROLLBACK自身reject含憑證者被吞下(不成為unhandledRejection, 不取代原錯誤)', async function() {
        let bad = []
        let fn = (e) => bad.push(e)
        process.on('unhandledRejection', fn)
        try {
            for (let run of [OPS[3][1], OPS[4][1]]) {
                let orig = leakErr()
                let Fake = fakeOf({ query: (t) => (t === 'COMMIT' ? { throws: orig } : t === 'ROLLBACK' ? { throws: leakErr() } : undefined) })
                let r = await runOp(build(Fake), run)
                isLeakMasked(r.rej, orig, 'COMMIT')
                assert.ok(Fake.calls.includes('ROLLBACK'))
            }
            await new Promise((resolve) => setTimeout(resolve, 20))
        }
        finally {
            process.off('unhandledRejection', fn)
        }
        assert.deepStrictEqual(bad.map(String), [])
    })

    it('save: 預讀之select失敗為整批reject(遮罩副本); 預讀成功而寫入失敗為逐筆err(autoInsert為true之INSERT與為false之UPDATE兩路徑), 皆遮罩且與error事件同源', async function() {
        let orig = leakErr()
        let r = await runOp(build(fakeOf({ query: (t) => (isSelect(t) ? { throws: orig } : undefined) })), (w) => w.save({ id: 'a', v: 1 }))
        isLeakMasked(r.rej, orig, 'save預讀')

        //autoInsert為true: 預讀查無列, INSERT ... ON CONFLICT失敗
        let r2 = await runOp(build(fakeOf({ query: (t) => (isSelect(t) ? undefined : { throws: leakErr() }) })), (w) => w.save([{ id: 'a', v: 1 }, { id: 'b', v: 2 }]))
        assert.ok(!r2.has)
        assert.strictEqual(r2.ok.length, 2)
        for (let x of r2.ok) {
            assert.strictEqual(x.ok, 0)
            isLeakMaskedStr(x.err, 'save INSERT逐筆err')
        }
        assert.deepStrictEqual(r2.evs.map((v) => v.e), r2.ok.map((x) => x.err), '事件之訊息與逐筆err同源')

        //autoInsert為false: 預讀有列且內容不同, UPDATE失敗
        let Fake = fakeOf({ query: (t) => (isSelect(t) ? { rows: [{ id: 'a', v: 0 }], rowCount: 1 } : { throws: leakErr() }) })
        let r3 = await runOp(build(Fake), (w) => w.save({ id: 'a', v: 1 }, { autoInsert: false }))
        assert.ok(!r3.has)
        assert.strictEqual(r3.ok[0].ok, 0)
        isLeakMaskedStr(r3.ok[0].err, 'save UPDATE逐筆err')
        assert.ok(Fake.calls.some((t) => /^update/i.test(t)), '應走UPDATE路徑')
        assert.strictEqual(r3.evs[0].e, r3.ok[0].err)
    })

    it('逐筆err之無憑證錯誤原文保留(不誤遮); 帳號單獨出現不遮(只遮憑證)', async function() {
        let r = await runOp(build(fakeOf({ query: (t) => (isTx(t) ? undefined : { throws: Object.assign(new Error(`role "${USER}" does not exist`), { code: '28000' }) }) })), (w) => w.del({ id: 'a' }))
        assert.strictEqual(r.ok[0].err, `role "${USER}" does not exist`)
    })

})


describe('F4 pgEnd: client.end()之reject為外來值', function() {

    //八個函數皆同: 操作成功後之關閉失敗不reject, 改送診斷(摘要與結果之比對見unit-end-after-write E1、E3); 操作失敗者以原錯誤reject(見unit-end-after-write E2)
    for (let [name, run] of OPS) {
        it(`[${name}] 操作完成後end()reject含憑證之錯誤: 呼叫不reject(診斷經單一出口, 憑證遮罩, 見unit-end-after-write)`, async function() {
            let got = []
            let r = await runOp(build(fakeOf({ end: () => leakErr() }), { funLog: (...a) => got.push(a) }), run)
            assert.ok(!r.has, `${name} 操作完成後end失敗不得reject`)
            assert.strictEqual(got.length, 1)
            assert.strictEqual(got[0][0], 'client end failed')
            assert.ok(textOf(got[0][2]).indexOf('***') >= 0, textOf(got[0][2]).slice(0, 200))
            noLeak(got, name)
        })
    }

})


describe('F5 cloneDeep之catch: 使用端物件之存取器或Proxy陷阱拋出之值不轉出, 一律固定詞彙(A3), 憑證不外洩', function() {

    let leakGetter = () => ({
        id: 'a',
        get v() {
            throw leakErr()
        }
    })
    let cases = [
        ['insert', (w) => w.insert(leakGetter())],
        ['insertBulk', (w) => w.insertBulk([leakGetter()])],
        ['save', (w) => w.save(leakGetter())],
        ['del', (w) => w.del(leakGetter())],
    ]
    for (let [name, run] of cases) {
        it(`[${name}] 存取器拋出含憑證之錯誤: reject與error事件之訊息皆為固定詞彙invalid data(不含拋出者之文字與憑證), error事件之data為null, 不連線; 拋出無憑證之錯誤者亦同(不再轉出原物件)`, async function() {
            let Fake = fakeOf()
            let r = await collectOp(build(Fake), run)
            assert.ok(r.has)
            assert.ok(r.rej instanceof Error && r.rej.message === 'invalid data: must be a readable value', textOf(r.rej).slice(0, 200))
            noLeak(r.rej, name)
            assert.strictEqual(r.evs.length, 1)
            assert.strictEqual(r.evs[0].e, 'invalid data: must be a readable value')
            assert.ok(r.evs[0].d === null, `${name} 事件之data為null`)
            noLeak(r.evs[0].e, `${name} 事件`)
            assert.deepStrictEqual(Fake.calls, [], '於連線之前reject')

            let plain = new RangeError('plain getter error')
            let r2 = await collectOp(build(fakeOf()), (w) => w[name]({
                id: 'a',
                get v() {
                    throw plain
                }
            }))
            assert.ok(r2.has && r2.rej !== plain && r2.rej.message === 'invalid data: must be a readable value', String(r2.rej && r2.rej.message))
        })
    }

})


describe('F6 createTable讀取樣本物件: 其存取器拋出之值不轉出, 一律固定詞彙invalid sample(A2、A3), 憑證不外洩', function() {

    it('樣本之存取器拋出含憑證之錯誤: reject與error事件之訊息皆為固定詞彙(不含拋出者之文字與憑證), error事件之data為null; 拋出無憑證者亦同', async function() {
        let r = await collectOp(build(fakeOf()), (w) => w.createTable('tdiag', 'id', {
            id: 'x',
            get v() {
                throw leakErr()
            }
        }))
        assert.ok(r.rej instanceof Error && r.rej.message === 'invalid sample: must be a readable value', textOf(r.rej).slice(0, 200))
        noLeak(r.rej)
        assert.strictEqual(r.evs.length, 1)
        assert.strictEqual(r.evs[0].e, 'invalid sample: must be a readable value')
        assert.ok(r.evs[0].d === null, '事件之data為null')
        noLeak(r.evs[0].e, '事件')

        let plain = new RangeError('plain')
        let r2 = await collectOp(build(fakeOf()), (w) => w.createTable('tdiag', 'id', {
            id: 'x',
            get v() {
                throw plain
            }
        }))
        assert.ok(r2.has && r2.rej !== plain && r2.rej.message === 'invalid sample: must be a readable value', String(r2.rej && r2.rej.message))
    })

    it('樣本為toString拋出含憑證錯誤之物件: 固定訊息(R22)不字串化樣本, toString不被執行, 錯誤不含憑證', async function() {
        let called = 0
        let o = {
            toString() {
                called++
                throw leakErr()
            }
        }
        //無自有鍵之樣本走「not an effective object」之固定訊息路徑: 訊息不含樣本之任何文字, 不執行其toString(修前組成obj[...]時字串化樣本而執行使用端程式)
        let r = await runOp(build(fakeOf()), (w) => w.createTable('tdiag', 'id', Object.create(o)))
        assert.ok(r.has)
        assert.strictEqual(r.rej.message, 'invalid createTable: sample is not an effective object')
        assert.strictEqual(called, 0)
        noLeak(r.rej)
    })

})


describe('O 本套件自身以固定詞彙組成之錯誤不經遮罩(D3-b): 密碼恰為其子字串時仍原樣', function() {

    //每站: [名稱, 操作, 密碼(取訊息內之詞), 取出該站之錯誤文字]; 預期值取自無詞彙衝突之基準實例(密碼為PW), 斷言兩者逐字相同, 且基準訊息確含該密碼詞(衝突為真)
    let txt = (x) => (x.has ? (typeof x.rej === 'string' ? x.rej : x.rej.message) : x.ok[0].err)
    let sites = [
        ['O1 createTable表名不合', (w) => w.createTable('bad;name', 'id', { id: 1 }), 'invalid createTable'],
        ['O2 createTable主鍵名不合', (w) => w.createTable('tdiag', 'bad pk', { id: 1 }), 'invalid createTable'],
        ['O3 createTable欄名不合', (w) => w.createTable('tdiag', 'id', { 'bad key': 1 }), 'unsupported column'],
        ['O4 createTable樣本非物件(固定詞彙)', (w) => w.createTable('tdiag', 'id', 'not-an-object'), 'effective object'],
        ['O5 select條件不合(cvFind)', (w) => w.select({ $foo: 1 }), 'unsupported operator'],
        ['O6 select排序不合(cvOrder)', (w) => w.select({}, { 'bad key': 'asc' }), 'invalid order'],
        ['O7 delAll條件不合', (w) => w.delAll({ $foo: 1 }), 'unsupported operator'],
        ['O8 insert缺主鍵(checkData)', (w) => w.insert({ v: 1 }), 'invalid id'],
        ['O9 insertBulk缺主鍵', (w) => w.insertBulk([{ v: 1 }]), 'invalid id'],
        ['O10 save整批缺主鍵', (w) => w.save({ v: 1 }), 'invalid id'],
        ['O11 save逐筆主鍵含孤立代理(rowErrs)', (w) => w.save([{ id: 'a\ud800', v: 1 }, { id: 'b', v: 1 }]), 'invalid id'],
        ['O12 del逐筆缺主鍵(idErrOf)', (w) => w.del({ v: 1 }), 'invalid id'],
        ['O13 save逐筆資料含孤立代理(rowErrs)', (w) => w.save([{ id: 'a', v: 'x\ud800' }, { id: 'b', v: 1 }]), 'invalid data'],
        ['O14 save未開autoInsert之資料鍵不合(checkKeys)', (w) => w.save({ 'id': 'a', '$inc': 1 }, { autoInsert: false }), 'invalid data'],
    ]
    for (let [name, run, word] of sites) {
        it(`${name}: 密碼為其中之詞「${word}」仍逐字原樣`, async function() {
            let b = await runOp(build(fakeOf()), run)
            let base = txt(b)
            assert.ok(base.indexOf(word) >= 0, `基準訊息應含「${word}」: ${base}`)
            assert.ok(base.indexOf('***') < 0)
            assert.ok(b.evs.length >= 1, '本站發出error事件')
            let r = await runOp(build(fakeOf(), {}, { pw: word }), run)
            assert.strictEqual(txt(r), base, `${name} 固定詞彙錯誤不得經遮罩`)
            assert.deepStrictEqual(r.evs, b.evs, `${name} error事件之訊息引數亦原樣`)
        })
    }

    it('O15 selectByPk與select之結果型別防禦分支(can not select by ...): 本套件自身訊息原樣(密碼為其中之詞)', async function() {
        for (let [run, word] of [[(w) => w.selectByPk('k1'), 'select'], [(w) => w.select({ id: 'k1' }), 'select']]) {
            let Fake = () => fakeOf({ query: () => ({ rows: undefined, rowCount: 0 }) })
            let base = await runOp(build(Fake()), run)
            let r = await runOp(build(Fake(), {}, { pw: word }), run)
            let t = typeof base.rej === 'string' ? base.rej : base.rej.message
            assert.ok(t.indexOf('can not select by') === 0, t)
            assert.strictEqual(typeof r.rej === 'string' ? r.rej : r.rej.message, t)
            assert.deepStrictEqual(r.evs, base.evs)
        }
    })

    it('O16 select與delAll之語句核對失敗(建句後之fail-closed, Object.prototype被資料型汙染時觸發): 本套件自身訊息原樣(密碼為其中之詞)', async function() {
        let word = 'internal statement check failed'
        //觸發法同unit-sqlbuild: Object.prototype.isRawInstance之getter就地改寫knex所讀之Date, 語句與條件不符而fail-closed(共用withDatePollution)
        let polluted = withDatePollution
        let d = () => new Date(Date.UTC(2025, 0, 1))
        for (let [name, run, ev] of [['select', (w) => w.select({ d: d() }), 'select'], ['delAll', (w) => w.delAll({ d: d() }), 'delAll']]) {
            let b = await polluted(() => runOp(build(fakeOf()), run))
            let r = await polluted(() => runOp(build(fakeOf(), {}, { pw: word }), run))
            //斷言於汙染移除後進行(斷言失敗時AssertionError本身會讀寫被汙染的名稱)
            let t = typeof b.rej === 'string' ? b.rej : b.rej.message
            assert.ok(t.indexOf(word) >= 0 && t.indexOf('***') < 0, `${name} 基準訊息應含「${word}」: ${t}`)
            assert.strictEqual(typeof r.rej === 'string' ? r.rej : r.rej.message, t, `${name} 固定詞彙錯誤不得經遮罩`)
            assert.deepStrictEqual(r.evs, b.evs)
            assert.strictEqual(r.evs[0].m, ev)
        }
    })

    it('對照(證明上列測試有鑑別力): 若以wsemi之maskDiagErr包這些固定詞彙訊息, 密碼為其子字串者即被切碎', async function() {
        let { default: maskDiagErr } = await import('wsemi/src/maskDiagErr.mjs')
        let { default: getDiagSecrets } = await import('wsemi/src/getDiagSecrets.mjs')
        assert.strictEqual(maskDiagErr('invalid id: x', getDiagSecrets({ password: 'invalid' })), '*** id: x')
    })

})


describe('F7 the message of a failure is always a non-empty string, whatever the driver throws', function() {

    //[拋出值, 期望之訊息]
    let agg = () => Object.assign(new AggregateError([new Error('connect ECONNREFUSED ::1:5432'), new Error('connect ECONNREFUSED 127.0.0.1:5432')], ''), { code: 'ECONNREFUSED' })
    let table = [
        ['an Error', () => new Error('plain'), 'plain'],
        ['a string', () => 'boom', 'boom'],
        ['an Error without a message', () => new Error(''), 'unknown error'],
        ['null', () => null, 'unknown error'],
        ['undefined', () => undefined, 'unknown error'],
        ['an object whose message is a number', () => ({ message: 1 }), '1'],
        ['an AggregateError without a message', agg, 'connect ECONNREFUSED ::1:5432; connect ECONNREFUSED 127.0.0.1:5432'],
        ['an AggregateError without any message', () => new AggregateError([new Error('')], ''), 'unknown error'],
        ['an AggregateError with a message', () => new AggregateError([new Error('one'), new Error('two')], 'top'), 'top'],
        ['an Error with a cause', () => new Error('top', { cause: new Error('root') }), 'top'],
    ]
    let rowPaths = [
        ['save (INSERT)', (w) => w.save({ id: 'a', v: 1 }), {}],
        ['save (UPDATE)', (w) => w.save({ id: 'a', v: 1 }, { autoInsert: false }), { rows: [{ id: 'a', v: 0 }], rowCount: 1 }],
        ['del', (w) => w.del({ id: 'a' }), {}],
    ]
    for (let [label, mk, want] of table) {
        it(`${label}: err of the row and the message of the error event are '${want}'; a rejected call keeps the thrown value`, async function() {
            for (let [name, run, pre] of rowPaths) {
                let r = await runOp(build(fakeOf({ query: (t) => (isSelect(t) ? { rows: [], rowCount: 0, ...pre } : { throws: mk() }) })), run)
                assert.ok(!r.has, name)
                assert.strictEqual(r.ok[0].ok, 0, name)
                assert.strictEqual(r.ok[0].err, want, name)
                assert.deepStrictEqual(r.evs, [{ m: name.split(' ')[0], e: want }], name)
            }
            //整批性失敗: reject之值不變, 事件之訊息為字串
            for (let [name, run] of OPS) {
                let v = mk()
                let r = await runOp(build(fakeOf({ conn: () => v })), run)
                assert.ok(r.has, name)
                assert.strictEqual(r.rej, v, name)
                assert.deepStrictEqual(r.evs, [{ m: name, e: want }], name)
            }
        })
    }

    it('the fallback wording is not masked: the password is exactly one of its words', async function() {
        for (let pw of ['error', 'Error', 'null', 'undefined', 'unknown', 'unknown error']) {
            //對照: 宣告之密碼有效, 外來值之訊息含密碼者照常遮罩
            for (let [v, want] of [[new Error(''), 'unknown error'], [null, 'unknown error'], [undefined, 'unknown error'], [new Error(`denied for ${pw}`), 'denied for ***']]) {
                for (let [name, run] of [OPS[5], OPS[6]]) {
                    let r = await runOp(build(fakeOf({ query: (t) => (isSelect(t) ? undefined : { throws: v }) }), {}, { pw }), run)
                    assert.strictEqual(r.ok[0].err, want, `${name} ${pw}`)
                    assert.strictEqual(r.evs[0].e, want, `${name} ${pw}`)
                }
                for (let [name, run] of OPS) {
                    let r = await runOp(build(fakeOf({ conn: () => v }), {}, { pw }), run)
                    assert.ok(r.has, name)
                    assert.deepStrictEqual(r.evs, [{ m: name, e: want }], `${name} ${pw}`)
                }
            }
        }
    })

    it('a refused connection of localhost (an AggregateError without a message): the original object with its code and errors is rejected', async function() {
        let e = agg()
        let r = await runOp(build(fakeOf({ conn: () => e })), OPS[1][1])
        assert.strictEqual(r.rej, e)
        assert.strictEqual(r.rej.code, 'ECONNREFUSED')
        assert.strictEqual(r.rej.errors.length, 2)
    })

})


describe('F7b the text of a failure is masked also when reading the thrown value is what produces the credentials', function() {

    //reject之值本身依wsemi版本而不同(1.9.128起不含該方法), 文字則一律為讀取原值所得再遮罩; [說明, 拋出值, 期望之訊息]
    let table = [
        ['toString', () => ({ toString: () => `at ${PW}` }), 'at ***'],
        ['toJSON', () => ({ toJSON: () => ({ p: PW }) }), '{"p":"***"}'],
        ['an Error whose message has a toJSON', () => Object.assign(new Error('x'), { message: { toJSON: () => ({ p: PW }) } }), '{"p":"***"}'],
        ['toString without credentials', () => ({ toString: () => 'plain' }), 'plain'],
        ['a revoked Proxy (no text can be read)', () => {
            let { proxy, revoke } = Proxy.revocable({}, {})
            revoke()
            return proxy
        }, 'unknown error'],
    ]
    for (let [label, mk, want] of table) {
        it(`${label}: '${want}' in err of the row and in the error event`, async function() {
            for (let [name, run, pre] of [
                ['save', (w) => w.save({ id: 'a', v: 1 }), {}],
                ['save', (w) => w.save({ id: 'a', v: 1 }, { autoInsert: false }), { rows: [{ id: 'a', v: 0 }], rowCount: 1 }],
                ['del', (w) => w.del({ id: 'a' }), {}],
            ]) {
                let r = await runOp(build(fakeOf({ query: (t) => (isSelect(t) ? { rows: [], rowCount: 0, ...pre } : { throws: mk() }) })), run)
                assert.strictEqual(r.ok[0].err, want, name)
                assert.deepStrictEqual(r.evs, [{ m: name, e: want }], name)
            }
            for (let [name, run] of OPS) {
                for (let s of [{ nw: mk }, { conn: mk }]) {
                    let r = await runOp(build(fakeOf(s)), run)
                    assert.ok(r.has, name)
                    assert.deepStrictEqual(r.evs, [{ m: name, e: want }], name)
                }
            }
        })
    }

})


describe('F8 a statement that the driver did not send is a failure (real driver: a value whose toPostgres throws a falsy value makes the driver resolve undefined)', function() {

    let rec = (x) => ({
        id: 'a',
        v: {
            toPostgres() {
                throw x
            },
        },
    })
    let MSG = 'query returned no result'
    let isWrite = (s) => /^(insert|update)/i.test(s)
    let hasRow = (s) => (/^select/i.test(s) ? { rows: [{ id: 'a', v: 'old' }] } : okAct(s))

    //go, 以真驅動對假伺服器執行一次, 回傳結果與伺服器所收之語句
    let go = async (act, run) => {
        let s = await startFakePg({ act })
        try {
            let { w } = buildReal(s.urlOf())
            return { ...(await runOp(w, run)), sqls: s.sqls }
        }
        finally {
            await s.close()
        }
    }

    for (let [label, x, want] of [['undefined', undefined, MSG], ['null', null, MSG], ['an empty string', '', MSG], ['an Error (control)', new Error('boom'), 'boom']]) {
        it(`${label}: save gives ok:0 on both paths, insert and insertBulk reject and roll back`, async function() {
            for (let [act, option] of [[okAct, {}], [hasRow, { autoInsert: false }]]) {
                let r = await go(act, (w) => w.save(rec(x), option))
                assert.ok(!r.has)
                assert.deepStrictEqual(r.ok, [{ n: 1, nInserted: 0, nModified: 0, ok: 0, err: want }])
                assert.deepStrictEqual(r.evs, [{ m: 'save', e: want }])
                assert.ok(!r.sqls.some(isWrite), r.sqls.join())
            }
            for (let [mode, run] of [
                ['insert', (w) => w.insert(rec(x))],
                ['insert', (w) => w.insert(rec(x), { returnList: true })],
                ['insertBulk', (w) => w.insertBulk(rec(x))],
            ]) {
                let r = await go(okAct, run)
                assert.ok(r.has, mode)
                assert.strictEqual(r.rej.message, want)
                assert.deepStrictEqual(r.evs, [{ m: mode, e: want }])
                assert.deepStrictEqual(r.sqls, ['BEGIN', 'ROLLBACK'], mode)
            }
        })
    }

    it('the wording is not masked (the password is one of its words)', async function() {
        let r = await runOp(build(fakeOf({ query: (t) => (isSelect(t) ? undefined : null) }), {}, { pw: 'result' }), OPS[5][1])
        assert.strictEqual(r.ok[0].err, MSG)
    })

})


describe('錯誤值之完整性: 遮罩副本之型態(接線)', function() {

    it('驅動之DatabaseError(pg-protocol)含憑證: 副本為同類別(instanceof、constructor名)、code/severity/detail等欄位保留、訊息中憑證為***', async function() {
        let { default: pg } = await import('pg')
        let e = new pg.DatabaseError(`password authentication failed ${PW} ${urlOf()}`, 10, 'error')
        e.code = '28P01'
        e.severity = 'FATAL'
        e.detail = 'detail text'
        let r = await runOp(build(fakeOf({ conn: () => e })), OPS[1][1])
        assert.ok(r.rej instanceof pg.DatabaseError && r.rej !== e)
        assert.strictEqual(r.rej.code, '28P01')
        assert.strictEqual(r.rej.severity, 'FATAL')
        assert.strictEqual(r.rej.detail, 'detail text')
        noLeak(r.rej)
    })

    it('原物件身分: 連續兩次不含憑證之reject為同一原物件(未被複製)', async function() {
        let e = Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
        for (let i = 0; i < 2; i++) {
            let r = await runOp(build(fakeOf({ conn: () => e })), OPS[1][1])
            assert.strictEqual(r.rej, e)
        }
    })

})
