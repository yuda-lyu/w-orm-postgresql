import util from 'util'
import assert from 'assert'
import { USER, PW, urlOf, leakErr, fakeOf, build, runOp, withDatePollution } from './tools/fakePg.mjs'


//規則帳本 R23(寫入已完成之後, 關閉連線之失敗不使呼叫reject; 假驅動, 不連線、不需docker; 真驅動之一案見api-returnlist-pk M6):
//  E1 寫入類公開函數(createTable、insert、insertBulk、save、del、delAll)於資料庫已提交(交易已COMMIT, 或非交易之單一語句已成功)之後, client.end()失敗: 呼叫resolve與end正常時相同之結果,
//     送出恰一次診斷(標籤client end failed, 摘要{ mode, errType, errCode }, 不含錯誤原文與憑證, detail已遮罩), 事件(change)次數不變且無error事件
//  E2 提交之前之失敗(各寫入函數之整批失敗)維持reject, 關閉連線之失敗不另送診斷(既有行為: 以關閉失敗之值取代, 見unit-diagerr F4)
//  E3 讀取類函數(select、selectByPk)不在此列: end()失敗仍reject
//  E4 診斷出口自身之失敗(funLog拋錯)不使呼叫reject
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
            //只令寫入操作之連線關閉失敗(讀取之連線正常關閉, 否則select本身會reject)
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


//各寫入函數之整批性失敗(寫入未完成): createTable與delAll為DDL/DELETE失敗之訊息字串, insert/insertBulk為INSERT失敗, save為預讀失敗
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
]


describe('E2 a failure before the write was done still rejects (the closing failure adds no diagnostic)', function() {

    for (let [name, run, mkQ] of FAILS) {
        it(`[${name}] rejects with the failure when closing is fine (one error event), and still rejects when closing fails too, with no closing diagnostic`, async function() {
            let got = []
            let r = await runOp(build(fakeOf({ query: mkQ() }), { funLog: (...a) => got.push(a) }), run)
            assert.strictEqual(r.has, true)
            assert.ok(/failed/.test(typeof r.rej === 'string' ? r.rej : r.rej.message), textOf(r.rej).slice(0, 200))
            assert.strictEqual(r.evs.length, 1)
            assert.deepStrictEqual(got, [])

            let got2 = []
            let r2 = await runOp(build(fakeOf({ query: mkQ(), end: () => leakErr() }), { funLog: (...a) => got2.push(a) }), run)
            assert.strictEqual(r2.has, true, `${name} must still reject`)
            assert.deepStrictEqual(got2.filter((a) => a[0] === 'client end failed'), [])
        })
    }

    it('insert: COMMIT failing is a failure before the write was done: rejected, the closing failure is not diagnosed', async function() {
        let got = []
        let F = fakeOf({ query: (t) => (t === 'COMMIT' ? { throws: new Error('commit failed') } : okQuery(t)), end: () => leakErr() })
        let r = await runOp(build(F, { funLog: (...a) => got.push(a) }), (w) => w.insert({ id: 'a' }))
        assert.strictEqual(r.has, true)
        assert.deepStrictEqual(got.filter((a) => a[0] === 'client end failed'), [])
    })

    //del之整批性失敗於連線之後可達: Object.prototype被資料型汙染時, 逐筆之建句核對失敗(statement check)使pmSeries整批reject; 此時關閉失敗仍不送診斷(done為!isErr)
    it('del: a whole-batch failure after connecting (statement check under a polluted Object.prototype) still rejects, and the closing failure is not diagnosed', async function() {
        let got = []
        let F = fakeOf({ end: () => leakErr() })
        let r = await withDatePollution(() => runOp(build(F, { funLog: (...a) => got.push(a) }), (w) => w.del({ id: new Date(Date.UTC(2025, 0, 1)) })))
        //斷言於汙染移除後進行
        assert.strictEqual(r.has, true, 'del must reject')
        //已連線(進入try), 且關閉被嘗試恰一次
        assert.ok(F.calls.indexOf('connect') >= 0, F.calls.join())
        assert.strictEqual(F.calls.filter((t) => t === 'end').length, 1)
        //既有行為: 關閉失敗之錯誤取代原錯誤(見unit-diagerr F4), 不另送client end failed診斷
        assert.ok(r.rej instanceof Error && r.rej.code === '28P01', textOf(r.rej).slice(0, 200))
        assert.deepStrictEqual(got.filter((a) => a[0] === 'client end failed'), [])
        //對照: 關閉正常時以該整批性失敗reject(證明上列之觸發法確使del於連線之後整批失敗)
        let F2 = fakeOf()
        let r2 = await withDatePollution(() => runOp(build(F2), (w) => w.del({ id: new Date(Date.UTC(2025, 0, 1)) })))
        assert.strictEqual(r2.has, true)
        let t2 = typeof r2.rej === 'string' ? r2.rej : r2.rej.message
        assert.ok(t2.indexOf('internal statement check failed') >= 0, t2)
        assert.ok(F2.calls.indexOf('connect') >= 0, F2.calls.join())
        assert.strictEqual(r2.evs.length, 1)
    })
})


describe('E3 reading functions are not part of this rule: a closing failure still rejects', function() {
    let reads = [
        ['select', (w) => w.select({ id: 'a' })],
        ['selectByPk', (w) => w.selectByPk('a')],
    ]
    for (let [name, run] of reads) {
        it(`[${name}] rejects with the closing failure (masked copy), no closing diagnostic`, async function() {
            let got = []
            let r = await runOp(build(fakeOf({ end: () => leakErr() }), { funLog: (...a) => got.push(a) }), run)
            assert.strictEqual(r.has, true)
            assert.ok(r.rej instanceof Error && r.rej.code === '28P01')
            assert.ok(textOf(r.rej).indexOf(PW) < 0)
            assert.deepStrictEqual(got, [])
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
