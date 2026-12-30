//以假pg.Client(fakePg.mjs)扮演一張資料表"tdiag": 預讀回傳固定之列, 寫入一律成功, 並由送出之語句還原各列實際寫入之內容; 供不需docker之測試共用
import pgUtils from 'pg/lib/utils.js'
import { fakeOf, build } from './fakePg.mjs'


//OID, 欄型別名稱→驅動查詢結果fields之dataTypeID
export let OID = { text: 25, int4: 23, int8: 20, bool: 16, json: 114, jsonb: 3802, bytea: 17, timestamptz: 1184 }

//bound, 各語句之綁定值實際送出之內容: 同真驅動, 每句於送出時各值轉換恰一次, 轉換而拋錯者該句失敗, 不視為已送出
let bound = new WeakMap()
let bind = (q) => {
    if (Array.isArray(q?.values)) {
        bound.set(q, q.values.map((v) => pgUtils.prepareValue(v)))
    }
}

//splitTuples, 各列之各格: $n、DEFAULT或null
let splitTuples = (s) => s.slice(1, -1).split('), (').map((t) => t.split(', '))

let unquote = (s) => s.slice(1, -1)

//rowsOf, 一句INSERT或UPDATE所寫之各列, 值為實際送出者; 沒有給值(DEFAULT)之欄不列
let rowsOf = (q) => {
    let { text } = q
    let values = bound.get(q)
    if (values === undefined) {
        return []
    }
    let m = /^insert into "tdiag"(?: as "\$t")? \((.*?)\) values (.*?)(?: ON CONFLICT .*)?$/s.exec(text)
    if (m !== null) {
        let cols = m[1].split(', ').map(unquote)
        return splitTuples(m[2]).map((t) => {
            let o = {}
            t.forEach((c, i) => {
                if (c !== 'DEFAULT') {
                    o[cols[i]] = c === 'null' ? null : values[Number(c.slice(1)) - 1]
                }
            })
            return o
        })
    }
    m = /^update "tdiag"(?: as "\$t")? set (.*?) (?:from|where) /s.exec(text)
    if (m !== null) {
        let o = { id: values[values.length - 1] }
        m[1].split(', ').forEach((c, i) => {
            o[unquote(c.split(' = ')[0])] = values[i]
        })
        return [o]
    }
    return []
}


/**
 * 建立假資料表與其操作實例
 *
 * @param {Object} [cfg={}] { row: 預讀所得之列(null為查無), types: 欄名→型別名稱(OID之鍵), opt: 追加之建構選項, listen: 是否訂閱事件(預設true), refuse: 資料庫拒絕之語句(正則, 預設null) }
 * @returns {Object} { w, Fake, evs, sent, rows, deleted }: evs為依序之[事件, 操作別, 資料, 結果或訊息], sent()為送出之資料語句(交易控制除外), rows()為寫入之各列, deleted()為DELETE之綁定值
 */
let fakeTable = ({ row = null, types = {}, opt = {}, listen = true, refuse = null } = {}) => {
    let fields = Object.entries({ id: 'text', ...types }).map(([name, t]) => ({ name, dataTypeID: OID[t] }))
    let Fake = fakeOf({
        query: (t, q) => {
            bind(q)
            if (refuse !== null && refuse.test(t)) {
                return { throws: new Error('refused') }
            }
            if (t.startsWith('select')) {
                let has = row !== null && !t.endsWith('limit 0')
                return { rows: has ? [row] : [], fields, rowCount: has ? 1 : 0 }
            }
            if (t.startsWith('insert')) {
                let n = rowsOf(q).length
                return { rows: [{ inserted: row === null }], rowCount: n }
            }
            if (t.startsWith('update')) {
                return row === null ? { rows: [], rowCount: 0 } : { rows: [{ modified: true }], rowCount: 1 }
            }
            if (t.startsWith('delete')) {
                return { rows: [], rowCount: 1 }
            }
            return undefined
        },
    })
    let w = build(Fake, opt)
    let evs = []
    if (listen) {
        w.on('error', (mode, data, err) => evs.push(['error', mode, data, err]))
        w.on('change', (mode, data, res) => evs.push(['change', mode, data, res]))
    }
    let sent = () => Fake.raw.filter((q) => !/^(BEGIN|COMMIT|ROLLBACK)/.test(q.text))
    return {
        w,
        Fake,
        evs,
        sent,
        rows: () => sent().flatMap(rowsOf),
        deleted: () => sent().filter((q) => q.text.startsWith('delete')).map((q) => bound.get(q)),
    }
}


//getRej, 取reject之訊息, resolve者拋錯
export let getRej = async (p) => {
    let r = await p.then((v) => ({ v }), (err) => ({ err }))
    if (!('err' in r)) {
        throw new Error(`應reject而實際resolve: ${JSON.stringify(r.v)}`)
    }
    return r.err.message
}


export default fakeTable
