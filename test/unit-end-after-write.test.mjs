import util from 'util'
import assert from 'assert'
import { USER, PW, urlOf, leakErr, fakeOf, build, runOp, withDatePollution } from './tools/fakePg.mjs'


//規則帳本 R23(操作之結果於關閉連線之前已確定, 關閉連線之失敗不取代它; 假驅動, 不連線、不需docker; 真驅動之一案見api-returnlist-pk M6; 關閉無回應者見unit-timeout):
//  E1 寫入類公開函數(createTable、insert、insertBulk、save、del、delAll)於資料庫已提交(交易已COMMIT, 或非交易之單一語句已成功)之後, client.end()失敗: 呼叫resolve與end正常時相同之結果,
//     送出恰一次診斷(標籤client end failed, 摘要{ mode, errType, errCode }, 不含錯誤原文與憑證, detail已遮罩), 事件(change)次數不變且無error事件
//  E2 整批失敗之呼叫(八個函數)於關閉連線亦失敗時: 仍以原錯誤reject、恰一次error事件, 關閉失敗送恰一次診斷; useCache者快取照樣清除
//  E3 讀取類函數(select、selectByPk)資料已取得而關閉失敗: resolve與end正常時相同之資料、恰一次診斷、無error事件
//  E4 診斷出口自身之失敗(funLog拋錯)不使呼叫reject
//  E6 事件之訂閱函數改寫收到之物件或拋錯, 皆不改變回傳值與其後之事件
//  E7 整批事件之data引數: 寫入類為該次之輸入(陣列; createTable為樣本), 讀取類與delAll為null; 整批失敗者只有error事件而無change
//  E5 關閉連線(及關閉失敗之診斷)於呼叫settle之前完成, resolve與reject皆然(以end()延後完成之驅動, 未等待關閉者於settle時尚未關閉)


//dml, 寫入語句成功(受影響1列、save之xmax=0為插入), 其餘(預讀select、DDL)為預設空結果
let okQuery = (t) => {
    if (/^insert/i.test(t) && /RETURNING/i.test(t)) {
        return { rows: [{ inserted: true }], rowCount: 1 }
    }
    if (/^(insert|update|delete)/i.test(t)) {
        return { rows: [], rowCount: 1 }
    }
    return undefined
}

let OPS = [
    ['createTable', (w) => w.createTable('tdiag', 'id', { id: 'x', v: 1 })],
    ['insert', (w) => w.insert({ id: 'a', v: 1 })],
    ['insert(returnList)', (w) => w.insert({ id: 'a' }, { returnList: true })],
    ['insert(returnList, redone)', (w) => w.insert([{ id: 'a' }, { id: 'b' }], { returnList: true })],
    ['insertBulk', (w) => w.insertBulk([{ id: 'a', v: 1 }])],
    ['save', (w) => w.save({ id: 'a', v: 1 })],
    ['save(autoInsert false)', (w) => w.save({ id: 'a', v: 1 }, { autoInsert: false })],
    ['del', (w) => w.del({ id: 'a' })],
    ['delAll', (w) => w.delAll({ id: 'a' })],
]

//modeOf, 診斷摘要之mode(本套件固定之操作別)
let modeOf = (name) => name.replace(/\(.*$/, '')

//preRows, save(autoInsert false)預讀須讀到不同內容之既有列, 才會走UPDATE; 其餘預讀為空
let queryOf = (name) => (t) => {
    if (name === 'save(autoInsert false)' && /^\s*select/i.test(t)) {
        return { rows: [{ id: 'a', v: 0 }], rowCount: 1 }
    }
    return okQuery(t)
}

let drive = async (name, run, endFails, ex = {}) => {
    let Fake = fakeOf({ query: queryOf(name), end: endFails ? () => leakErr() : undefined })
    let w = build(Fake, ex)
    let changes = []
    w.on('change', (m) => changes.push(m))
    let out = await runOp(w, run)
    return { Fake, out, changes }
}

//cap, 擷取console輸出(以util.format格式化, 與實際輸出一致)
let cap = async (fn) => {
    let lines = []
    let ks = ['log', 'info', 'warn', 'error', 'debug']
    let olds = ks.map((k) => console[k])
    ks.forEach((k) => {
        console[k] = (...a) => lines.push(util.format(...a))
    })
    try {
        await fn()
    }
    finally {
        ks.forEach((k, i) => {
            console[k] = olds[i]
        })
    }
    return lines
}

let textOf = (v) => util.inspect(v, { depth: null, showHidden: true })


describe('E1 writing functions: closing the connection fails after the write was done, the call still resolves the original result', function() {

    for (let [name, run] of OPS) {
        it(`[${name}] resolves the same result and the same change events as when the connection closes fine, and sends one diagnostic`, async function() {
            let base = await drive(name, run, false)
            assert.strictEqual(base.out.has, false, `baseline of ${name} must succeed: ${String(base.out.rej && base.out.rej.message)}`)
            let got = []
            let r = await drive(name, run, true, { funLog: (...a) => got.push(a) })
            assert.strictEqual(r.out.has, false, `${name} must not reject: ${textOf(r.out.rej).slice(0, 200)}`)
            assert.deepStrictEqual(r.out.ok, base.out.ok)
            assert.deepStrictEqual(r.changes, base.changes)
            assert.ok(r.changes.length >= (name === 'createTable' ? 0 : 1))
            assert.deepStrictEqual(r.out.evs, [], 'no error event')
            //end()確被呼叫恰一次
            assert.strictEqual(r.Fake.calls.filter((t) => t === 'end').length, 1)
            //診斷恰一次
            assert.strictEqual(got.length, 1, `${name}: ${got.map((a) => a[0]).join()}`)
            assert.strictEqual(got[0][0], 'client end failed')
            assert.deepStrictEqual(got[0][1], { mode: modeOf(name), errType: 'Error', errCode: '28P01' })
            //detail已遮罩: 不含密碼與整串連線字串, 含遮罩記號
            let t = textOf(got[0])
            for (let s of [PW, `${USER}:${PW}`, urlOf()]) {
                assert.ok(t.indexOf(s) < 0, `${name} diagnostic leaks [${s}]: ${t.slice(0, 300)}`)
            }
            assert.ok(textOf(got[0][2]).indexOf('***') >= 0, textOf(got[0][2]).slice(0, 300))
        })
    }

    it('the default exit (console.log) prints exactly one safe line per call, without credentials or the error text', async function() {
        for (let [name, run] of OPS) {
            let out = null
            let lines = await cap(async () => {
                out = await drive(name, run, true)
            })
            assert.strictEqual(out.out.has, false, name)
            assert.deepStrictEqual(lines, [util.format('client end failed', { mode: modeOf(name), errType: 'Error', errCode: '28P01' })], name)
            for (let s of [PW, USER, 'password authentication']) {
                assert.ok(lines[0].indexOf(s) < 0, `${name} prints [${s}]: ${lines[0]}`)
            }
        }
    })

    it('a closing failure whose value is not an Error (a string, an object) is diagnosed too, still without credentials', async function() {
        for (let v of [`closed ${PW} ${urlOf()}/app`, { code: 'X', password: PW }, null]) {
            let Fake = fakeOf({ query: okQuery, end: () => v })
            let got = []
            let r = await runOp(build(Fake, { funLog: (...a) => got.push(a) }), (w) => w.insertBulk([{ id: 'a' }]))
            //end()拋出null之情形: pgEnd之catch仍取得該值(含falsy)
            assert.strictEqual(r.has, false, textOf(v))
            assert.strictEqual(got.length, 1, textOf(v))
            assert.strictEqual(got[0][0], 'client end failed')
            assert.ok(textOf(got).indexOf(PW) < 0, textOf(got).slice(0, 300))
        }
    })

    it('the closing is attempted for every connection that was opened (one end() per client) and a later call on the same instance works', async function() {
        let Fake = fakeOf({ query: okQuery, end: () => leakErr() })
        let w = build(Fake, { funLog: () => {} })
        let a = await w.insert({ id: 'a' })
        let b = await w.insert({ id: 'b' })
        assert.deepStrictEqual(a, { n: 1, nInserted: 1, ok: 1 })
        assert.deepStrictEqual(b, { n: 1, nInserted: 1, ok: 1 })
        assert.strictEqual(Fake.calls.filter((t) => t === 'end').length, 2)
        assert.strictEqual(Fake.instances.length, 2)
    })

    it('save and del with every row refused before connecting do not connect, so there is no closing and no diagnostic', async function() {
        for (let [name, run] of [
            ['save', (w) => w.save({ id: String.fromCharCode(0xd800) })],
            ['del', (w) => w.del({ id: String.fromCharCode(0xd800) })],
        ]) {
            let Fake = fakeOf({ end: () => leakErr() })
            let got = []
            let r = await runOp(build(Fake, { funLog: (...a) => got.push(a) }), run)
            assert.strictEqual(r.has, false, name)
            assert.strictEqual(r.ok[0].ok, 0, name)
            assert.deepStrictEqual(Fake.calls, [], name)
            assert.deepStrictEqual(got, [], name)
        }
    })

    //R23: 逐筆失敗(該筆語句被後端拒絕, 結果ok:0)不是整批性失敗, 其餘筆之語句已定案, 故關閉連線之失敗亦不使呼叫reject
    it('save and del: a record whose own statement failed stays ok:0 with its err, the call resolves, and the closing failure is diagnosed once', async function() {
        for (let [name, run, re] of [
            ['save', (w) => w.save({ id: 'a', v: 1 }), /^insert/i],
            ['del', (w) => w.del({ id: 'a' }), /^delete/i],
        ]) {
            let got = []
            let F = fakeOf({ query: failOn(re, 'record failed')(), end: () => leakErr() })
            let r = await runOp(build(F, { funLog: (...a) => got.push(a) }), run)
            assert.strictEqual(r.has, false, `${name} must resolve: ${textOf(r.rej).slice(0, 200)}`)
            assert.strictEqual(r.ok.length, 1, name)
            assert.strictEqual(r.ok[0].ok, 0, name)
            assert.strictEqual(r.ok[0].err, 'record failed', name)
            //逐筆失敗之error事件每筆一次(關閉失敗不另發)
            assert.strictEqual(r.evs.length, 1, name)
            assert.deepStrictEqual(got.map((a) => a[0]), ['client end failed'], name)
            assert.deepStrictEqual(got[0][1], { mode: name, errType: 'Error', errCode: '28P01' }, name)
        }
    })

    //useCache: 寫入類函數於定案之後清除快取; 關閉失敗不得使清除落空(呼叫不再reject, 其後之清除與事件仍照常)
    it('with useCache the cache is cleared even though the closing failed after the write: the next select reads the database again', async function() {
        for (let [name, run] of OPS) {
            let flag = { on: false }
            let Base = fakeOf({ query: queryOf(name), end: () => leakErr() })
            //只令寫入操作之連線關閉失敗(讀取之連線正常關閉)
            let Fake = class extends Base {
                async end() {
                    if (flag.on) {
                        return super.end()
                    }
                    Base.calls.push('end')
                }
            }
            let nSel = () => Base.calls.filter((t) => /^\s*select/i.test(t) && /from/i.test(t)).length
            let w = build(Fake, { useCache: true, funLog: () => {} })
            await w.select({ id: 'z' })
            let n0 = nSel()
            await w.select({ id: 'z' })
            assert.strictEqual(nSel(), n0, `${name}: the second select must be served by the cache`)
            flag.on = true
            let r = await runOp(w, run)
            flag.on = false
            assert.strictEqual(r.has, false, name)
            let n1 = nSel()
            await w.select({ id: 'z' })
            assert.strictEqual(nSel(), n1 + 1, `${name}: the cache was not cleared after the write whose closing failed`)
        }
    })

})


//各函數之整批性失敗(操作未完成): createTable與delAll為DDL/DELETE失敗, insert/insertBulk為INSERT失敗, save為預讀失敗, select/selectByPk為查詢失敗
//每項之第三元為腳本工廠(每次執行各取一份, 狀態不跨執行)
let failOn = (re, msg) => () => (t) => (re.test(t) ? { throws: new Error(msg) } : undefined)
let FAILS = [
    ['createTable', (w) => w.createTable('tdiag', 'id', { id: 'x', v: 1 }), failOn(/^create/i, 'ddl failed')],
    ['insert', (w) => w.insert({ id: 'a', v: 1 }), failOn(/^insert/i, 'insert failed')],
    ['insert(returnList)', (w) => w.insert([{ id: 'a' }, { id: 'b' }], { returnList: true }), failOn(/^insert/i, 'insert failed')],
    ['insert(returnList, redone)', (w) => w.insert([{ id: 'a' }, { id: 'b' }], { returnList: true }), () => {
        //第一次交易之INSERT為部分插入(回1筆, 輸入2筆)而重做, 重做之逐筆INSERT失敗: 提交之前之失敗
        let k = 0
        return (t) => {
            if (/^insert/i.test(t)) {
                return k++ === 0 ? { rows: [], rowCount: 1 } : { throws: new Error('insert failed') }
            }
            return undefined
        }
    }],
    ['insertBulk', (w) => w.insertBulk([{ id: 'a', v: 1 }]), failOn(/^insert/i, 'insert failed')],
    ['save', (w) => w.save({ id: 'a', v: 1 }), failOn(/^\s*select/i, 'select failed')],
    ['delAll', (w) => w.delAll({ id: 'a' }), failOn(/^delete/i, 'delete failed')],
    ['select', (w) => w.select({ id: 'a' }), failOn(/^\s*select/i, 'select failed')],
    ['selectByPk', (w) => w.selectByPk('a'), failOn(/^\s*select/i, 'select failed')],
]


//expectEndDiag, 關閉失敗之診斷恰一則: 固定標籤與摘要, 不含憑證與錯誤原文
let expectEndDiag = (got, mode) => {
    assert.deepStrictEqual(got.map((a) => [a[0], a[1]]), [['client end failed', { mode, errType: 'Error', errCode: '28P01' }]])
    assert.ok(textOf(got).indexOf(PW) < 0, textOf(got).slice(0, 300))
    assert.ok(textOf(got[0][1]).indexOf('password authentication') < 0)
}


describe('E2 a failed call keeps its own error when closing the connection fails too', function() {

    for (let [name, run, mkQ] of FAILS) {
        it(`[${name}] rejects with the failure when closing is fine (one error event), and rejects with the same failure and the same event when closing fails too, plus one closing diagnostic`, async function() {
            let got = []
            let r = await runOp(build(fakeOf({ query: mkQ() }), { funLog: (...a) => got.push(a) }), run)
            assert.strictEqual(r.has, true)
            assert.ok(r.rej instanceof Error && /^(ddl|insert|select|delete) failed$/.test(r.rej.message), textOf(r.rej).slice(0, 200))
            assert.deepStrictEqual(r.evs, [{ m: modeOf(name), e: r.rej.message }])
            assert.deepStrictEqual(got, [])

            let got2 = []
            let r2 = await runOp(build(fakeOf({ query: mkQ(), end: () => leakErr() }), { funLog: (...a) => got2.push(a) }), run)
            assert.strictEqual(r2.has, true, `${name} must still reject`)
            assert.strictEqual(r2.rej.message, r.rej.message, 'the error of the close must not replace the original error')
            assert.deepStrictEqual(r2.evs, r.evs)
            expectEndDiag(got2, modeOf(name))
        })
    }

    it('insert: COMMIT failing is a failed call: rejected with that error, the closing failure is only diagnosed', async function() {
        let got = []
        let F = fakeOf({ query: (t) => (t === 'COMMIT' ? { throws: new Error('commit failed') } : okQuery(t)), end: () => leakErr() })
        let r = await runOp(build(F, { funLog: (...a) => got.push(a) }), (w) => w.insert({ id: 'a' }))
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej.message, 'commit failed')
        assert.deepStrictEqual(r.evs, [{ m: 'insert', e: 'commit failed' }])
        expectEndDiag(got, 'insert')
    })

    //R4: 失敗之寫入是否已生效未必可知(如COMMIT之確認遺失), 故失敗者亦清快取; 關閉失敗不得使清除落空
    it('with useCache a failed write whose closing fails too still clears the cache: the next select reads the database again', async function() {
        for (let [name, run, mkQ] of FAILS.filter(([name]) => name !== 'select' && name !== 'selectByPk')) {
            let flag = { on: false }
            let q = mkQ()
            let F = fakeOf({ query: (t) => (flag.on ? q(t) : undefined), end: () => leakErr() })
            let nSel = () => F.calls.filter((t) => /^\s*select/i.test(t)).length
            let w = build(F, { useCache: true, funLog: () => {} })
            await w.select({ id: 'z' })
            let n0 = nSel()
            await w.select({ id: 'z' })
            assert.strictEqual(nSel(), n0, `${name}: the second select must be served by the cache`)
            flag.on = true
            let r = await runOp(w, run)
            flag.on = false
            assert.strictEqual(r.has, true, name)
            let n1 = nSel()
            await w.select({ id: 'z' })
            assert.strictEqual(nSel(), n1 + 1, `${name}: the cache was not cleared`)
        }
    })

    //del之整批性失敗於連線之後可達: Object.prototype被資料型汙染時, 逐筆之建句核對失敗(statement check)使pmSeries整批reject
    it('del: a whole-batch failure after connecting (statement check under a polluted Object.prototype) keeps its own error, and the closing failure is only diagnosed', async function() {
        let got = []
        let F = fakeOf({ end: () => leakErr() })
        let ds = []
        let changes = []
        let r = await withDatePollution(() => runOp(build(F, { funLog: (...a) => got.push(a) }), (w) => {
            w.on('error', (m, d) => ds.push(d))
            w.on('change', (m) => changes.push(m))
            return w.del({ id: new Date(Date.UTC(2025, 0, 1)) })
        }))
        //斷言於汙染移除後進行
        assert.strictEqual(r.has, true, 'del must reject')
        //已連線(進入try), 且關閉被嘗試恰一次
        assert.ok(F.calls.indexOf('connect') >= 0, F.calls.join())
        assert.strictEqual(F.calls.filter((t) => t === 'end').length, 1)
        //原錯誤不被關閉失敗之錯誤(code為28P01)取代
        assert.ok(r.rej instanceof Error && r.rej.code === undefined, textOf(r.rej).slice(0, 200))
        assert.ok(r.rej.message.indexOf('internal statement check failed') >= 0, r.rej.message)
        assert.strictEqual(r.evs.length, 1)
        //事件之data為該次之輸入, 且整批失敗者不發change
        assert.deepStrictEqual(changes, [])
        assert.strictEqual(ds.length, 1)
        assert.ok(Array.isArray(ds[0]) && ds[0].length === 1 && ds[0][0].id instanceof Date)
        expectEndDiag(got, 'del')
        //對照: 關閉正常時以該整批性失敗reject(證明上列之觸發法確使del於連線之後整批失敗)
        let F2 = fakeOf()
        let r2 = await withDatePollution(() => runOp(build(F2), (w) => w.del({ id: new Date(Date.UTC(2025, 0, 1)) })))
        assert.strictEqual(r2.has, true)
        assert.strictEqual(r2.rej.message, r.rej.message)
        assert.ok(F2.calls.indexOf('connect') >= 0, F2.calls.join())
        assert.strictEqual(r2.evs.length, 1)
    })
})


describe('E3 reading functions: the rows were already received, a closing failure does not discard them', function() {
    let rows = () => [{ id: 'a', v: 1 }]
    let reads = [
        ['select', (w) => w.select({ id: 'a' }), rows()],
        ['selectByPk', (w) => w.selectByPk('a'), rows()[0]],
    ]
    for (let [name, run, want] of reads) {
        it(`[${name}] resolves the rows, one closing diagnostic, no error event`, async function() {
            let got = []
            let r = await runOp(build(fakeOf({ query: () => ({ rows: rows(), rowCount: 1 }), end: () => leakErr() }), { funLog: (...a) => got.push(a) }), run)
            assert.strictEqual(r.has, false, textOf(r.rej).slice(0, 200))
            assert.deepStrictEqual(r.ok, want)
            assert.deepStrictEqual(r.evs, [])
            expectEndDiag(got, name)
        })
    }
})


describe('E5 the connection is closed (and a closing failure diagnosed) before the call settles, whether it resolves or rejects', function() {
    //slowOf, 關閉較慢之驅動: end()於延遲後才完成並記下旗標, 未等待關閉即settle者於settle時旗標仍為false
    let slowOf = (Base, flag) => class extends Base {
        async end() {
            await new Promise((resolve) => setTimeout(resolve, 25))
            flag.done = true
            return super.end()
        }
    }

    for (let [name, run] of OPS) {
        for (let endFails of [false, true]) {
            it(`[${name}] resolves only after end() finished${endFails ? ' (end() fails: the diagnostic is already sent)' : ''}`, async function() {
                let flag = { done: false }
                let got = []
                let Fake = slowOf(fakeOf({ query: queryOf(name), end: endFails ? () => leakErr() : undefined }), flag)
                let r = await runOp(build(Fake, { funLog: (...a) => got.push(a) }), run)
                assert.strictEqual(r.has, false, name)
                assert.strictEqual(flag.done, true, `${name} settled before end() finished`)
                assert.strictEqual(got.length, endFails ? 1 : 0, name)
            })
        }
    }

    for (let [name, run, mkQ] of FAILS) {
        it(`[${name}] rejects (failure before the write was done) only after end() finished`, async function() {
            let flag = { done: false }
            let Fake = slowOf(fakeOf({ query: mkQ() }), flag)
            let r = await runOp(build(Fake), run)
            assert.strictEqual(r.has, true, name)
            assert.strictEqual(flag.done, true, `${name} rejected before end() finished`)
        })
    }
})


describe('E6 a subscriber can not change what the call returns nor the later events', function() {
    let rows = [{ id: 'a', v: 1 }, { id: 'b', v: 1 }]
    let W = [
        ['insert', (w) => w.insert(rows)],
        ['insert(returnList)', (w) => w.insert([rows[0]], { returnList: true })],
        ['insertBulk', (w) => w.insertBulk(rows)],
        ['save', (w) => w.save(rows)],
        ['del', (w) => w.del(rows)],
        ['delAll', (w) => w.delAll()],
    ]

    //spoil, 改寫收到之結果: 逐筆陣列改各筆之欄位並清空陣列, 聚合物件改欄位
    let spoil = (res) => {
        for (let r of Array.isArray(res) ? res : [res]) {
            r.n = 99
            r.ok = 0
            r.nInserted = 0
            r.err = 'changed'
        }
        if (Array.isArray(res)) {
            res.length = 0
        }
    }

    //go, 執行一次並記錄各事件之結果(收到當下之複本); act為訂閱函數之行為
    let go = async (run, act) => {
        let w = build(fakeOf({ query: okQuery }), {})
        let seen = []
        w.on('change', (m, d, res) => {
            seen.push([m, structuredClone(d), structuredClone(res)])
            act(res)
        })
        let r = await runOp(w, run)
        return { ...r, seen }
    }

    for (let [name, run] of W) {
        it(`[${name}] the result and the events are the same when the subscriber only listens, rewrites the result it receives, or throws`, async function() {
            let base = await go(run, () => {})
            assert.strictEqual(base.has, false)
            assert.deepStrictEqual(base.evs, [])
            //事件所帶之結果與回傳值相同(整批事件為最後一則)
            assert.deepStrictEqual(base.seen.at(-1)[2], base.ok)
            if (name === 'save') {
                assert.deepStrictEqual(base.seen.map((v) => v[0]), ['insert', 'insert', 'save'])
                assert.deepStrictEqual(base.seen.slice(0, 2).map((v) => v[2]), base.ok)
            }
            for (let act of [spoil, () => {
                throw new Error('subscriber failed')
            }]) {
                let r = await go(run, act)
                assert.strictEqual(r.has, false)
                assert.deepStrictEqual(r.ok, base.ok)
                assert.deepStrictEqual(r.evs, [], 'no extra error event')
                assert.deepStrictEqual(r.seen, base.seen)
            }
        })
    }

    it('del: rewriting the data of the error event of a row does not change the data of the change event', async function() {
        let bad = String.fromCharCode(0xd800)
        let w = build(fakeOf({ query: (t) => (/^delete/i.test(t) ? { throws: new Error('refused') } : undefined) }), {})
        let errs = []
        let seen = []
        w.on('error', (m, d) => {
            errs.push(d.map((v) => ({ ...v })))
            d[0].id = 'changed'
        })
        w.on('change', (m, d) => seen.push(d.map((v) => v.id)))
        await w.del([{ id: 'a' }, { id: bad }]) //一筆由資料庫拒絕, 一筆於連線之前判定
        assert.deepStrictEqual(errs, [[{ id: 'a' }], [{ id: bad }]]) //逐筆之事件資料為恰含該筆之陣列
        assert.deepStrictEqual(seen, [['a', bad]])
    })
})


describe('E7 the data given to the events of a whole call', function() {
    let one = { id: 'a', v: 1 }
    let two = [{ id: 'a', v: 1 }, { id: 'b', v: 2 }]
    let find = { id: 'a' }

    //[名稱, 操作, 整批事件之data, 連線後使整批失敗之語句(del為逐筆回報, 其整批失敗見E2), 於連線之前即整批拒絕之操作與其data(null: selectByPk與del只有引數不可讀時才如此, 見unit-readable-align、unit-diagerr)]
    let T = [
        ['createTable', (w) => w.createTable('tdiag', 'id', one), one, /^create/i, (w) => w.createTable('bad;name', 'id', one), one],
        ['select', (w) => w.select(find), null, /^\s*select/i, (w) => w.select({ $foo: 1 }), null],
        ['selectByPk', (w) => w.selectByPk('a'), null, /^\s*select/i, null, null],
        ['insert', (w) => w.insert(two), two, /^insert/i, (w) => w.insert([one, { v: 2 }]), [one, { v: 2 }]],
        ['insert(one object)', (w) => w.insert(one), [one], /^insert/i, (w) => w.insert({ v: 2 }), [{ v: 2 }]],
        ['insertBulk', (w) => w.insertBulk(two), two, /^insert/i, (w) => w.insertBulk([one, { v: 2 }]), [one, { v: 2 }]],
        ['save', (w) => w.save(two), two, /^\s*select/i, (w) => w.save([one, { v: 2 }]), [one, { v: 2 }]],
        ['del', (w) => w.del(two), two, null, null, null],
        ['delAll', (w) => w.delAll(find), null, /^delete/i, (w) => w.delAll({ $foo: 1 }), null],
    ]

    //go, 執行一次並依序記錄全部事件(收到當下之複本)
    let go = async (s, run) => {
        let w = build(fakeOf(s), {})
        let seen = []
        w.on('change', (m, d, r) => seen.push(['change', m, structuredClone(d), structuredClone(r)]))
        w.on('error', (m, d, e) => seen.push(['error', m, structuredClone(d), e]))
        return { ...(await runOp(w, run)), seen }
    }

    for (let [name, run, data, re, runBad, dataBad] of T) {
        let mode = modeOf(name)

        it(`[${name}] a call that fails as a whole: the only event is error, with ${data === null ? 'null' : 'the input'} as its data`, async function() {
            let scripts = [{ nw: () => new Error('refused') }, { conn: () => new Error('refused') }]
            if (re !== null) {
                scripts.push({ query: (t) => (re.test(t) ? { throws: new Error('refused') } : undefined) })
            }
            for (let s of scripts) {
                let r = await go(s, run)
                assert.strictEqual(r.has, true)
                assert.strictEqual(r.rej.message, 'refused')
                assert.deepStrictEqual(r.seen, [['error', mode, data, 'refused']], Object.keys(s)[0])
            }
            if (runBad !== null) {
                let r = await go({}, runBad)
                assert.strictEqual(r.has, true)
                assert.deepStrictEqual(r.seen, [['error', mode, dataBad, r.rej.message]])
            }
        })

        it(`[${name}] a call that succeeds: ${/^(createTable|select|selectByPk)$/.test(name) ? 'no event' : `the last event is change, with ${data === null ? 'null' : 'the input'} as its data`}`, async function() {
            let r = await go({ query: okQuery }, run)
            assert.strictEqual(r.has, false)
            let want = /^(createTable|select|selectByPk)$/.test(name) ? [] : [['change', mode, data, r.ok]]
            if (name === 'save') {
                //各筆經插入者先各有一則
                want = [...two.map((v, i) => ['change', 'insert', [v], r.ok[i]]), ...want]
            }
            assert.deepStrictEqual(r.seen, want)
        })
    }
})


describe('E4 the diagnostic exit never makes the call reject', function() {
    it('funLog throwing does not change the resolved result of any writing function', async function() {
        for (let [name, run] of OPS) {
            let base = await drive(name, run, false)
            let r = await drive(name, run, true, {
                funLog: () => {
                    throw new Error('funLog boom')
                },
            })
            assert.strictEqual(r.out.has, false, name)
            assert.deepStrictEqual(r.out.ok, base.out.ok, name)
        }
    })
})
