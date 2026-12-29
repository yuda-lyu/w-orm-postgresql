import fakeTable from './fakeTable.mjs'


//供unit-eventsend.test.mjs以子行程執行: 依引數註冊訂閱函數後, 依序執行會發出該事件之各公開函數, 以process.send回報結果、呼叫紀錄、送出之語句與未處理之拒絕數
//  引數為{ event, fns }: event為change或error; fns為[註冊方式, 行為]之陣列


let { event, fns } = JSON.parse(process.argv[2])

let nUnhandled = 0
process.on('unhandledRejection', () => {
    nUnhandled++
})

let acts = {
    ok: () => 'ignored',
    throw: () => {
        throw new TypeError('secret of a@b.c')
    },
    reject: async () => {
        await null
        throw new TypeError('secret of a@b.c')
    },
}

let revoked = () => {
    let r = Proxy.revocable({}, {})
    r.revoke()
    return r.proxy
}

let { w, sent } = fakeTable({ types: { v: 'int4' }, listen: false })

let calls = []
fns.forEach(([way, act], i) => {
    w[way](event, (mode, data, r) => {
        calls.push([i, mode, data, r])
        return acts[act]()
    })
})

let runs = {
    change: [
        () => w.insert({ id: 'a1' }),
        () => w.insertBulk([{ id: 'a2' }, { id: 'a3' }]),
        () => w.save([{ id: 'a4', v: 1 }]),
        () => w.del({ id: 'a2' }),
        () => w.delAll({ id: 'a3' }),
    ],
    error: [
        () => w.createTable('t', 'id', 5),
        () => w.select({ a: undefined }),
        () => w.selectByPk(revoked()),
        () => w.insert({ v: 5 }),
        () => w.insertBulk({ v: 5 }),
        () => w.save([{ v: 5 }]),
        () => w.save([{ id: 'a\uD800' }]),
        () => w.del([{ v: 5 }]),
        () => w.delAll({ a: undefined }),
    ],
}[event]

let results = []
for (let run of runs) {
    results.push(await run().then((r) => ({ r }), (err) => ({ err: err.message })))
}

//等候已拒絕之Promise經事件迴圈後才計數
await new Promise((resolve) => setTimeout(resolve, 20))
process.send({ results, calls, nUnhandled, sent: sent().map((q) => q.text) })
