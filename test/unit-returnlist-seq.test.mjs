import assert from 'assert'
import { fakeOf, build, runOp } from './tools/fakePg.mjs'


//規則帳本 R20(insert returnList: true 之逐筆結果由資料庫逐筆判定[方案B])之語句序列(假驅動, 不連線、不需docker; 真資料庫之逐格對照見api-returnlist-pk):
//  Q1 returnList為false: 語句序列與修前相同(BEGIN、INSERT、COMMIT), INSERT無RETURNING, 無額外語句
//  Q2 returnList為true, 各批皆可由筆數判定(該批全部插入或全部未插入): 語句與returnList為false逐字相同, 不多送任何語句, 不附RETURNING
//  Q3 任一批出現[部分插入、部分略過]: 整個交易ROLLBACK, 再開新交易依輸入序逐筆送INSERT ... ON CONFLICT DO NOTHING, 以每筆之rowCount(1為插入、0為略過)為該筆結果, 全部成功才COMMIT;
//     最終結果對應實際提交之那個交易(第一次交易之筆數不參與結果)
//  Q4 第一次交易之INSERT失敗、重做之各步驟(中間ROLLBACK、第二個BEGIN、逐筆INSERT、COMMIT)任一步失敗或回傳之筆數不合, 序列皆以ROLLBACK結束且不含COMMIT, insert reject, error事件恰一次
//  Q5 COMMIT成功之後不再送任何語句(僅關閉連線), 結果已於COMMIT之前算定
//  Q6 單列有值鍵數逾65535(協定之綁定參數上限): returnList為true者於送出該列所在之批之前以固定訊息拒絕(其前已送出之批隨交易ROLLBACK, 不COMMIT), 恰65535者照送; returnList為false者不變


let MSG = 'invalid insert: can not match the inserted rows to the input'

let isIns = (t) => /^insert into "tdiag"/.test(t)

//seqOf, 呼叫紀錄之語句簡稱: new、connect、BEGIN、INSERT、COMMIT、ROLLBACK、end
let seqOf = (calls) => calls.map((t) => (isIns(t) ? 'INSERT' : t))

//mkFake, 以腳本建假驅動: ins(q, k)為第k個(自0起)INSERT之回傳(數字為rowCount, 物件為原樣回傳之結果, 未給為0); fail(text, q, k)為(text)=>錯誤之失敗腳本
let mkFake = ({ ins = null, fail = null } = {}) => {
    let k = 0
    return fakeOf({
        query: (text, q) => {
            let ki = isIns(text) ? k++ : -1
            if (fail) {
                let e = fail(text, q, ki)
                if (e) {
                    return { throws: e }
                }
            }
            if (ki >= 0) {
                let r = ins ? ins(q, ki) : 0
                return typeof r === 'number' ? { rows: [], rowCount: r } : r
            }
            return undefined
        },
    })
}

let run = async (Fake, data, option = { returnList: true }) => {
    let w = build(Fake)
    return runOp(w, (x) => x.insert(data, option))
}

//tuples, 一個INSERT語句內之值列數
let tuples = (text) => text.split('), (').length


describe('Q1 returnList false: statements unchanged', function() {
    it('BEGIN, INSERT (no RETURNING), COMMIT and nothing else', async function() {
        let F = mkFake({ ins: () => 0 })
        let r = await run(F, [{ id: 1 }, { id: '01' }], {})
        assert.strictEqual(r.has, false)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'COMMIT', 'end'])
        let ins = F.raw.find((q) => isIns(q.text))
        assert.ok(!/returning/i.test(ins.text), ins.text)
        assert.strictEqual(ins.rowMode, undefined)
        let tx = F.raw.filter((q) => q.text === 'BEGIN' || q.text === 'COMMIT')
        assert.strictEqual(tx.length, 2)
        tx.forEach((q) => assert.strictEqual(q.rowMode, undefined, q.text))
    })

    //returnList為false者不分類rowCount: 部分插入不重做, 不可用之筆數不拒絕(規則 R20 之[returnList為false者語句、結果與修前相同])
    it('a batch with only some inputs inserted (1 of 3) is not redone: BEGIN, INSERT, COMMIT, nInserted is the count the INSERT reported', async function() {
        let F = mkFake({ ins: () => 1 })
        let r = await run(F, [{ id: 1 }, { id: 2 }, { id: 3 }], {})
        assert.strictEqual(r.has, false)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'COMMIT', 'end'])
        assert.deepStrictEqual(r.ok, { n: 3, nInserted: 1, ok: 1 })
    })

    it('a row count that returnList true would refuse (5 for 2 inputs) is summed as before and not rejected: BEGIN, INSERT, COMMIT', async function() {
        let F = mkFake({ ins: () => ({ rows: [], rowCount: 5 }) })
        let r = await run(F, [{ id: 1 }, { id: 2 }], {})
        assert.strictEqual(r.has, false)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'COMMIT', 'end'])
        assert.deepStrictEqual(r.ok, { n: 2, nInserted: 5, ok: 1 })
    })
})


describe('Q2 returnList true, every batch decided by counting: the statements are those of returnList false, nothing more', function() {
    //sameAsFalse, 同一腳本下returnList為true與為false所送之全部語句(文字、值、設定形狀)逐一相同
    let sameAsFalse = async (ins, data) => {
        let F1 = mkFake({ ins })
        let F2 = mkFake({ ins })
        let r1 = await run(F1, data, { returnList: true })
        let r2 = await run(F2, data, {})
        assert.strictEqual(r1.has, false)
        assert.strictEqual(r2.has, false)
        assert.deepStrictEqual(F1.calls, F2.calls)
        assert.deepStrictEqual(F1.raw.map((q) => ({ ...q })), F2.raw.map((q) => ({ ...q })))
        F1.raw.forEach((q) => {
            assert.strictEqual(q.rowMode, undefined, q.text)
            assert.ok(!/returning/i.test(q.text), q.text)
        })
        return { r1, F1 }
    }

    it('every input inserted (rowCount = inputs): [1, 1, 1], BEGIN, INSERT, COMMIT', async function() {
        let { r1, F1 } = await sameAsFalse(() => 3, [{ id: 'A' }, { id: 'B' }, { id: 'C' }])
        assert.deepStrictEqual(r1.ok.map((x) => x.nInserted), [1, 1, 1])
        assert.deepStrictEqual(seqOf(F1.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'COMMIT', 'end'])
    })

    it('no input inserted (rowCount 0): [0, 0], BEGIN, INSERT, COMMIT', async function() {
        let { r1, F1 } = await sameAsFalse(() => 0, [{ id: 'A' }, { id: 'B' }])
        assert.deepStrictEqual(r1.ok.map((x) => x.nInserted), [0, 0])
        assert.deepStrictEqual(seqOf(F1.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'COMMIT', 'end'])
    })

    it('a single input: inserted (1) and not inserted (0) are decided by counting', async function() {
        for (let [n, flag] of [[1, 1], [0, 0]]) {
            let { r1, F1 } = await sameAsFalse(() => n, [{ id: 'A' }])
            assert.deepStrictEqual(r1.ok.map((x) => x.nInserted), [flag])
            assert.deepStrictEqual(seqOf(F1.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'COMMIT', 'end'])
        }
    })

    it('the INSERT is the plain ON CONFLICT DO NOTHING statement with a null-prototype extended-protocol config and no row mode', async function() {
        let F = mkFake({ ins: () => 1 })
        await run(F, [{ id: 'A' }])
        let ins = F.raw.find((q) => isIns(q.text))
        assert.strictEqual(ins.text, 'insert into "tdiag" ("id") values ($1) ON CONFLICT ("id") DO NOTHING')
        assert.strictEqual(Object.getPrototypeOf(ins), null)
        assert.strictEqual(ins.queryMode, 'extended')
        assert.strictEqual(ins.rowMode, undefined)
    })

    //批次: 3欄之列每批21845筆(65535/3), 50000筆分3批[21845, 21845, 6310]; 各批皆可由筆數判定(全插入、全未插入、全插入)者不重做, 結果依批串接
    let wide = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, a: 1, b: 2 }))
    it('several INSERT batches each decided by counting (all, none, all): no redo, the results are concatenated per batch in input order', async function() {
        let counts = [21845, 0, 6310]
        let F = mkFake({ ins: (q, k) => counts[k] })
        let r = await run(F, wide(50000))
        assert.strictEqual(r.has, false)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'INSERT', 'INSERT', 'COMMIT', 'end'])
        let flags = r.ok.map((x) => x.nInserted)
        assert.strictEqual(flags.length, 50000)
        assert.ok(flags.slice(0, 21845).every((v) => v === 1))
        assert.ok(flags.slice(21845, 43690).every((v) => v === 0))
        assert.ok(flags.slice(43690).every((v) => v === 1))
        assert.deepStrictEqual(F.raw.filter((q) => isIns(q.text)).map((q) => tuples(q.text)), [21845, 21845, 6310])
    })
})


describe('Q3 a batch with some inputs inserted and some skipped: ROLLBACK, then one INSERT per input in a new transaction', function() {
    //onePerRow, 重做之逐筆INSERT(第1個為第一次交易之多列INSERT, 其後各為單列)之rowCount腳本: flags為各筆之結果
    let redo = (first, flags) => (q, k) => (k === 0 ? first : flags[k - 1])

    it('sequence: BEGIN, batch INSERT, ROLLBACK, BEGIN, one INSERT per input, COMMIT; each per-row statement is a plain single-row ON CONFLICT DO NOTHING with its own raw value (number, string, Date, boolean)', async function() {
        let d = new Date('2025-01-01T10:00:00Z')
        let inputs = [10, '010', d, true, 'x']
        let flags = [1, 0, 0, 0, 1]
        let F = mkFake({ ins: redo(2, flags) })
        let r = await run(F, inputs.map((v) => ({ id: v })))
        assert.strictEqual(r.has, false)
        assert.deepStrictEqual(r.ok.map((x) => x.nInserted), flags)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'BEGIN', 'INSERT', 'INSERT', 'INSERT', 'INSERT', 'INSERT', 'COMMIT', 'end'])
        let ins = F.raw.filter((q) => isIns(q.text))
        assert.strictEqual(ins[0].text, 'insert into "tdiag" ("id") values ($1), ($2), ($3), ($4), ($5) ON CONFLICT ("id") DO NOTHING')
        let rows = ins.slice(1)
        rows.forEach((q) => {
            assert.strictEqual(q.text, 'insert into "tdiag" ("id") values ($1) ON CONFLICT ("id") DO NOTHING')
            assert.strictEqual(q.values.length, 1)
            assert.strictEqual(Object.getPrototypeOf(q), null)
            assert.strictEqual(q.queryMode, 'extended')
            assert.strictEqual(q.rowMode, undefined)
        })
        assert.strictEqual(rows[0].values[0], 10)
        assert.strictEqual(rows[1].values[0], '010')
        assert.ok(rows[2].values[0] instanceof Date && rows[2].values[0].getTime() === d.getTime())
        assert.strictEqual(rows[3].values[0], true)
        assert.strictEqual(rows[4].values[0], 'x')
    })

    it('the transaction control statements carry no row mode and the rollback sits between the first INSERT and the second BEGIN', async function() {
        let F = mkFake({ ins: redo(1, [0, 1]) })
        await run(F, [{ id: 1 }, { id: 2 }])
        let tx = F.raw.filter((q) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(q.text))
        assert.deepStrictEqual(tx.map((q) => q.text), ['BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT'])
        tx.forEach((q) => assert.strictEqual(q.rowMode, undefined, q.text))
        //每個交易控制語句皆與修前之BEGIN、COMMIT同形: 綁定值為空陣列, 走擴充協定(含重做所送之ROLLBACK與第二個BEGIN)
        tx.forEach((q) => {
            assert.deepStrictEqual(q.values, [], q.text)
            assert.strictEqual(q.queryMode, 'extended', q.text)
            assert.strictEqual(Object.getPrototypeOf(q), null, q.text)
        })
    })

    it('the result is what the committed transaction reported, not what the rolled-back one counted (first pass: 1 of 2; redo: [0, 0] and [1, 1])', async function() {
        let a = await run(mkFake({ ins: redo(1, [0, 0]) }), [{ id: 'a' }, { id: 'b' }])
        assert.deepStrictEqual(a.ok.map((x) => x.nInserted), [0, 0])
        let b = await run(mkFake({ ins: redo(1, [1, 1]) }), [{ id: 'a' }, { id: 'b' }])
        assert.deepStrictEqual(b.ok.map((x) => x.nInserted), [1, 1])
    })

    it('a redo that reports a count for each input in order: the flags follow the order of the inputs, not the order of the keys', async function() {
        let flags = [0, 1, 1, 0, 1, 0]
        let r = await run(mkFake({ ins: redo(3, flags) }), flags.map((_, i) => ({ id: `k${6 - i}` })))
        assert.deepStrictEqual(r.ok.map((x) => x.nInserted), flags)
    })

    it('a per-row count of -0 (an integer that equals 0) is reported as 0, not as -0, in the result list and in the sum', async function() {
        let r = await run(mkFake({ ins: (q, k) => (k === 0 ? 1 : [-0, 1][k - 1]) }), [{ id: 1 }, { id: 2 }])
        assert.strictEqual(r.has, false)
        //deepStrictEqual以Object.is比較原始值, 能分辨-0與0
        assert.deepStrictEqual(r.ok.map((x) => x.nInserted), [0, 1])
    })

    it('what counts as a mix: 1 of 2 and 2 of 3 redo; 0, 2 of 2, 3 of 3 do not', async function() {
        let cases = [[2, 0, false], [2, 1, true], [2, 2, false], [3, 2, true], [3, 3, false], [3, 0, false], [3, 1, true]]
        for (let [n, c, redone] of cases) {
            let F = mkFake({ ins: (q, k) => (k === 0 ? c : 1) })
            let r = await run(F, Array.from({ length: n }, (_, i) => ({ id: i })))
            assert.strictEqual(r.has, false)
            let s = seqOf(F.calls)
            assert.strictEqual(s.includes('ROLLBACK'), redone, `${n} inputs, count ${c}: ${s.join(',')}`)
            assert.strictEqual(s.filter((x) => x === 'INSERT').length, redone ? 1 + n : 1, `${n},${c}`)
            assert.strictEqual(s.filter((x) => x === 'BEGIN').length, redone ? 2 : 1, `${n},${c}`)
        }
    })

    it('rows with different column sets: each per-row statement carries only the columns of its own row (null as a literal, undefined omitted)', async function() {
        let F = mkFake({ ins: redo(1, [1, 0, 1]) })
        let r = await run(F, [{ id: 1, v: 'a' }, { id: 2 }, { id: 3, v: null, w: undefined }])
        assert.deepStrictEqual(r.ok.map((x) => x.nInserted), [1, 0, 1])
        let ins = F.raw.filter((q) => isIns(q.text))
        assert.strictEqual(ins[0].text, 'insert into "tdiag" ("id", "v") values ($1, $2), ($3, DEFAULT), ($4, null) ON CONFLICT ("id") DO NOTHING')
        assert.strictEqual(ins[1].text, 'insert into "tdiag" ("id", "v") values ($1, $2) ON CONFLICT ("id") DO NOTHING')
        assert.deepStrictEqual(ins[1].values, [1, 'a'])
        assert.strictEqual(ins[2].text, 'insert into "tdiag" ("id") values ($1) ON CONFLICT ("id") DO NOTHING')
        assert.deepStrictEqual(ins[2].values, [2])
        assert.strictEqual(ins[3].text, 'insert into "tdiag" ("id", "v") values ($1, null) ON CONFLICT ("id") DO NOTHING')
        assert.deepStrictEqual(ins[3].values, [3])
    })

    it('2500 inputs: one first-pass INSERT, then 2500 single-row INSERTs whose values are the inputs in order, results by each count', async function() {
        let n = 2500
        let inputs = Array.from({ length: n }, (_, i) => i + 1)
        let flags = inputs.map((v) => (v % 2 === 0 ? 1 : 0))
        let F = mkFake({ ins: redo(7, flags) })
        let r = await run(F, inputs.map((v) => ({ id: v })))
        assert.strictEqual(r.has, false)
        assert.deepStrictEqual(r.ok.map((x) => x.nInserted), flags)
        let ins = F.raw.filter((q) => isIns(q.text))
        assert.strictEqual(ins.length, n + 1)
        assert.deepStrictEqual(ins.slice(1).flatMap((q) => q.values), inputs)
        assert.strictEqual(F.raw.filter((q) => q.text === 'COMMIT').length, 1)
    })

    it('a mix in only one of several batches redoes every input (50000 inputs in 3 batches, the middle one mixed): the third batch is not sent, the results come from the redo alone', async function() {
        let n = 50000
        let inputs = Array.from({ length: n }, (_, i) => ({ id: i + 1, a: 1, b: 2 }))
        let flagOf = (i) => (i % 3 === 0 ? 1 : 0)
        //第一次交易: 第1批全插入、第2批部分(即知混合, 不再送第3批); 重做: 逐筆
        let F = mkFake({ ins: (q, k) => (k === 0 ? 21845 : k === 1 ? 100 : flagOf(k - 2)) })
        let r = await run(F, inputs)
        assert.strictEqual(r.has, false)
        assert.strictEqual(r.ok.length, n)
        assert.ok(r.ok.every((x, i) => x.nInserted === flagOf(i)), 'flags follow the redo')
        let s = seqOf(F.calls)
        assert.strictEqual(s.filter((x) => x === 'ROLLBACK').length, 1)
        assert.strictEqual(s.filter((x) => x === 'COMMIT').length, 1)
        let ins = F.raw.filter((q) => isIns(q.text))
        assert.strictEqual(ins.length, 2 + n, 'two first-pass batches, then one statement per input')
        assert.deepStrictEqual(ins.slice(0, 2).map((q) => tuples(q.text)), [21845, 21845])
        let single = ins.filter((q) => tuples(q.text) === 1)
        assert.strictEqual(single.length, n)
        assert.deepStrictEqual(single.map((q) => q.values[0]).slice(0, 5), [1, 2, 3, 4, 5])
        assert.strictEqual(single[n - 1].values[0], n)
        assert.strictEqual(s.indexOf('ROLLBACK') < s.lastIndexOf('BEGIN'), true)
    })

    it('the redo runs in the transaction that is committed: nothing is sent between the last per-row INSERT and COMMIT', async function() {
        let F = mkFake({ ins: redo(1, [1, 0]) })
        await run(F, [{ id: 1 }, { id: 2 }])
        let s = seqOf(F.calls)
        assert.deepStrictEqual(s.slice(-4), ['INSERT', 'INSERT', 'COMMIT', 'end'])
    })
})


describe('Q4 every failing step ends the sequence with ROLLBACK and never COMMIT', function() {
    let inputs = [{ id: 1 }, { id: '01' }, { id: 2 }, { id: 3 }]
    let boom = () => new Error('boom')

    //tailOk, 序列不含COMMIT, 最後兩步為ROLLBACK與end
    let tailOk = (F, name) => {
        let s = seqOf(F.calls)
        assert.ok(!s.includes('COMMIT'), `${name}: ${s.join(',')}`)
        assert.strictEqual(s[s.length - 2], 'ROLLBACK', `${name}: ${s.join(',')}`)
        assert.strictEqual(s[s.length - 1], 'end', `${name}: ${s.join(',')}`)
    }

    it('the first INSERT fails: ROLLBACK, no redo, the driver error reaches the caller unchanged', async function() {
        let e = boom()
        let F = mkFake({ ins: () => 1, fail: (t) => (isIns(t) ? e : null) })
        let r = await run(F, inputs)
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej, e)
        assert.strictEqual(r.evs.length, 1)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'end'])
    })

    it('the ROLLBACK that ends the first transaction fails: rejected with that error, no second transaction, no per-row statement, no COMMIT', async function() {
        let e = boom()
        let rb = 0
        let F = mkFake({ ins: () => 1, fail: (t) => (t === 'ROLLBACK' && rb++ === 0 ? e : null) })
        let r = await run(F, inputs)
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej, e)
        assert.strictEqual(r.evs.length, 1)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'ROLLBACK', 'end'])
    })

    it('the ROLLBACK that follows a failure fails too: the original error reaches the caller, not the ROLLBACK error (first INSERT fails, COMMIT fails)', async function() {
        let e = boom()
        let eRb = new Error('rollback boom')
        let F1 = mkFake({ ins: () => 1, fail: (t) => (isIns(t) ? e : (t === 'ROLLBACK' ? eRb : null)) })
        let r1 = await run(F1, inputs)
        assert.strictEqual(r1.has, true)
        assert.strictEqual(r1.rej, e)
        assert.strictEqual(r1.evs.length, 1)
        assert.deepStrictEqual(seqOf(F1.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'end'])
        let rb = 0 //第0個ROLLBACK為重做前之回滾(成功), 第1個為COMMIT失敗後之回滾(失敗)
        let F2 = mkFake({ ins: () => 1, fail: (t) => (t === 'COMMIT' ? e : (t === 'ROLLBACK' && rb++ === 1 ? eRb : null)) })
        let r2 = await run(F2, inputs)
        assert.strictEqual(r2.has, true)
        assert.strictEqual(r2.rej, e)
        assert.strictEqual(seqOf(F2.calls).slice(-3).join(','), 'COMMIT,ROLLBACK,end')
    })

    it('the second BEGIN fails: rejected, ROLLBACK, no per-row statement, no COMMIT', async function() {
        let e = boom()
        let bg = 0
        let F = mkFake({ ins: () => 1, fail: (t) => (t === 'BEGIN' && bg++ === 1 ? e : null) })
        let r = await run(F, inputs)
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej, e)
        assert.strictEqual(r.evs.length, 1)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'BEGIN', 'ROLLBACK', 'end'])
    })

    //逐筆INSERT第j筆(自0起)失敗: 後續筆不再送出, 序列以ROLLBACK結束
    let n = inputs.length
    for (let j of [0, 1, n - 1]) {
        it(`the per-row INSERT of input ${j} fails: the later inputs are not sent, ROLLBACK, no COMMIT, the driver error reaches the caller, one error event`, async function() {
            let e = boom()
            let F = mkFake({ ins: () => 1, fail: (t, q, k) => (k === j + 1 ? e : null) })
            let r = await run(F, inputs)
            assert.strictEqual(r.has, true)
            assert.strictEqual(r.rej, e)
            assert.strictEqual(r.evs.length, 1)
            tailOk(F, `input ${j}`)
            let s = seqOf(F.calls)
            assert.strictEqual(s.filter((x) => x === 'INSERT').length, 1 + (j + 1), s.join(','))
        })
    }

    it('COMMIT fails after the redo: ROLLBACK follows, rejected', async function() {
        let e = boom()
        let F = mkFake({ ins: () => 1, fail: (t) => (t === 'COMMIT' ? e : null) })
        let r = await run(F, inputs)
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej, e)
        let s = seqOf(F.calls)
        assert.deepStrictEqual(s.slice(-3), ['COMMIT', 'ROLLBACK', 'end'])
    })

    //筆數不合(驅動回傳之rowCount不是0..本批筆數之整數): 固定訊息, 不回顯任何輸入
    let badCounts = [['more than the inputs', 5], ['one more than the inputs', 3], ['negative', -1], ['not an integer', 1.5], ['null', null], ['undefined', undefined], ['a string', '1'], ['NaN', NaN]]
    badCounts.forEach(([name, c]) => {
        it(`the first INSERT reports a row count that is ${name}: rejected with the fixed message, ROLLBACK, no COMMIT, no redo`, async function() {
            let F = mkFake({ ins: () => ({ rows: [], rowCount: c }) })
            let r = await run(F, [{ id: 'SECRET1' }, { id: 'SECRET2' }])
            assert.strictEqual(r.has, true)
            assert.strictEqual(r.rej.message, MSG)
            assert.ok(!/SECRET/.test(r.rej.message))
            assert.strictEqual(r.evs.length, 1)
            assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'end'])
        })
    })
    badCounts.concat([['2 for one row', 2], ['0.5', 0.5]]).forEach(([name, c]) => {
        it(`a per-row INSERT of the redo reports a row count that is ${name}: rejected with the fixed message, ROLLBACK, no COMMIT`, async function() {
            let F = mkFake({ ins: (q, k) => (k === 0 ? 1 : { rows: [], rowCount: c }) })
            let r = await run(F, [{ id: 'SECRET1' }, { id: 'SECRET2' }])
            assert.strictEqual(r.has, true)
            assert.strictEqual(r.rej.message, MSG)
            assert.ok(!/SECRET/.test(r.rej.message))
            assert.strictEqual(r.evs.length, 1)
            tailOk(F, name)
        })
    })

    it('a result without a row count at all (no rowCount property) is refused like any other unusable count', async function() {
        let F = mkFake({ ins: () => ({ rows: [] }) })
        let r = await run(F, [{ id: 1 }, { id: 2 }])
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej.message, MSG)
        tailOk(F, 'no rowCount')
    })

    it('a row count of 0 for one input and 1 for another in the per-row redo is fine (the usual case), and a first-pass count of 1 for a single input needs no redo', async function() {
        let r = await run(mkFake({ ins: (q, k) => (k === 0 ? 1 : [0, 1][k - 1]) }), [{ id: 1 }, { id: 2 }])
        assert.deepStrictEqual(r.ok.map((x) => x.nInserted), [0, 1])
    })

    it('the first transaction fails for an input the database refuses: the error is the driver error, nothing else is sent', async function() {
        let e = Object.assign(new Error('invalid input syntax for type integer'), { code: '22P02' })
        let F = mkFake({ fail: (t) => (isIns(t) ? e : null) })
        let r = await run(F, [{ id: 'abc' }])
        assert.strictEqual(r.rej, e)
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'end'])
    })
})


describe('Q5 after a successful COMMIT nothing but closing the connection happens', function() {
    let variants = [
        ['all inserted', mkFake({ ins: () => 3 }), [{ id: 1 }, { id: 2 }, { id: 3 }], 0],
        ['none inserted', mkFake({ ins: () => 0 }), [{ id: 1 }, { id: 2 }, { id: 3 }], 0],
        ['a mix (redo)', mkFake({ ins: (q, k) => (k === 0 ? 1 : [1, 0, 0][k - 1]) }), [{ id: 1 }, { id: '01' }, { id: 2 }], 1],
    ]
    variants.forEach(([name, F, data, nRollback]) => {
        it(name, async function() {
            let r = await run(F, data)
            assert.strictEqual(r.has, false)
            let s = seqOf(F.calls)
            assert.deepStrictEqual(s.slice(-2), ['COMMIT', 'end'])
            assert.strictEqual(s.filter((x) => x === 'COMMIT').length, 1)
            assert.strictEqual(s.filter((x) => x === 'ROLLBACK').length, nRollback)
        })
    })

    it('every element of the result exists with the fixed keys and the list is as long as the input', async function() {
        let F = mkFake({ ins: (q, k) => (k === 0 ? 1 : [1, 0, 1][k - 1]) })
        let r = await run(F, [{ id: 1 }, { id: '01' }, { id: 2 }])
        r.ok.forEach((x) => assert.deepStrictEqual(Object.keys(x).sort(), ['n', 'nInserted', 'ok']))
        assert.strictEqual(r.ok.length, 3)
        r.ok.forEach((x) => {
            assert.strictEqual(x.n, 1)
            assert.strictEqual(x.ok, 1)
        })
    })

    it('the change event carries the same list that the call resolves with, once', async function() {
        let F = mkFake({ ins: (q, k) => (k === 0 ? 1 : [0, 1][k - 1]) })
        let w = build(F)
        let evs = []
        w.on('change', (m, d, res) => evs.push({ m, res }))
        let res = await w.insert([{ id: 1 }, { id: 2 }], { returnList: true })
        assert.strictEqual(evs.length, 1)
        assert.strictEqual(evs[0].m, 'insert')
        assert.deepStrictEqual(evs[0].res, res)
        assert.deepStrictEqual(res.map((x) => x.nInserted), [0, 1])
    })
})


describe('Q6 a single row wider than the protocol parameter limit is refused before its batch is sent (returnList true only)', function() {
    //rowOf, 恰n個有值鍵之單列(含主鍵id)
    let rowOf = (n) => Object.fromEntries([['id', 1], ...Array.from({ length: n - 1 }, (_, i) => [`k${i}`, i])])
    let MSG_WIDE = 'invalid insert: too many columns'

    it('65536 valued keys: rejected with a fixed message (no key echoed), BEGIN then ROLLBACK, no INSERT statement', async function() {
        let F = mkFake({ ins: () => 0 })
        let r = await run(F, [rowOf(65536)])
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej.message, MSG_WIDE)
        assert.ok(!/k\d/.test(r.rej.message))
        assert.strictEqual(r.evs.length, 1)
        assert.deepStrictEqual(F.calls.filter((t) => t !== 'new' && t !== 'connect' && t !== 'end'), ['BEGIN', 'ROLLBACK'])
    })

    it('a wide row after a narrow one: the batch sent before it is rolled back with the transaction (no COMMIT), nothing is redone, the message is fixed', async function() {
        let F = mkFake({ ins: () => 1 })
        let wide = { ...rowOf(65536), id: 2 }
        let r = await run(F, [{ id: 1 }, wide])
        assert.strictEqual(r.has, true)
        assert.strictEqual(r.rej.message, MSG_WIDE)
        assert.strictEqual(r.evs.length, 1)
        //第一批(只含窄列)已送出, 寬列所在之批未送出; 其後ROLLBACK, 無COMMIT、無重做
        assert.deepStrictEqual(seqOf(F.calls), ['new', 'connect', 'BEGIN', 'INSERT', 'ROLLBACK', 'end'])
        let ins = F.raw.filter((q) => isIns(q.text))
        assert.strictEqual(ins.length, 1)
        assert.strictEqual(ins[0].values.length, 1)
    })

    it('65535 valued keys (exactly the limit): the INSERT is sent', async function() {
        let F = mkFake({ ins: () => 1 })
        let r = await run(F, [rowOf(65535)])
        assert.strictEqual(r.has, false)
        let ins = F.raw.filter((q) => /^insert into /.test(q.text))
        assert.strictEqual(ins.length, 1)
        assert.strictEqual(ins[0].values.length, 65535)
    })

    it('returnList false is unchanged: the wide row is sent as before (the guard belongs to returnList true only)', async function() {
        let F = mkFake({ ins: () => 0 })
        let r = await run(F, [rowOf(65536)], {})
        assert.strictEqual(r.has, false)
        let ins = F.raw.filter((q) => /^insert into /.test(q.text))
        assert.strictEqual(ins.length, 1)
        assert.strictEqual(ins[0].values.length, 65536)
    })
})
