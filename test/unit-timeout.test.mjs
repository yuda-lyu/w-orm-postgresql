import assert from 'assert/strict'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import { fakeOf, build, buildRaw, runOp } from './tools/fakePg.mjs'
import { startFakePg, buildReal, okAct } from './tools/fakePgServer.mjs'


//規則帳本 R24(資料庫不回應時, 呼叫必於期限內落定; 真驅動加假協定伺服器, 不需docker; 真資料庫之伺服器端上限見api-write-safety):
//  T1 連線無回應: 八個函數皆reject connection timeout(code為TIMEOUT), error事件恰一次且同訊息, 連線已中斷
//  T2 語句無回應: 依各函數既有之失敗通道回報query timeout; COMMIT無回應者為commit timeout; 其後之語句不再各等一次
//  T3 關閉無回應: 結果不變, 恰一則client end failed診斷(訊息為close ***: 原文close timeout, 本檔之密碼刻意為timeout而經遮罩), 本端socket已銷毀
//  T4 逾時之後: 無client error診斷、無未處理之拒絕、行程可自行結束
//  T5 伺服器端上限先於客端上限: 伺服器之取消(57014)於寬限內送達者, 收到57014而連線未被強制中斷
//  T6 是否為本套件之逾時不以err.code判定: 外來錯誤帶TIMEOUT者照外來錯誤處理
//  T7 選項之有效值與預設; 不可讀者建構即拋錯
//  T8 逾時之訊息為本套件之固定詞彙, 不經遮罩(密碼恰為timeout者仍原樣)
//  T9 連線階段失敗而伺服器不關線(認證失敗、認證機制或TLS不支援): 原錯誤不變, 本端socket於呼叫落定時已銷毀, 重複呼叫不累積連線, 行程可自行結束
//客端寬限為5秒(固定值, 不為測試開放選項): 全部逾時案於同一個before內並行, 共等一次


let LIMIT = 300 //queryTimeoutMs; 連線無回應之案另為connectTimeoutMs
let WAIT = LIMIT + 5000 //語句之客端等待上限
let GUARD = 12000 //防懸置上限(大於兩倍WAIT): 逾此仍未落定者記為NOT_SETTLED, 令各案各自轉紅, 不卡住整個before
let NOT_SETTLED = { has: null, ok: 'not settled', rej: null, evs: [] }
let ROW = { id: 'a', v: 1 }
let ROWS3 = [{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: 'c', v: 3 }]

let OPS = {
    createTable: (w) => w.createTable('t', 'id', { id: 'a' }),
    select: (w) => w.select(),
    selectByPk: (w) => w.selectByPk('a'),
    insert: (w) => w.insert(ROW),
    insertBulk: (w) => w.insertBulk(ROW),
    save: (w) => w.save(ROW),
    del: (w) => w.del(ROW),
    delAll: (w) => w.delAll(),
}

//hangAt, 符合re之第n句(由1起算)不回應, 其餘照over或預設回應
let hangAt = (re, n = 1, over = () => undefined) => () => {
    let k = 0
    return (sql) => {
        if (re.test(sql)) {
            k++
            if (k === n) {
                return 'hang'
            }
        }
        return over(sql) || okAct(sql)
    }
}

//halfInsert, 混合批: 首句INSERT(2筆)只插入1筆, 令insert(returnList)回滾後逐筆重做
let halfInsert = (sql) => (/^insert/i.test(sql) && /\$2/.test(sql) ? { tag: 'INSERT 0 1' } : undefined)
let mixed = (w) => w.insert([{ id: 'a' }, { id: 'b' }], { returnList: true })
let hasRow = (sql) => (/^select/i.test(sql) ? { rows: [{ id: 'a', v: 0 }] } : undefined)

//CASES, [名稱, 假伺服器設定(act為工廠, 每案各取一份狀態), 操作]
let CASES = {}
Object.keys(OPS).forEach((k) => {
    CASES[`conn ${k}`] = [{ start: 'hang' }, OPS[k]]
    CASES[`close ${k}`] = [{ end: 'hang' }, OPS[k]]
    CASES[`normal ${k}`] = [{}, OPS[k]]
})
Object.assign(CASES, {
    'BEGIN insert': [{ mk: hangAt(/^BEGIN/) }, OPS.insert],
    'BEGIN insertBulk': [{ mk: hangAt(/^BEGIN/) }, OPS.insertBulk],
    'INSERT insert': [{ mk: hangAt(/^insert/i) }, OPS.insert],
    'INSERT insertBulk': [{ mk: hangAt(/^insert/i) }, OPS.insertBulk],
    'COMMIT insert': [{ mk: hangAt(/^COMMIT/) }, OPS.insert],
    'COMMIT insertBulk': [{ mk: hangAt(/^COMMIT/) }, OPS.insertBulk],
    'redo ROLLBACK': [{ mk: hangAt(/^ROLLBACK/, 1, halfInsert) }, mixed],
    'redo BEGIN': [{ mk: hangAt(/^BEGIN/, 2, halfInsert) }, mixed],
    'redo INSERT': [{ mk: hangAt(/^insert/i, 2, halfInsert) }, mixed],
    'save preread': [{ mk: hangAt(/^select/i) }, (w) => w.save(ROWS3)],
    'save first': [{ mk: hangAt(/^insert/i) }, (w) => w.save(ROWS3)],
    'save first update': [{ mk: hangAt(/^update/i, 1, hasRow) }, (w) => w.save(ROWS3, { autoInsert: false })],
    'save last': [{ mk: hangAt(/^insert/i, 2) }, (w) => w.save(ROWS3.slice(0, 2))],
    'del first': [{ mk: hangAt(/^delete/i) }, (w) => w.del(ROWS3)],
    'del second': [{ mk: hangAt(/^delete/i, 2) }, (w) => w.del(ROWS3)],
    'stmt delAll': [{ mk: hangAt(/^delete/i) }, OPS.delAll],
    'stmt createTable': [{ mk: hangAt(/^create/i) }, OPS.createTable],
    'stmt select': [{ mk: hangAt(/^select/i) }, OPS.select],
    'stmt selectByPk': [{ mk: hangAt(/^select/i) }, OPS.selectByPk],
    'longer in url': [{ mk: hangAt(/^insert/i), query: 'statement_timeout=77000' }, OPS.insert],
    'server first': [{ pw: 'pw12345678', act: (sql) => (/^insert/i.test(sql) ? { delay: LIMIT + 100, err: { code: '57014', msg: 'canceling statement due to statement timeout' } } : okAct(sql)) }, OPS.insert],
})

//withQuery, 令連線網址帶連線參數query
let withQuery = (url, query) => (query === undefined ? url : `${url}?${query}`)

//runCase, 執行一案並記錄: out(結果、error事件)、changes、logs(診斷)、ms、sqls(伺服器所收語句)、startup、terminates、本端socket是否已銷毀、伺服器端連線是否已關
//密碼刻意為timeout: 本套件之逾時訊息若誤經遮罩即被挖空(T8); 伺服器自身之訊息(外來值)本應遮罩, 該案另給一般密碼
let runCase = async ([srv, run]) => {
    let s = await startFakePg({ ...srv, act: srv.mk ? srv.mk() : srv.act })
    try {
        let logs = []
        let changes = []
        //連線上限只在連線無回應之案給短值: 各案同時起連線, 機器忙碌時握手本身即可能逾300毫秒, 其餘各案會被誤判為連線逾時
        let { w, clients } = buildReal(withQuery(s.urlOf(srv.pw || 'timeout'), srv.query), { connectTimeoutMs: srv.start === 'hang' ? LIMIT : GUARD, queryTimeoutMs: LIMIT, funLog: (...a) => logs.push(a) })
        w.on('change', (m, d, r) => changes.push([m, r]))
        let t0 = Date.now()
        let timer = null
        let out = await Promise.race([runOp(w, run), new Promise((resolve) => {
            timer = setTimeout(resolve, GUARD, NOT_SETTLED)
        })])
        clearTimeout(timer)
        let ms = Date.now() - t0
        let destroyed = clients.map((c) => c.connection.stream.destroyed)
        let closed = srv.end === 'hang' ? null : await s.waitClosed()
        await new Promise((resolve) => setTimeout(resolve, 50)) //其後之驅動事件(中斷所致之error)於此期間發生
        return { out, changes, logs, ms, sqls: s.sqls.slice(), startups: s.startups.slice(), terminates: s.terminates(), destroyed, closed }
    }
    finally {
        await s.close()
    }
}

//runChild, 起各假伺服器後以子行程執行tools內之情境檔, 回傳其輸出、離開碼與印出結果後至結束之毫秒數; argsOf由各伺服器產生引數
let runChild = async (file, srvs, argsOf) => {
    let ss = await Promise.all(srvs.map((srv) => startFakePg(srv)))
    try {
        return await new Promise((resolve, reject) => {
            let p = spawn(process.execPath, [fileURLToPath(new URL(`./tools/${file}`, import.meta.url)), ...argsOf(ss)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
            let so = ''
            let se = ''
            let tOut = null
            let timer = setTimeout(() => p.kill(), 15000) //防懸置上限: 未自行結束者以訊號終止, code為null
            p.stdout.on('data', (d) => {
                so += d
                tOut = tOut === null ? Date.now() : tOut
            })
            p.stderr.on('data', (d) => {
                se += d
            })
            p.on('error', reject)
            p.on('close', (code) => {
                clearTimeout(timer)
                resolve({ code, so, se, tail: tOut === null ? null : Date.now() - tOut })
            })
        })
    }
    finally {
        await Promise.all(ss.map((s) => s.close()))
    }
}


describe('R24 a database that does not answer: every call settles within its limit (real driver, scripted server)', function() {

    let R = {}
    let child = null
    let bads = []
    let onBad = (err) => bads.push(String(err && err.message))

    before(async function() {
        this.timeout(60000)
        process.on('unhandledRejection', onBad)
        let ks = Object.keys(CASES)
        let srvs = [{}, { start: 'hang' }, { act: (sql) => (/^insert/i.test(sql) ? 'hang' : okAct(sql)) }, { end: 'hang' }]
        let [rs, c] = await Promise.all([Promise.all(ks.map((k) => runCase(CASES[k]))), runChild('timeoutScenario.mjs', srvs, (ss) => ss.map((s) => String(s.port)))])
        ks.forEach((k, i) => {
            R[k] = rs[i]
        })
        child = c
    })

    after(function() {
        process.off('unhandledRejection', onBad)
    })

    //expectReject, 整批reject: 固定訊息與code、恰一次error事件且同訊息、不發change、連線兩端皆已關
    let expectReject = (r, mode, message) => {
        assert.equal(r.out.has, true, 'must reject')
        assert.ok(r.out.rej instanceof Error)
        assert.equal(r.out.rej.message, message)
        assert.equal(r.out.rej.code, 'TIMEOUT')
        assert.deepEqual(r.out.evs, [{ m: mode, e: message }])
        assert.deepEqual(r.changes, [])
        assert.deepEqual(r.destroyed, [true])
        assert.equal(r.closed, true, 'the server sees the connection closed')
    }

    //expectOneWait, 語句之客端上限恰等一次: 不早於上限(寬限存在), 且小於兩倍(其後之語句未各等一次)
    let expectOneWait = (r) => {
        assert.ok(r.ms >= WAIT - 50 && r.ms < WAIT * 2, `${r.ms}ms`)
    }

    for (let name of Object.keys(OPS)) {
        it(`T1 [${name}] connecting gets no answer: rejects with connection timeout, one error event, the connection is cut`, function() {
            let r = R[`conn ${name}`]
            expectReject(r, name, 'connection timeout')
            assert.ok(r.ms >= LIMIT - 50 && r.ms < WAIT, `${r.ms}ms: the limit of connecting has no grace`)
            assert.deepEqual(r.sqls, [])
        })
    }

    for (let name of ['insert', 'insertBulk']) {
        it(`T2 [${name}] BEGIN or INSERT gets no answer: rejects with query timeout, no COMMIT is sent and ROLLBACK is not waited for again`, function() {
            let a = R[`BEGIN ${name}`]
            expectReject(a, name, 'query timeout')
            expectOneWait(a)
            assert.deepEqual(a.sqls, ['BEGIN'])
            let b = R[`INSERT ${name}`]
            expectReject(b, name, 'query timeout')
            expectOneWait(b)
            assert.equal(b.sqls.length, 2)
            assert.equal(b.sqls[0], 'BEGIN')
            assert.match(b.sqls[1], /^insert/)
        })

        it(`T2 [${name}] COMMIT gets no answer: rejects with commit timeout (whether it was committed is unknown), no change event`, function() {
            let r = R[`COMMIT ${name}`]
            expectReject(r, name, 'commit timeout')
            expectOneWait(r)
            assert.equal(r.sqls.at(-1), 'COMMIT')
        })
    }

    it('T2 [insert returnList] the redo of a mixed batch (ROLLBACK, the second BEGIN, a per-row INSERT) gets no answer: rejects with query timeout, no COMMIT', function() {
        for (let [k, n] of [['redo ROLLBACK', 3], ['redo BEGIN', 4], ['redo INSERT', 5]]) {
            let r = R[k]
            expectReject(r, 'insert', 'query timeout')
            expectOneWait(r)
            assert.equal(r.sqls.length, n, `${k}: ${r.sqls.join(' | ')}`)
            assert.ok(!r.sqls.includes('COMMIT'), k)
        }
    })

    it('T2 [save] the preread gets no answer: the whole call rejects with query timeout', function() {
        let r = R['save preread']
        expectReject(r, 'save', 'query timeout')
        expectOneWait(r)
        assert.equal(r.sqls.length, 1)
    })

    for (let [k, re] of [['save first', /^insert/i], ['save first update', /^update/i]]) {
        it(`T2 [${k}] the write of a row that is not the last gets no answer: the whole call rejects with query timeout, the next row is not sent, only one wait`, function() {
            let r = R[k]
            assert.equal(r.out.has, true)
            assert.equal(r.out.rej.message, 'query timeout')
            assert.equal(r.out.rej.code, 'TIMEOUT')
            expectOneWait(r)
            //該筆定案為失敗(逐筆事件)後, 下一筆之預讀使整批reject(整批事件)
            assert.deepEqual(r.out.evs, [{ m: 'save', e: 'query timeout' }, { m: 'save', e: 'query timeout' }])
            assert.deepEqual(r.changes, [])
            assert.equal(r.sqls.length, 2, r.sqls.join(' | '))
            assert.match(r.sqls[1], re)
            assert.deepEqual(r.destroyed, [true])
        })
    }

    it('T2 [save] the write of the last row gets no answer: resolves, that row is ok:0 with query timeout, the rows before it keep their results', function() {
        let r = R['save last']
        assert.equal(r.out.has, false)
        assert.deepEqual(r.out.ok, [
            { n: 1, nInserted: 1, nModified: 0, ok: 1 },
            { n: 1, nInserted: 0, nModified: 0, ok: 0, err: 'query timeout' },
        ])
        assert.deepEqual(r.out.evs, [{ m: 'save', e: 'query timeout' }])
        expectOneWait(r)
        assert.equal(r.closed, true)
    })

    it('T2 [del] a row gets no answer: that row and every row after it are ok:0 with query timeout, and nothing more is sent', function() {
        let bad = { n: 1, nDeleted: 0, ok: 0, err: 'query timeout' }
        let a = R['del first']
        assert.equal(a.out.has, false)
        assert.deepEqual(a.out.ok, [bad, bad, bad])
        assert.equal(a.sqls.length, 1)
        assert.equal(a.out.evs.length, 3)
        expectOneWait(a)
        let b = R['del second']
        assert.deepEqual(b.out.ok, [{ n: 1, nDeleted: 1, ok: 1 }, bad, bad])
        assert.equal(b.sqls.length, 2)
        expectOneWait(b)
        assert.equal(b.closed, true)
    })

    it('T2 [insert] the connection string allows more time than opt.queryTimeoutMs: it only changes the limit of the server, this package still gives up 5 s after opt.queryTimeoutMs', function() {
        let r = R['longer in url']
        assert.equal(r.startups[0].statement_timeout, '77000')
        expectReject(r, 'insert', 'query timeout')
        expectOneWait(r)
    })

    for (let name of ['delAll', 'createTable', 'select', 'selectByPk']) {
        it(`T2 [${name}] the statement gets no answer: rejects with query timeout`, function() {
            let r = R[`stmt ${name}`]
            expectReject(r, name, 'query timeout')
            expectOneWait(r)
            assert.equal(r.sqls.length, 1)
        })
    }

    for (let name of Object.keys(OPS)) {
        it(`T3 [${name}] closing gets no answer: resolves the same result as usual, one client end failed diagnostic, the local socket is destroyed`, function() {
            let base = R[`normal ${name}`]
            let r = R[`close ${name}`]
            assert.equal(base.out.has, false)
            assert.equal(r.out.has, false, String(r.out.rej))
            assert.deepEqual(r.out.ok, base.out.ok)
            assert.deepEqual(r.changes, base.changes)
            assert.deepEqual(r.out.evs, [])
            assert.deepEqual(r.logs.map((a) => [a[0], a[1]]), [['client end failed', { mode: name, errType: 'Error', errCode: 'TIMEOUT' }]])
            assert.equal(r.logs[0][2].code, 'TIMEOUT')
            assert.equal(r.logs[0][2].message, 'close ***') //原文為close timeout; 診斷之細節一律經遮罩, 而本檔之密碼刻意為timeout
            assert.ok(r.ms >= 4950 && r.ms < 10000, `${r.ms}ms`)
            assert.deepEqual(r.destroyed, [true])
        })

        it(`[${name}] a server that answers: no timeout, no diagnostic, a regular goodbye, and the server got statement_timeout from opt.queryTimeoutMs`, function() {
            let r = R[`normal ${name}`]
            assert.equal(r.out.has, false)
            assert.deepEqual(r.out.evs, [])
            assert.deepEqual(r.logs, [])
            assert.ok(r.ms < 5000, `${r.ms}ms`)
            assert.equal(r.terminates, 1)
            assert.equal(r.closed, true)
            assert.equal(r.startups.length, 1)
            assert.equal(r.startups[0].statement_timeout, String(LIMIT))
        })
    }

    it('statement sequences of answered calls are unchanged', function() {
        let sql = (k) => R[`normal ${k}`].sqls
        assert.deepEqual(sql('insert'), ['BEGIN', 'insert into "t" ("id", "v") values ($1, $2) ON CONFLICT ("id") DO NOTHING', 'COMMIT'])
        assert.deepEqual(sql('insertBulk'), ['BEGIN', 'insert into "t" ("id", "v") values ($1, $2)', 'COMMIT'])
        assert.deepEqual(sql('select'), ['select * from "t" as "$t"'])
        assert.deepEqual(sql('selectByPk'), ['select * from "t" as "$t" where "id" = $1'])
        assert.deepEqual(sql('del'), ['delete from "t" as "$t" where "id" = $1'])
        assert.deepEqual(sql('delAll'), ['delete from "t" as "$t"'])
        assert.equal(sql('save').length, 2)
        assert.equal(sql('createTable').length, 1)
    })

    it('T4 after a timeout there is no client error diagnostic and no unhandled rejection', function() {
        for (let k of Object.keys(CASES)) {
            if (!/^close /.test(k)) {
                assert.deepEqual(R[k].logs, [], k)
            }
        }
        assert.deepEqual(bads, [])
    })

    it('T4 a process ends by itself after the timeouts (no timer and no socket is left behind)', function() {
        assert.equal(child.code, 0, `${child.code} ${child.se.slice(0, 500)}`)
        assert.deepEqual(JSON.parse(child.so), {
            rs: ['resolved', 'connection timeout/TIMEOUT', 'query timeout/TIMEOUT', 'resolved'],
            labels: ['client end failed'],
            bads: [],
        })
        assert.ok(child.tail < 5000, `${child.tail}ms after printing`)
    })

    it('T5 the server cancels the statement a little after the limit (inside the grace of the client): the caller gets 57014, the connection is not cut (ROLLBACK and a regular goodbye are sent)', function() {
        let r = R['server first']
        assert.equal(r.out.has, true)
        assert.equal(r.out.rej.code, '57014')
        assert.equal(r.out.rej.message, 'canceling statement due to statement timeout')
        assert.deepEqual(r.out.evs, [{ m: 'insert', e: r.out.rej.message }])
        assert.equal(r.sqls.at(-1), 'ROLLBACK')
        assert.equal(r.terminates, 1)
        assert.ok(r.ms >= LIMIT, `${r.ms}ms`)
    })

})


describe('R24 T9 connecting fails and the server keeps the connection open: this package cuts it (real driver, scripted server)', function() {

    //KINDS, [假伺服器收到啟動封包後之行為, 連線網址之密碼(null為不帶), 連線參數, 期望之訊息, 期望之code]; TLS一類之假伺服器對SSLRequest回N
    let KINDS = {
        'the login is refused': ['error', 'pw12345678', undefined, 'password authentication failed for user "fakeuser"', '28P01'],
        'no password although the server asks for one': ['scram', null, undefined, 'SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string', undefined],
        'the signature of the server does not match': ['scram', 'pw12345678', undefined, 'SASL: SCRAM-SERVER-FINAL-MESSAGE: server signature does not match', undefined],
        'the login method is not supported': ['mechanism', 'pw12345678', undefined, 'SASL: Only mechanism(s) SCRAM-SHA-256 are supported', undefined],
        'the server does not support TLS': ['ok', 'pw12345678', 'ssl=true', 'The server does not support SSL connections', undefined],
    }
    let N = 20
    let urlOf = (s, pw) => (pw === null ? `postgres://fakeuser@127.0.0.1:${s.port}` : s.urlOf(pw))

    //one, 執行一次; destroyed於呼叫落定之當下量得, 伺服器端於其後確認連線已關
    let one = async ([start, pw, query], run) => {
        let s = await startFakePg({ start })
        try {
            let logs = []
            let changes = []
            let { w, clients } = buildReal(withQuery(urlOf(s, pw), query), { connectTimeoutMs: GUARD, funLog: (...a) => logs.push(a) })
            w.on('change', (m) => changes.push(m))
            let out = await runOp(w, run)
            let destroyed = clients.map((c) => c.connection.stream.destroyed)
            let closed = await s.waitClosed()
            return { out, destroyed, closed, logs, changes, sqls: s.sqls }
        }
        finally {
            await s.close()
        }
    }

    //many, 同一實例依序執行N次: left為每次落定當下本端尚未銷毀之socket數, peak為伺服器端曾同時開著之最多連線數
    //(每次先等伺服器端確認已關才起下一次, 令peak不受兩端先後影響; 未關者只等一次, 其後不再等)
    let many = async ([start, pw, query]) => {
        let s = await startFakePg({ start })
        try {
            let { w, clients } = buildReal(withQuery(urlOf(s, pw), query), { connectTimeoutMs: GUARD, funLog: () => {} })
            let rs = []
            let left = []
            let closed = true
            for (let i = 0; i < N; i++) {
                rs.push(await w.select().then(() => 'resolved', (err) => err.message))
                left.push(clients.filter((c) => !c.connection.stream.destroyed).length)
                closed = closed && await s.waitClosed()
            }
            return { rs, left, nClient: clients.length, peak: s.peak() }
        }
        finally {
            await s.close()
        }
    }

    let R = {}
    let M = {}
    let child = null
    let env = {}

    before(async function() {
        this.timeout(60000)
        //不帶密碼者, 驅動會改讀環境變數與使用者之密碼檔: 測試期間移除前者並指向不存在之檔
        for (let [k, v] of [['PGPASSWORD', undefined], ['PGPASSFILE', fileURLToPath(new URL('./_no_such_pgpass', import.meta.url))]]) {
            env[k] = process.env[k]
            delete process.env[k]
            if (v !== undefined) {
                process.env[k] = v
            }
        }
        let ks = Object.values(KINDS)
        let jobs = Object.entries(KINDS).flatMap(([k, v]) => [
            ...Object.keys(OPS).map((name) => one(v, OPS[name]).then((r) => {
                R[`${k} ${name}`] = r
            })),
            many(v).then((r) => {
                M[k] = r
            }),
        ])
        jobs.push(runChild('connFailScenario.mjs', ks.map(([start]) => ({ start, end: 'hang' })), (ss) => [JSON.stringify(ss.map((s, i) => ({ url: withQuery(urlOf(s, ks[i][1]), ks[i][2]), db: 'app' })))]).then((r) => {
            child = r
        }))
        await Promise.all(jobs)
    })

    after(function() {
        for (let [k, v] of Object.entries(env)) {
            delete process.env[k]
            if (v !== undefined) {
                process.env[k] = v
            }
        }
    })

    for (let [k, [, , , message, code]] of Object.entries(KINDS)) {
        for (let name of Object.keys(OPS)) {
            it(`[${name}] ${k}: rejects the error of the driver unchanged, one error event, and the local socket is already destroyed when the call settles`, function() {
                let r = R[`${k} ${name}`]
                assert.equal(r.out.has, true)
                assert.equal(r.out.rej.message, message)
                assert.equal(r.out.rej.code, code)
                assert.deepEqual(r.out.evs, [{ m: name, e: message }])
                assert.deepEqual(r.changes, [])
                assert.deepEqual(r.sqls, [])
                assert.deepEqual(r.destroyed, [true])
                assert.equal(r.closed, true, 'the server sees the connection closed')
                assert.deepEqual(r.logs, [], 'cutting the connection is not reported as an interruption')
            })
        }

        it(`${k}: ${N} calls one after another never leave a connection behind`, function() {
            let r = M[k]
            assert.deepEqual(r.rs, Array(N).fill(message))
            assert.equal(r.nClient, N)
            assert.deepEqual(r.left, Array(N).fill(0))
            assert.equal(r.peak, 1)
        })
    }

    it('a process ends by itself after these failures although no server closes its side', function() {
        assert.equal(child.code, 0, `${child.code} ${child.se.slice(0, 500)}`)
        assert.deepEqual(JSON.parse(child.so), { rs: Object.values(KINDS).map((v) => v[3]), labels: [], bads: [] })
        assert.ok(child.tail < 5000, `${child.tail}ms after printing`)
    })

})


describe('R24 what counts as a timeout of this package (scripted driver)', function() {

    it('T6 an error of the driver that carries code TIMEOUT is an ordinary driver error: the original object is rejected, and the connection is used and closed as usual', async function() {
        let orig = Object.assign(new Error('from elsewhere'), { code: 'TIMEOUT' })
        let F = fakeOf({ query: (t) => (/^insert/i.test(t) ? { throws: orig } : undefined) })
        let r = await runOp(build(F), OPS.insert)
        assert.equal(r.rej, orig)
        assert.deepEqual(r.evs, [{ m: 'insert', e: 'from elsewhere' }])
        assert.deepEqual(F.calls.slice(-2), ['ROLLBACK', 'end'])
        let F2 = fakeOf({ conn: () => orig })
        assert.equal((await runOp(build(F2), OPS.select)).rej, orig)
        //關閉失敗亦同: 只有診斷
        let got = []
        let F3 = fakeOf({ end: () => orig })
        let r3 = await runOp(build(F3, { funLog: (...a) => got.push(a) }), OPS.select)
        assert.equal(r3.has, false)
        assert.equal(got.length, 1)
        assert.equal(got[0][2].message, 'from elsewhere')
    })

    it('after a timeout the connection is not used again: no ROLLBACK, no end()', async function() {
        //計時器一律縮為1毫秒(只驗逾時之後之呼叫, 上限之數值見T7); 各呼叫另以真實計時器設上限, 不落定者以固定記號回傳
        let old = globalThis.setTimeout
        globalThis.setTimeout = (fn, t, ...a) => old(fn, 1, ...a)
        try {
            for (let [name, run] of Object.entries(OPS)) {
                let held = /^select/.test(name) ? /^select/i : /^(insert|delete|create)/i
                let F = fakeOf({ query: (t) => (held.test(t) ? new Promise(() => {}) : undefined) })
                let r = await Promise.race([runOp(build(F), run), new Promise((resolve) => old(resolve, 3000, 'not settled'))])
                assert.notEqual(r, 'not settled', name)
                assert.deepEqual(r.evs, [{ m: name, e: 'query timeout' }], name)
                assert.match(F.calls.at(-1), held, name)
                assert.ok(!F.calls.includes('end'), name)
            }
        }
        finally {
            globalThis.setTimeout = old
        }
    })

    it('a driver call that throws synchronously is reported like a rejection', async function() {
        let orig = new Error('sync boom')
        let Base = fakeOf()
        let F = class extends Base {
            query() {
                throw orig
            }
        }
        let r = await runOp(build(F), OPS.select)
        assert.equal(r.rej, orig)
        assert.ok(Base.calls.includes('end'))
    })

})


describe('R24 opt.connectTimeoutMs and opt.queryTimeoutMs', function() {

    //probe, 以假驅動執行一次select, 回傳建構驅動之引數與所起之計時器毫秒數(依序為連線、語句、關閉)
    let probe = async (ex) => {
        let cfgs = []
        let Base = fakeOf()
        let F = class extends Base {
            constructor(cfg) {
                super(cfg)
                cfgs.push(cfg)
            }
        }
        let w = buildRaw(F, { url: 'postgres://u:p@127.0.0.1:1', db: 'd', cl: 't', pk: 'id', ...ex })
        let ms = []
        let old = globalThis.setTimeout
        globalThis.setTimeout = (fn, t, ...a) => {
            ms.push(t)
            return old(fn, t, ...a)
        }
        try {
            await w.select()
        }
        finally {
            globalThis.setTimeout = old
        }
        return { cfgs, ms }
    }

    it('T7 the defaults: 30 s to connect, 5 min per statement (enforced by the server), a client grace of 5 s, 5 s to close', async function() {
        let r = await probe({})
        assert.deepEqual(r.cfgs, [{ connectionString: 'postgres://u:p@127.0.0.1:1/d', statement_timeout: 300000 }])
        assert.deepEqual(r.ms, [30000, 305000, 5000])
    })

    it('T7 valid values are used (an integer from 1 to 2147483647, a numeric string included)', async function() {
        for (let [v, n] of [[900, 900], ['900', 900], [1, 1], [2147483647, 2147483647]]) {
            let q = await probe({ queryTimeoutMs: v })
            assert.equal(q.cfgs[0].statement_timeout, n)
            assert.deepEqual(q.ms, [30000, Math.min(n + 5000, 2147483647), 5000], String(v))
        }
        //連線上限取大值者(1毫秒者可能先於假驅動落定)
        for (let [v, n] of [[900, 900], ['900', 900], [2147483647, 2147483647]]) {
            let c = await probe({ connectTimeoutMs: v })
            assert.deepEqual(c.ms, [n, 305000, 5000], String(v))
            assert.equal(c.cfgs[0].statement_timeout, 300000)
        }
        assert.equal((await probe({ connectTimeoutMs: 1 })).ms[0], 1)
    })

    it('T7 every other value is treated as not given: the default is used (Infinity and null do not mean no limit)', async function() {
        for (let v of [undefined, null, 0, -1, 1.5, Infinity, NaN, 'abc', '', 2147483648, true, {}, [], Object(900)]) {
            let r = await probe({ connectTimeoutMs: v, queryTimeoutMs: v })
            assert.deepEqual(r.ms, [30000, 305000, 5000], String(v))
            assert.equal(r.cfgs[0].statement_timeout, 300000, String(v))
        }
    })

    it('T7 a value that cannot be read makes the constructor throw a fixed message', function() {
        for (let name of ['connectTimeoutMs', 'queryTimeoutMs']) {
            let rv = Proxy.revocable({}, {})
            rv.revoke()
            assert.throws(() => buildRaw(fakeOf(), { [name]: rv.proxy }), { message: `invalid opt.${name}: must be a readable value` })
            assert.throws(() => buildRaw(fakeOf(), {
                get [name]() {
                    throw new Error('secret text')
                },
            }), { message: `invalid opt.${name}: must be a readable value` })
        }
    })

    it('a statement_timeout written in the connection string wins over opt.queryTimeoutMs on the server (behaviour of the driver, documented)', async function() {
        let s = await startFakePg()
        try {
            let { w } = buildReal(withQuery(s.urlOf(), 'statement_timeout=77'), { queryTimeoutMs: 900 })
            await w.select()
            assert.equal(s.startups[0].statement_timeout, '77')
        }
        finally {
            await s.close()
        }
    })

})
