import assert from 'assert/strict'
import { fork } from 'child_process'
import fakeTable from './tools/fakeTable.mjs'


//rulebook R30: change、error經wsemi之evEmit派發: 每個訂閱函數皆被呼叫, 同步拋錯與回傳之Promise被拒絕者各輸出一則診斷, 不影響操作之結果, 不成為未處理之拒絕;
//  change於操作整批成功後發出(含0筆異動), res為複本
//  以假pg.Client(test/tools/fakePg.mjs), 不需docker


//run, 於子行程執行情境, 回傳其回報與輸出; 子行程未回報(如因未處理之拒絕而結束)者視為失敗
let run = (event, fns) => new Promise((resolve, reject) => {
    let p = fork('./test/tools/eventSendScenario.mjs', [JSON.stringify({ event, fns })], { silent: true, windowsHide: true, timeout: 30000 })
    let out = ''
    let err = ''
    let msg = null
    p.stdout.on('data', (v) => {
        out += v
    })
    p.stderr.on('data', (v) => {
        err += v
    })
    p.on('message', (v) => {
        msg = v
    })
    p.on('close', (code) => {
        if (msg === null || code !== 0) {
            reject(new Error(`exit ${code}: ${err.slice(0, 500)}`))
            return
        }
        resolve({ ...msg, out: out.split('\n').filter((v) => v !== ''), err })
    })
})

//MODES, 依序各次事件之操作別: save新增一列時另有一次insert
let MODES = {
    change: ['insert', 'insertBulk', 'insert', 'save', 'del', 'delAll'],
    error: ['createTable', 'select', 'selectByPk', 'insert', 'insertBulk', 'save', 'save', 'del', 'delAll'],
}


describe('unit-eventsend', function() {
    this.timeout(60000)

    for (let event of ['change', 'error']) {
        describe(`${event}: listeners that fail`, function() {

            //base, 訂閱函數正常者之結果與各次事件之引數, 供比對
            let base = null
            before(async function() {
                base = await run(event, [['on', 'ok']])
                assert.deepEqual(base.calls.map((v) => v[1]), MODES[event])
                assert.deepEqual([base.nUnhandled, base.out, base.err], [0, [], ''])
            })

            let line = (mode) => `${event} handler threw { mode: '${mode}', errType: 'TypeError' }`

            //callsOf, 編號is之訂閱函數依序收到同一次事件
            let callsOf = (is) => base.calls.flatMap((v) => is.map((i) => [i, ...v.slice(1)]))

            for (let act of ['throw', 'reject']) {

                it(`one listener, ${act}: the results stay the same, one diagnostic line each time, no unhandled rejection`, async function() {
                    let r = await run(event, [['on', act]])
                    assert.deepEqual([r.results, r.sent, r.calls], [base.results, base.sent, base.calls])
                    assert.deepEqual([r.nUnhandled, r.out, r.err], [0, MODES[event].map(line), ''])
                })

                it(`the first listener, ${act}: the ones after it still receive the same arguments`, async function() {
                    let r = await run(event, [['on', act], ['on', 'ok'], ['on', act], ['on', 'ok']])
                    assert.deepEqual([r.results, r.sent], [base.results, base.sent])
                    assert.deepEqual(r.calls, callsOf([0, 1, 2, 3]))
                    assert.deepEqual([r.nUnhandled, r.out, r.err], [0, MODES[event].flatMap((m) => [line(m), line(m)]), ''])
                })

                it(`a once listener, ${act}: called once, the other listener is not affected`, async function() {
                    let r = await run(event, [['once', act], ['on', 'ok']])
                    assert.deepEqual([r.results, r.sent], [base.results, base.sent])
                    assert.deepEqual(r.calls, [base.calls[0], ...callsOf([1])])
                    assert.deepEqual([r.nUnhandled, r.out, r.err], [0, [line(MODES[event][0])], ''])
                })

            }

            it('control: no listener: the same results, nothing is printed', async function() {
                let r = await run(event, [])
                assert.deepEqual([r.results, r.sent, r.calls], [base.results, base.sent, []])
                assert.deepEqual([r.nUnhandled, r.out, r.err], [0, [], ''])
            })

        })
    }


    describe('what the events carry', function() {

        it('control: change is also emitted when nothing was changed, res tells how many', async function() {
            let { w, evs } = fakeTable({ row: { id: 'a', v: 1 }, types: { v: 'int4' } })
            let bad = 'invalid id: string contains lone surrogate at [data[0].id]'
            let noPk = 'invalid id: primary key is missing at [data[0].id]'
            let same = { n: 1, nInserted: 0, nModified: 0, ok: 1 }
            await w.save({ id: 'a', v: 1 })
            await w.save([{ id: 'a\uD800' }])
            await w.del([{ v: 1 }])
            assert.deepEqual(evs, [
                ['change', 'save', [{ id: 'a', v: 1 }], [same]],
                ['error', 'save', [{ id: 'a\uD800' }], bad],
                ['change', 'save', [{ id: 'a\uD800' }], [{ ...same, ok: 0, err: bad }]],
                ['error', 'del', [{ v: 1 }], noPk],
                ['change', 'del', [{ v: 1 }], [{ n: 0, nDeleted: 0, ok: 0, err: noPk }]],
            ])
        })

        it('control: res is a copy: a listener that changes it affects neither the result nor the next event', async function() {
            let { w, evs } = fakeTable()
            w.on('change', (mode, data, res) => {
                res[0] = 'spoiled'
            })
            assert.deepEqual(await w.del({ id: 'a' }), [{ n: 1, nDeleted: 1, ok: 1 }])
            assert.equal(evs.length, 1)
        })

    })

})
