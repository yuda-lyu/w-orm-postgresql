//原型上有存取器之列, 與讀取事件所帶之列之訂閱函數(rulebook R32); 供假驅動(unit-copyrows)與真PostgreSQL(api-write-safety)之測試共用


//EXTRAS, 各列另帶之欄: 含須換算後才寫入之值(位元組值、JSON欄)者, 其列於寫入途中另建
export let EXTRAS = {
    'plain fields': () => ({}),
    'an ArrayBuffer': () => ({ b: new Uint8Array([1, 2]).buffer }),
    'an object and an array for JSON columns': () => ({ o: { p: 1 }, l: [{ q: 2 }] }),
    'bytes, an object and an array': () => ({ b: new Uint8Array([1, 2]).buffer, o: { p: 1 }, l: [{ q: 2 }] }),
}

//innersOf, 一列與其巢狀物件
let innersOf = (v) => [v, v.o, v.l?.[0]].filter((e) => e !== null && typeof e === 'object')


/**
 * 建立計次器與造列、訂閱之函數
 *
 * @returns {Object} { cnt, make, listen }: cnt.n為存取器被執行之次數; make(row)令該列及其巢狀物件之原型帶可列舉之flip與不可列舉之toJSON存取器;
 *   listen(w)訂閱change與error並於事件內讀取各列之該兩鍵與JSON.stringify, 回傳依序之[事件, 操作別, 各層所讀之值, 該列之文字]
 */
let accRows = () => {
    let cnt = { n: 0 }
    let give = (value) => function() {
        cnt.n++
        return value
    }
    let make = (row) => {
        for (let v of innersOf(row)) {
            Object.setPrototypeOf(v, Object.create(Object.prototype, {
                flip: { get: give('FLIP'), enumerable: true, configurable: true },
                toJSON: { get: give(() => 'BAD'), enumerable: false, configurable: true },
            }))
        }
        return row
    }
    let listen = (w) => {
        let evs = []
        for (let ev of ['change', 'error']) {
            w.on(ev, (mode, data) => {
                for (let v of data) {
                    evs.push([ev, mode, innersOf(v).map((e) => [e.flip, e.toJSON]), JSON.stringify(v)])
                }
            })
        }
        return evs
    }
    return { cnt, make, listen }
}


//textOf, 沒有存取器之同內容列之文字; bConv為true者其ArrayBuffer已換為Buffer(檢核通過之列)
export let textOf = (row, bConv = true) => {
    return JSON.stringify(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, bConv && v instanceof ArrayBuffer ? Buffer.from(v) : v])))
}


export default accRows
