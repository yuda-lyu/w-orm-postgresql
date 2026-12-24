import assert from 'assert'
import pg from 'pg'
import WOrm from '../src/WOrmPostgresql.mjs'
import { startPg, stopPg } from './tools/pgContainer.mjs'
import { buildCells, runCell, ensureExt, newClient, show, oracle, TYPES } from './tools/pkMatrix.mjs'


//規則帳本 R20(insert returnList: true 之逐筆結果以資料庫之判定為準) 與 R21(createTable 型別推定):
//  真PostgreSQL(自建容器, 測畢即銷毀), 真pg驅動, 不mock接縫.
//  M1 主鍵欄型別 x 輸入寫法 x 情境(新插入/已存在/同批重複[同寫法與不同寫法]/新舊交錯/資料庫拒收)之矩陣, 逐格以資料庫自身之判定為oracle
//     (逐筆單列INSERT ... ON CONFLICT DO NOTHING之rowCount, 不經被測碼, 不以JS模擬型別轉換): 逐筆結果須與之相同, 失敗時表不留下任何列(含不得於COMMIT之後才拋錯)
//  M2 兩個連線併發插入同一批主鍵(寫法不同): 每個主鍵恰有一方報告為已插入
//  M3 BEFORE INSERT觸發器改寫主鍵: 全新或全已存在由筆數判定; 有交錯者由資料庫逐筆判定(方案B), 結果與表內容為實際提交之交易所得
//  M4 大批次(超出單一語句之主鍵筆數上限、單一INSERT之綁定參數上限): 批次切分與重複處理正確
//  M5 外審所提三類(型別修飾NUMERIC(p,s)與TIMESTAMPTZ(p)、有損之::text[extra_float_digits=0]、改寫主鍵之觸發器): 方案B下為一般之案, 逐筆結果與表內容須等於資料庫逐筆INSERT之判定
//  M6 寫入完成(真COMMIT或真語句)之後client.end()失敗: 呼叫resolve原結果、資料已在、送出一次診斷; 讀取類亦同(資料已取得)
//  M7 重做於真資料庫之行為: row層級觸發器於兩個交易皆執行(第一次於ROLLBACK前先執行), statement層級觸發器以實際提交之交易計, 重做中任一步失敗全部回滾
//  T1 createTable型別推定: BIGINT欄讀回為字串(驅動行為)、真Date為TIMESTAMPTZ


let ctName = 'worm-test-pg-returnlist'
let ct = null
let admin = null
let hasCitext = false


let mk = (cl, pk = 'id') => {
    let w = WOrm({ url: ct.url, db: ct.db, cl, pk })
    w.on('error', () => {})
    return w
}


before(async function() {
    this.timeout(300000)
    ct = await startPg(ctName)
    admin = await newClient(ct)
    hasCitext = await ensureExt(admin, 'citext')
})

after(async function() {
    this.timeout(60000)
    if (admin) {
        await admin.end().catch(() => {})
    }
    await stopPg(ctName)
})


describe('M1 insert returnList: per-row result equals the database judgment (primary key type x spelling x scenario)', function() {
    let results = []

    before(async function() {
        this.timeout(900000)
        let cells = buildCells().filter((c) => c.needs !== 'citext' || hasCitext)
        let i = 0
        for (let cell of cells) {
            i++
            results.push(await runCell(WOrm, ct, admin, cell, `pm_${i}`))
        }
    })

    //fmt, 不符之格之可讀描述(輸入、資料庫判定、實際回傳、表內新增列數)
    let fmt = (x) => {
        let o = x.oracle.list !== undefined ? `[${x.oracle.list.join(',')}]` : `ERR(${x.oracle.error})`
        let a = x.actual.list !== undefined ? `[${x.actual.list.join(',')}]` : `REJ(${String(x.actual.rej).slice(0, 50)})`
        return `${x.cell.id} in=${x.cell.inputs.map(show).join(' ')} db=${o} got=${a} rowsAdded=${x.committed.length - x.before.length}`
    }

    TYPES.forEach((t) => {
        it(`${t.id}: every cell equals the database judgment`, function() {
            if (t.needs === 'citext' && !hasCitext) {
                this.skip()
            }
            let rs = results.filter((x) => x.cell.type === t.id)
            assert.ok(rs.length >= 15, `cells of ${t.id}: ${rs.length}`)
            let bad = rs.filter((x) => !x.ok)
            assert.strictEqual(bad.length, 0, `${bad.length}/${rs.length} cells differ from the database:\n${bad.slice(0, 12).map(fmt).join('\n')}`)
        })
    })

    //鑑別力: oracle本身須涵蓋三類判定(新插入、已存在或同批重複、資料庫拒收), 且有大量[不同寫法指到同一列]之格(否則以JS字串比對即可全過, 矩陣無鑑別力)
    it('the matrix discriminates: cells with an inserted row, a skipped row, a mix of both, a database rejection, and spellings that differ as text but are the same row', function() {
        let oks = results.filter((x) => x.oracle.list !== undefined)
        let nIns = oks.filter((x) => x.oracle.list.includes(1)).length
        let nSkip = oks.filter((x) => x.oracle.list.includes(0)).length
        let nMix = oks.filter((x) => x.oracle.list.includes(1) && x.oracle.list.includes(0)).length
        let nErr = results.filter((x) => x.oracle.error !== undefined).length
        let nAlias = oks.filter((x) => {
            //任一被判為已存在(0)之輸入, 其文字寫法與表內或先前被插入者之任何輸入皆不同: 以輸入之顯示字串判斷
            let seen = new Set()
            let alias = false
            x.cell.inputs.forEach((v, i) => {
                let s = show(v)
                if (x.oracle.list[i] === 0 && !seen.has(s) && !x.cell.seed.some((sv) => show(sv) === s)) {
                    alias = true
                }
                seen.add(s)
            })
            return alias
        }).length
        assert.ok(nIns >= 300 && nSkip >= 150 && nMix >= 10 && nErr >= 10 && nAlias >= 80, JSON.stringify({ nIns, nSkip, nMix, nErr, nAlias, all: results.length }))
        assert.ok(results.length >= 500, `cells: ${results.length}`)
    })

    //每個型別都有[寫入失敗時表不留下任何列]之格(整批失敗之回滾), 且修前會在COMMIT之後才拋錯之格(rowsAdded>0且reject)全數消失
    it('no cell rejects after rows were committed (nothing may throw after COMMIT)', function() {
        let bad = results.filter((x) => x.actual.rej !== undefined && x.committed.length !== x.before.length)
        assert.strictEqual(bad.length, 0, bad.slice(0, 10).map(fmt).join('\n'))
    })
})


describe('M2 two connections insert overlapping keys concurrently (different spellings): each key is reported as inserted by exactly one side', function() {
    //兩邊鍵序一致(升序): 兩個交易以相反序插入同一批鍵時由PostgreSQL之鎖序反轉而死結(deadlock detected), 為資料庫對該寫法之既有處置(整個交易回滾、insert reject), 與逐筆結果無關, 故不在本案
    //A為鍵1..N(補零字串), B為鍵N/2+1..N/2+N(數字): 重疊之N/2個鍵由先到者插入, 後到者之該部分為已存在, 令兩邊皆可能走到[交錯]之逐筆比對
    let N = 60
    let H = N / 2
    let pad = (k) => String(k).padStart(4, '0')

    for (let round = 0; round < 4; round++) {
        it(`INTEGER primary key, round ${round}`, async function() {
            this.timeout(120000)
            let tbl = `pm_conc_${round}`
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
            await admin.query(`CREATE TABLE "${tbl}" ("id" INTEGER PRIMARY KEY, "w" TEXT)`)
            try {
                //w為寫入者之記號: 逐鍵核對[報告為已插入之一方]即表內該列之實際寫入者(不只核對兩方旗標之和)
                let a = []
                let b = []
                for (let k = 1; k <= N; k++) {
                    a.push({ id: pad(k), w: 'A' }) //'0001'
                    b.push({ id: H + k, w: 'B' }) //數字
                }
                //偶數輪A先送出, 奇數輪B先送出
                let pa = () => mk(tbl).insert(a, { returnList: true })
                let pb = () => mk(tbl).insert(b, { returnList: true })
                let [ra, rb] = round % 2 === 0 ? await Promise.all([pa(), pb()]) : (await Promise.all([pb(), pa()])).reverse()
                let cnt = (await admin.query(`SELECT count(*)::int AS n FROM "${tbl}"`)).rows[0].n
                assert.strictEqual(cnt, H + N)
                assert.strictEqual(ra.length, N)
                assert.strictEqual(rb.length, N)
                let writers = new Map((await admin.query(`SELECT "id", "w" FROM "${tbl}"`)).rows.map((r) => [r.id, r.w]))
                for (let key = 1; key <= H + N; key++) {
                    let fa = key <= N ? ra[key - 1].nInserted : 0
                    let fb = key > H ? rb[key - H - 1].nInserted : 0
                    assert.strictEqual(fa + fb, 1, `key ${key}: A=${fa} B=${fb}`)
                    //報告為已插入之一方須為該列之實際寫入者(兩方之贏家整組對調時此處必失敗)
                    assert.strictEqual(writers.get(key), fa === 1 ? 'A' : 'B', `key ${key}: A=${fa} B=${fb} writer=${writers.get(key)}`)
                }
                //各邊報告之筆數等於其實際插入之列數(以表內列之總數核對: 兩邊之和為H+N)
                let sum = ra.concat(rb).reduce((s, x) => s + x.nInserted, 0)
                assert.strictEqual(sum, H + N)
            }
            finally {
                await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
            }
        })
    }
})


describe('M3 a BEFORE INSERT trigger that rewrites the primary key', function() {
    let tbl = 'pm_trigger'

    before(async function() {
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        await admin.query(`CREATE TABLE "${tbl}" ("id" TEXT PRIMARY KEY)`)
        await admin.query(`CREATE OR REPLACE FUNCTION pm_lower() RETURNS trigger AS $$ BEGIN NEW."id" := lower(NEW."id"); RETURN NEW; END $$ LANGUAGE plpgsql`)
        await admin.query(`CREATE TRIGGER pm_lower BEFORE INSERT ON "${tbl}" FOR EACH ROW EXECUTE FUNCTION pm_lower()`)
    })

    after(async function() {
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        await admin.query('DROP FUNCTION IF EXISTS pm_lower()')
    })

    let ids = async () => (await admin.query(`SELECT "id" FROM "${tbl}" ORDER BY 1`)).rows.map((r) => r.id)

    it('every input inserted (count of returned rows equals the number of inputs): decided without matching, result is exact', async function() {
        await admin.query(`DELETE FROM "${tbl}"`)
        let r = await mk(tbl).insert([{ id: 'A' }, { id: 'B' }], { returnList: true })
        assert.deepStrictEqual(r.map((x) => x.nInserted), [1, 1])
        assert.deepStrictEqual(await ids(), ['a', 'b'])
    })

    it('no input inserted (no returned row): decided without matching, result is exact', async function() {
        await admin.query(`DELETE FROM "${tbl}"`)
        await admin.query(`INSERT INTO "${tbl}" VALUES ('a'), ('b')`)
        let r = await mk(tbl).insert([{ id: 'A' }, { id: 'B' }], { returnList: true })
        assert.deepStrictEqual(r.map((x) => x.nInserted), [0, 0])
        assert.deepStrictEqual(await ids(), ['a', 'b'])
    })

    it('a mix (the stored key differs from the given one): the result is what the database decides one input at a time, and the rows are the ones committed', async function() {
        await admin.query(`DELETE FROM "${tbl}"`)
        await admin.query(`INSERT INTO "${tbl}" VALUES ('a')`)
        let evs = []
        let w = mk(tbl)
        w.on('error', (m, d, e) => evs.push(e))
        //'A'被觸發器改為'a'而與既有列衝突(略過), 'C'改為'c'而插入: 資料庫逐筆判定為[0, 1]
        let r = await w.insert([{ id: 'A' }, { id: 'C' }], { returnList: true })
        assert.deepStrictEqual(r.map((x) => x.nInserted), [0, 1])
        assert.strictEqual(evs.length, 0)
        assert.deepStrictEqual(await ids(), ['a', 'c'])
    })

    it('the same input without returnList is unaffected (result and rows)', async function() {
        await admin.query(`DELETE FROM "${tbl}"`)
        await admin.query(`INSERT INTO "${tbl}" VALUES ('a')`)
        let r = await mk(tbl).insert([{ id: 'A' }, { id: 'C' }])
        assert.deepStrictEqual(r, { n: 2, nInserted: 1, ok: 1 })
        assert.deepStrictEqual(await ids(), ['a', 'c'])
    })
})


describe('M5 cases the text-matching scheme got wrong (type modifiers, a lossy ::text, a trigger that moves keys): now equal to the database judgment', function() {
    //外審發現且以真PG重現: 舊方案(以[RETURNING "pk"::text與"pk" = $n之比對]映回輸入序)於下列情形與資料庫逐筆判定不同(靜默誤標或誤拒);
    //方案B(混合時ROLLBACK, 新交易逐筆INSERT以rowCount判定)後皆為一般之案: 逐筆結果與表內容須等於資料庫逐筆INSERT之判定(oracle, 不經被測碼)
    let gaps = [
        { name: 'NUMERIC(4,1) primary key: 1.04 is stored as 1.0, then 1.0 conflicts (the comparison does not re-apply the column scale)', ddl: 'NUMERIC(4,1)', seed: [], inputs: ['1.04', '1.0'] },
        { name: 'NUMERIC(4,1) primary key: two inputs that round to the same stored value', ddl: 'NUMERIC(4,1)', seed: [], inputs: ['1.04', '1.04'] },
        { name: 'TIMESTAMPTZ(0) primary key: fractional seconds are rounded when stored', ddl: 'TIMESTAMPTZ(0)', seed: [], inputs: ['2025-01-01T00:00:00.6Z', '2025-01-01T00:00:01Z'] },
        { name: 'DOUBLE PRECISION primary key under extra_float_digits=0 (lossy ::text: two different values have the same text)', ddl: 'DOUBLE PRECISION', seed: [1], inputs: ['1', '1.0000000000000002'], floatDigits: 0 },
        { name: 'BEFORE INSERT trigger that moves keys onto each other (A to Y, B to A) while Y exists', ddl: 'TEXT', seed: ['Y'], inputs: ['A', 'B'], trigger: true },
    ]

    gaps.forEach((g, gi) => {
        it(`${g.name}`, async function() {
            this.timeout(60000)
            let tbl = `pm_gap_${gi}`
            await admin.query(`DROP TABLE IF EXISTS "${tbl}" CASCADE`)
            await admin.query(`CREATE TABLE "${tbl}" ("id" ${g.ddl} PRIMARY KEY)`)
            if (g.trigger) {
                await admin.query(`CREATE OR REPLACE FUNCTION pm_gap_move() RETURNS trigger AS $$ BEGIN IF NEW."id" = 'A' THEN NEW."id" := 'Y'; ELSIF NEW."id" = 'B' THEN NEW."id" := 'A'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
                await admin.query(`CREATE TRIGGER pm_gap_move BEFORE INSERT ON "${tbl}" FOR EACH ROW EXECUTE FUNCTION pm_gap_move()`)
            }
            for (let v of g.seed) {
                await admin.query({ text: `INSERT INTO "${tbl}" ("id") VALUES ($1)`, values: [v] })
            }
            let before = (await admin.query(`SELECT "id"::text AS t FROM "${tbl}" ORDER BY 1`)).rows.map((r) => r.t)
            let dbName = ct.db
            let dbLevel = g.floatDigits !== undefined
            let actual = null
            let o = null
            try {
                if (dbLevel) {
                    await admin.query(`ALTER DATABASE "${dbName}" SET extra_float_digits = ${g.floatDigits}`)
                }
                //oracle(逐筆單列INSERT, 與被測碼無關)於直連之admin連線取得: 其連線建立於設定之前, 故float之oracle不受影響(oracle只比rowCount, 不取文字)
                o = await oracle(admin, tbl, g.inputs)
                try {
                    let list = await mk(tbl).insert(g.inputs.map((v) => ({ id: v })), { returnList: true })
                    actual = { list: list.map((x) => x.nInserted) }
                }
                catch (err) {
                    actual = { rej: String(err && err.message) }
                }
            }
            finally {
                if (dbLevel) {
                    await admin.query(`ALTER DATABASE "${dbName}" RESET extra_float_digits`)
                }
            }
            let after = (await admin.query(`SELECT "id"::text AS t FROM "${tbl}" ORDER BY 1`)).rows.map((r) => r.t)
            await admin.query(`DROP TABLE IF EXISTS "${tbl}" CASCADE`)
            if (g.trigger) {
                await admin.query('DROP FUNCTION IF EXISTS pm_gap_move()')
            }
            //資料庫之判定為oracle; 套件須逐筆相同且表內容相同(oracle為拒收者須為reject且表不變)
            let same = o.error !== undefined ? actual.rej !== undefined && JSON.stringify(after) === JSON.stringify(before) : actual.list !== undefined && JSON.stringify(actual.list) === JSON.stringify(o.list) && JSON.stringify(after) === JSON.stringify(o.state)
            assert.ok(same, `${g.name}: oracle=${JSON.stringify(o)} actual=${JSON.stringify(actual)} before=${JSON.stringify(before)} after=${JSON.stringify(after)}`)
            //鑑別力前提: 此格之oracle為[有交錯]之判定(不是全插入或全未插入, 那兩者舊方案亦正確), 或為拒收
            if (o.error === undefined) {
                assert.ok(o.list.includes(0) && o.list.includes(1), `the case must be a mix, otherwise it does not discriminate: ${JSON.stringify(o.list)}`)
            }
        })
    })
})


describe('M4 large batches: statement splitting and duplicates', function() {
    //expect, 整數主鍵之預期: 輸入第一次出現且不在seed內者為已插入(整數之語意簡單, 不需逐筆查資料庫; 小批次之逐格對照見M1)
    let expectOf = (inputs, seeded) => {
        let seen = new Set()
        return inputs.map((v) => {
            let k = Number(v)
            let ins = !seeded.has(k) && !seen.has(k)
            seen.add(k)
            return ins ? 1 : 0
        })
    }

    //spy, 暫時包住pg.Client.prototype.query記錄fn期間送出之語句文字(WOrm於建構時取pg.Client, 原型方法之包裝對其有效)
    let spy = async (fn) => {
        let seen = []
        let orig = pg.Client.prototype.query
        pg.Client.prototype.query = function(cfg, ...rest) {
            seen.push(typeof cfg === 'string' ? cfg : cfg.text)
            return orig.call(this, cfg, ...rest)
        }
        try {
            await fn()
        }
        finally {
            pg.Client.prototype.query = orig
        }
        return seen
    }
    let isIns = (t) => /^insert into/i.test(t)
    let nTuples = (t) => t.split('), (').length

    it('2750 inputs (a mix: one multi-row statement, then one statement per input), spellings mixed, every 3rd existing, every 10th duplicated, equals the expectation and the committed rows', async function() {
        this.timeout(120000)
        let tbl = 'pm_big1'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        await admin.query(`CREATE TABLE "${tbl}" ("id" INTEGER PRIMARY KEY)`)
        try {
            let seeded = new Set()
            for (let k = 1; k <= 2500; k += 3) {
                seeded.add(k)
            }
            await admin.query({ text: `INSERT INTO "${tbl}" SELECT x FROM unnest($1::int[]) AS x`, values: [[...seeded]] })
            let inputs = []
            for (let k = 1; k <= 2500; k++) {
                inputs.push(k % 5 === 0 ? String(k).padStart(6, '0') : k % 7 === 0 ? ` ${k} ` : k)
                if (k % 10 === 0) {
                    inputs.push(k) //同批重複(不同寫法)
                }
            }
            let r = await mk(tbl).insert(inputs.map((v) => ({ id: v })), { returnList: true })
            assert.deepStrictEqual(r.map((x) => x.nInserted), expectOf(inputs, seeded))
            let cnt = (await admin.query(`SELECT count(*)::int AS n FROM "${tbl}"`)).rows[0].n
            assert.strictEqual(cnt, 2500)
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })

    it('70000 inputs over the 65535 parameter limit, each of the two batches decided by counting (the first entirely existing, the second entirely new): two INSERT statements, no redo, equals the expectation', async function() {
        this.timeout(300000)
        let tbl = 'pm_big2'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        await admin.query(`CREATE TABLE "${tbl}" ("id" INTEGER PRIMARY KEY)`)
        try {
            let seeded = new Set()
            for (let k = 1; k <= 65535; k++) {
                seeded.add(k)
            }
            await admin.query(`INSERT INTO "${tbl}" SELECT x FROM generate_series(1, 65535) AS x`)
            let inputs = []
            for (let k = 1; k <= 70000; k++) {
                inputs.push(k % 11 === 0 ? String(k) : k)
            }
            let r = null
            let seen = await spy(async () => {
                r = await mk(tbl).insert(inputs.map((v) => ({ id: v })), { returnList: true })
            })
            assert.deepStrictEqual(r.map((x) => x.nInserted), expectOf(inputs, seeded))
            assert.ok(r.slice(0, 65535).every((x) => x.nInserted === 0) && r.slice(65535).every((x) => x.nInserted === 1))
            assert.deepStrictEqual(seen.map((t) => (isIns(t) ? 'INSERT' : t)), ['BEGIN', 'INSERT', 'INSERT', 'COMMIT'], 'no redo, no ROLLBACK')
            let cnt = (await admin.query(`SELECT count(*)::int AS n FROM "${tbl}"`)).rows[0].n
            assert.strictEqual(cnt, 70000)
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })

    it('a 1000-column table is split into batches of 65 rows; a mix in the second batch stops the first transaction there and redoes every input one by one', async function() {
        this.timeout(120000)
        let tbl = 'pm_wide'
        let nc = 999
        let n = 200
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        await admin.query(`CREATE TABLE "${tbl}" ("id" INTEGER PRIMARY KEY, ${Array.from({ length: nc }, (_, i) => `"c${i}" INTEGER`).join(', ')})`)
        try {
            //id 70為第2批(第65..129筆)內之既有列, 其c0為-1(ON CONFLICT DO NOTHING不得改動)
            await admin.query(`INSERT INTO "${tbl}" ("id", "c0") VALUES (70, -1)`)
            let inputs = Array.from({ length: n }, (_, k) => {
                let o = { id: k + 1 }
                for (let i = 0; i < nc; i++) {
                    o[`c${i}`] = (k + 1) * 10 + (i % 7)
                }
                return o
            })
            let r = null
            let seen = await spy(async () => {
                r = await mk(tbl).insert(inputs, { returnList: true })
            })
            assert.deepStrictEqual(r.map((x) => x.nInserted), inputs.map((o) => (o.id === 70 ? 0 : 1)))
            let ins = seen.filter(isIns)
            assert.strictEqual(ins.length, 2 + n, 'two batches of the first transaction, then one statement per input (the third and fourth batches are never sent)')
            assert.deepStrictEqual(ins.slice(0, 2).map(nTuples), [65, 65])
            assert.ok(ins.slice(2).every((t) => nTuples(t) === 1))
            assert.deepStrictEqual(seen.filter((t) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(t)), ['BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT'])
            let rows = (await admin.query(`SELECT "id", "c0", "c1" FROM "${tbl}" ORDER BY 1`)).rows
            assert.strictEqual(rows.length, n)
            assert.strictEqual(rows[69].c0, -1, 'the existing row is not touched')
            assert.strictEqual(rows[70].c0, 71 * 10 + 0)
            assert.strictEqual(rows[199].c1, 200 * 10 + 1)
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })

    it('a failure in a later INSERT statement rolls back the earlier ones: no row, rejected (single transaction over all statements)', async function() {
        this.timeout(120000)
        let tbl = 'pm_big3'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        await admin.query(`CREATE TABLE "${tbl}" ("id" INTEGER PRIMARY KEY)`)
        try {
            let inputs = []
            for (let k = 1; k <= 70000; k++) {
                inputs.push(k)
            }
            inputs.push('abc') //第二個INSERT語句內之無效值
            let rej = null
            await mk(tbl).insert(inputs.map((v) => ({ id: v })), { returnList: true }).catch((err) => {
                rej = err
            })
            assert.ok(rej !== null)
            let cnt = (await admin.query(`SELECT count(*)::int AS n FROM "${tbl}"`)).rows[0].n
            assert.strictEqual(cnt, 0)
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })
})


describe('M7 what the redo does on a real database: row triggers run in both transactions, statement triggers once per statement of the committed transaction, a failure in the redo rolls everything back', function() {
    let tbl = 'pm_redo'
    let seqName = 'pm_redo_seq'

    //prep, 表(整數主鍵)、序列、BEFORE ROW觸發器(每列呼叫nextval, 序列不隨ROLLBACK回溯)、AFTER STATEMENT觸發器(每個INSERT語句寫一列至記錄表)
    let prep = async (raiseAt = 0) => {
        await admin.query(`DROP TABLE IF EXISTS "${tbl}", "${tbl}_log" CASCADE`)
        await admin.query(`DROP SEQUENCE IF EXISTS ${seqName}`)
        await admin.query(`CREATE SEQUENCE ${seqName}`)
        await admin.query(`CREATE TABLE "${tbl}" ("id" INTEGER PRIMARY KEY)`)
        await admin.query(`CREATE TABLE "${tbl}_log" ("n" SERIAL PRIMARY KEY)`)
        await admin.query(`CREATE OR REPLACE FUNCTION pm_redo_row() RETURNS trigger AS $$ DECLARE v bigint; BEGIN v := nextval('${seqName}'); IF v = ${raiseAt} THEN RAISE EXCEPTION 'pm boom'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`)
        await admin.query(`CREATE TRIGGER pm_redo_row BEFORE INSERT ON "${tbl}" FOR EACH ROW EXECUTE FUNCTION pm_redo_row()`)
        await admin.query(`CREATE OR REPLACE FUNCTION pm_redo_stmt() RETURNS trigger AS $$ BEGIN INSERT INTO "${tbl}_log" DEFAULT VALUES; RETURN NULL; END $$ LANGUAGE plpgsql`)
        await admin.query(`CREATE TRIGGER pm_redo_stmt AFTER INSERT ON "${tbl}" FOR EACH STATEMENT EXECUTE FUNCTION pm_redo_stmt()`)
    }
    let drop = async () => {
        await admin.query(`DROP TABLE IF EXISTS "${tbl}", "${tbl}_log" CASCADE`)
        await admin.query(`DROP SEQUENCE IF EXISTS ${seqName}`)
        await admin.query('DROP FUNCTION IF EXISTS pm_redo_row()')
        await admin.query('DROP FUNCTION IF EXISTS pm_redo_stmt()')
    }
    let last = async () => Number((await admin.query(`SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS v FROM ${seqName}`)).rows[0].v)
    let nLog = async () => (await admin.query(`SELECT count(*)::int AS n FROM "${tbl}_log"`)).rows[0].n
    let ids = async () => (await admin.query(`SELECT "id" FROM "${tbl}" ORDER BY 1`)).rows.map((r) => r.id)

    after(async function() {
        await drop()
    })

    it('every input new (decided by counting): one statement, the row trigger ran 3 times, the statement trigger once', async function() {
        this.timeout(60000)
        await prep()
        await admin.query(`INSERT INTO "${tbl}" ("id") VALUES (1)`)
        let seq0 = await last()
        let log0 = await nLog()
        let r = await mk(tbl).insert([{ id: 2 }, { id: 3 }, { id: 4 }], { returnList: true })
        assert.deepStrictEqual(r.map((x) => x.nInserted), [1, 1, 1])
        assert.strictEqual((await last()) - seq0, 3)
        assert.strictEqual((await nLog()) - log0, 1)
        assert.deepStrictEqual(await ids(), [1, 2, 3, 4])
    })

    it('a mix: the first transaction already ran the row trigger for every input before it was rolled back (sequence advanced 3 + 3), the committed transaction ran one statement per input (3 statement-trigger rows), the result is per input', async function() {
        this.timeout(60000)
        await prep()
        await admin.query(`INSERT INTO "${tbl}" ("id") VALUES (1)`)
        let seq0 = await last()
        let log0 = await nLog()
        let r = await mk(tbl).insert([{ id: 1 }, { id: 2 }, { id: 3 }], { returnList: true })
        assert.deepStrictEqual(r.map((x) => x.nInserted), [0, 1, 1])
        assert.strictEqual((await last()) - seq0, 6)
        assert.strictEqual((await nLog()) - log0, 3)
        assert.deepStrictEqual(await ids(), [1, 2, 3])
    })

    it('a failure in the redo (the third per-row statement raises): rejected with the database error, no row of the redo remains, no statement-trigger row remains', async function() {
        this.timeout(60000)
        //序列: 第一次交易取1、2、3; 重做取4、5、6, 於第6個(輸入3之語句)拋錯
        await prep(6)
        await admin.query(`INSERT INTO "${tbl}" ("id") VALUES (1)`)
        let log0 = await nLog()
        let evs = []
        let w = mk(tbl)
        w.on('error', (m, d, e) => evs.push(e))
        let rej = null
        await w.insert([{ id: 1 }, { id: 2 }, { id: 3 }], { returnList: true }).catch((err) => {
            rej = err
        })
        assert.ok(rej !== null, 'must reject')
        assert.ok(/pm boom/.test(rej.message), rej.message)
        assert.strictEqual(evs.length, 1)
        assert.deepStrictEqual(await ids(), [1])
        assert.strictEqual(await nLog(), log0)
        assert.strictEqual(await last(), 6)
    })

    it('a failure of the first transaction (the first batch statement raises): rejected, no redo (the sequence advanced only for the first statement)', async function() {
        this.timeout(60000)
        await prep(2)
        await admin.query(`INSERT INTO "${tbl}" ("id") VALUES (1)`)
        let rej = null
        await mk(tbl).insert([{ id: 1 }, { id: 2 }, { id: 3 }], { returnList: true }).catch((err) => {
            rej = err
        })
        assert.ok(rej !== null && /pm boom/.test(rej.message))
        assert.deepStrictEqual(await ids(), [1])
        assert.strictEqual(await last(), 2) //第1個列取1, 第2個列取2而拋錯, 未重做
    })
})


describe('M6 closing the connection fails after a real COMMIT or a real statement: the call resolves and the data is there', function() {
    //WOrm建構時讀取pg.Client: 建構期間暫換入子類別(其end先真的關閉連線再拋錯, 以免殘留連線), 建構後即還原
    let mkEnd = (cl, logs) => {
        let old = pg.Client
        class Bad extends pg.Client {
            async end() {
                await super.end()
                throw new Error('end failed after a real close')
            }
        }
        pg.Client = Bad
        try {
            return WOrm({ url: ct.url, db: ct.db, cl, pk: 'id', funLog: (...a) => logs.push(a) })
        }
        finally {
            pg.Client = old
        }
    }
    let rowsOf = async (tbl) => (await admin.query(`SELECT "id", "v" FROM "${tbl}" ORDER BY 1`)).rows

    let tbl = 'pm_endfail'
    let mkTable = async () => {
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        await admin.query(`CREATE TABLE "${tbl}" ("id" INTEGER PRIMARY KEY, "v" TEXT)`)
    }

    after(async function() {
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
    })

    let cases = [
        ['insert', async (w) => w.insert([{ id: 1, v: 'a' }, { id: 2, v: 'b' }]), { n: 2, nInserted: 2, ok: 1 }, [{ id: 1, v: 'a' }, { id: 2, v: 'b' }]],
        ['insert(returnList), a mix redone one by one', async (w) => w.insert([{ id: 1, v: 'x' }, { id: 2, v: 'a' }, { id: 3, v: 'b' }], { returnList: true }), null, [{ id: 1, v: 'seed' }, { id: 2, v: 'a' }, { id: 3, v: 'b' }], true],
        ['insertBulk', async (w) => w.insertBulk([{ id: 1, v: 'a' }, { id: 2, v: 'b' }]), { n: 2, nInserted: 2, ok: 1 }, [{ id: 1, v: 'a' }, { id: 2, v: 'b' }]],
        ['save', async (w) => w.save([{ id: 1, v: 'a' }]), [{ n: 1, nInserted: 1, nModified: 0, ok: 1 }], [{ id: 1, v: 'a' }]],
        ['del', async (w) => w.del([{ id: 1 }]), [{ n: 1, nDeleted: 1, ok: 1 }], [], true],
        ['delAll', async (w) => w.delAll({ id: 1 }), { n: 1, nDeleted: 1, ok: 1 }, [], true],
    ]
    for (let [name, run, expectRes, expectRows, seed] of cases) {
        it(`[${name}] resolves the same result, the rows are committed, one diagnostic`, async function() {
            this.timeout(60000)
            await mkTable()
            if (seed) {
                await admin.query(`INSERT INTO "${tbl}" ("id", "v") VALUES (1, 'seed')`)
            }
            let logs = []
            let w = mkEnd(tbl, logs)
            let res = await run(w)
            if (expectRes !== null) {
                assert.deepStrictEqual(res, expectRes)
            }
            else {
                assert.deepStrictEqual(res.map((x) => x.nInserted), [0, 1, 1])
            }
            assert.deepStrictEqual(await rowsOf(tbl), expectRows)
            assert.strictEqual(logs.length, 1)
            assert.strictEqual(logs[0][0], 'client end failed')
            assert.strictEqual(logs[0][1].mode, name.replace(/\(.*$/, ''))
        })
    }

    it('[createTable] resolves { ok: 1 }, the table exists, one diagnostic', async function() {
        this.timeout(60000)
        let t = 'pm_endfail_ct'
        await admin.query(`DROP TABLE IF EXISTS "${t}"`)
        try {
            let logs = []
            let w = mkEnd(t, logs)
            let res = await w.createTable(t, 'id', { id: 1, v: 'a' })
            assert.deepStrictEqual(res, { ok: 1 })
            let r = await admin.query({ text: 'SELECT to_regclass($1) AS t', values: [`"${t}"`] })
            assert.ok(r.rows[0].t !== null)
            assert.strictEqual(logs.length, 1)
            assert.strictEqual(logs[0][1].mode, 'createTable')
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${t}"`)
        }
    })

    it('a read resolves the rows it already has, with one diagnostic', async function() {
        this.timeout(60000)
        await mkTable()
        await mk(tbl).insert({ id: 1, v: 'a' })
        let logs = []
        let rows = await mkEnd(tbl, logs).select({})
        assert.deepStrictEqual(rows.map((x) => x.id), [1])
        assert.strictEqual(logs.length, 1)
        assert.strictEqual(logs[0][0], 'client end failed')
        assert.strictEqual(logs[0][1].mode, 'select')
    })
})


describe('T1 createTable inferred types against the database (R21)', function() {
    let colType = async (tbl, col) => (await admin.query({ text: 'SELECT data_type FROM information_schema.columns WHERE table_name = $1 AND column_name = $2', values: [tbl, col] })).rows[0].data_type

    it('an integer outside int32 and inside int64 is BIGINT; the stored value is read back as a string (driver behaviour)', async function() {
        this.timeout(60000)
        let tbl = 'pm_ct_big'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        try {
            let w = mk(tbl, 'id')
            await w.createTable(tbl, 'id', { id: 3000000000, v: 2147483648 })
            assert.strictEqual(await colType(tbl, 'id'), 'bigint')
            assert.strictEqual(await colType(tbl, 'v'), 'bigint')
            await w.insert({ id: 3000000000, v: 3000000001 })
            let r = await w.select({ id: 3000000000 })
            assert.strictEqual(r.length, 1)
            assert.strictEqual(r[0].id, '3000000000')
            assert.strictEqual(r[0].v, '3000000001')
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })

    it('Date is TIMESTAMPTZ and the row can be written and read back as a Date', async function() {
        this.timeout(60000)
        let tbl = 'pm_ct_date'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        try {
            let w = mk(tbl, 'id')
            await w.createTable(tbl, 'id', { id: 1, at: new Date('2025-01-01T10:00:00Z') })
            assert.strictEqual(await colType(tbl, 'at'), 'timestamp with time zone')
            await w.insert({ id: 1, at: new Date('2025-01-01T10:00:00Z') })
            let r = await w.select({})
            assert.ok(r[0].at instanceof Date)
            assert.strictEqual(r[0].at.toISOString(), '2025-01-01T10:00:00.000Z')
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })

    it('an ISO string that is not a real moment is TEXT (so inserting it is not rejected by the database)', async function() {
        this.timeout(60000)
        let tbl = 'pm_ct_iso'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        try {
            let w = mk(tbl, 'id')
            await w.createTable(tbl, 'id', { id: 1, s: '2026-02-30T10:00:00Z' })
            assert.strictEqual(await colType(tbl, 's'), 'text')
            await w.insert({ id: 1, s: '2026-02-30T10:00:00Z' })
            let r = await w.select({})
            assert.strictEqual(r[0].s, '2026-02-30T10:00:00Z')
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })

    it('Infinity, -Infinity, NaN, non-integers and integers beyond int64 are DOUBLE PRECISION', async function() {
        this.timeout(60000)
        let tbl = 'pm_ct_dbl'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        try {
            let w = mk(tbl, 'id')
            //g: -2^63之十進位文字(String)為-9223372036854776000而逾int64下界, 若推為BIGINT則寫入被資料庫拒收(外審#9), 故為DOUBLE PRECISION並可寫入、讀回
            await w.createTable(tbl, 'id', { id: 1, a: Infinity, b: -Infinity, c: NaN, d: 1.5, e: 2 ** 63, f: -(2 ** 63) - 4096, g: -(2 ** 63) })
            for (let col of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
                assert.strictEqual(await colType(tbl, col), 'double precision', col)
            }
            assert.strictEqual(await colType(tbl, 'id'), 'integer')
            await w.insert({ id: 1, g: -(2 ** 63) })
            let r = await w.select({ id: 1 })
            assert.strictEqual(r.length, 1)
            assert.strictEqual(r[0].g, -(2 ** 63))
        }
        finally {
            await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        }
    })

    it('an invalid Date makes createTable fail with a fixed message before anything is created', async function() {
        this.timeout(60000)
        let tbl = 'pm_ct_bad'
        await admin.query(`DROP TABLE IF EXISTS "${tbl}"`)
        let w = mk(tbl, 'id')
        let rej = null
        await w.createTable(tbl, 'id', { id: 1, at: new Date('x') }).catch((err) => {
            rej = err
        })
        assert.ok(rej !== null)
        assert.strictEqual(rej.message, 'invalid createTable: invalid date value at [1]')
        let r = await admin.query({ text: 'SELECT to_regclass($1) AS t', values: [`"${tbl}"`] })
        assert.strictEqual(r.rows[0].t, null)
    })
})
