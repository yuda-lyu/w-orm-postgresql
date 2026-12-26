//假PostgreSQL協定伺服器(只聽127.0.0.1之臨時埠, 不需docker): 供真驅動(pg)之測試造出真資料庫難以造出之情形——某一步不回應、延遲、斷線、回錯誤、不關閉連線
//只實作測試所需之協定v3子集: 啟動封包(預設不驗證密碼)、SSLRequest(一律回不支援)、SASL之各則訊息、extended protocol(Parse、Bind、Describe、Execute、Sync)、Terminate
import net from 'net'
import pg from 'pg'
import WOrm from '../../src/WOrmPostgresql.mjs'


let i32 = (n) => {
    let b = Buffer.alloc(4)
    b.writeInt32BE(n)
    return b
}
let i16 = (n) => {
    let b = Buffer.alloc(2)
    b.writeInt16BE(n)
    return b
}
let zstr = (s) => Buffer.concat([Buffer.from(String(s)), Buffer.from([0])])
let msg = (type, ...parts) => {
    let b = Buffer.concat(parts)
    return Buffer.concat([Buffer.from(type), i32(b.length + 4), b])
}
let READY = msg('Z', Buffer.from('I'))

//okBytes, 一句成功之回應; 布林欄以OID 16、其餘以OID 25(text)回傳
let okBytes = (r) => {
    let rows = r.rows || []
    let cols = r.cols || (rows.length > 0 ? Object.keys(rows[0]) : null)
    let out = [msg('1'), msg('2')]
    if (cols === null) {
        out.push(msg('n'))
    }
    else {
        out.push(msg('T', i16(cols.length), ...cols.map((c) => {
            let oid = rows.length > 0 && typeof rows[0][c] === 'boolean' ? 16 : 25
            return Buffer.concat([zstr(c), i32(0), i16(0), i32(oid), i16(-1), i32(-1), i16(0)])
        })))
        rows.forEach((row) => {
            out.push(msg('D', i16(cols.length), ...cols.map((c) => {
                let v = row[c]
                let s = Buffer.from(typeof v === 'boolean' ? (v ? 't' : 'f') : String(v))
                return Buffer.concat([i32(s.length), s])
            })))
        })
    }
    out.push(msg('C', zstr(r.tag || `SELECT ${rows.length}`)), READY)
    return Buffer.concat(out)
}

//SSL_REQUEST, SSLRequest封包之代碼(長度8, 先於啟動封包)
let SSL_REQUEST = 80877103

//errBody, ErrorResponse(其後不含ReadyForQuery)
let errBody = (e) => msg('E', Buffer.from('S'), zstr('ERROR'), Buffer.from('V'), zstr('ERROR'), Buffer.from('C'), zstr(e.code), Buffer.from('M'), zstr(e.msg), Buffer.from([0]))

//askSasl, 要求以所列之機制認證; START, 收到啟動封包後之各種回應(不回應者不在內)
let askSasl = (mechanism) => msg('R', i32(10), zstr(mechanism), Buffer.from([0]))
let START = {
    ok: Buffer.concat([msg('R', i32(0)), READY]),
    error: errBody({ code: '28P01', msg: 'password authentication failed for user "fakeuser"' }),
    scram: askSasl('SCRAM-SHA-256'),
    mechanism: askSasl('SCRAM-SHA-512'),
}

//scramReply, SCRAM之第n則回應: 首則以客端之隨機數起首, 次則之簽章為錯誤之值
let scramReply = (n, body) => {
    if (n === 1) {
        let nonce = body.toString().match(/r=([^,\0]+)/)[1]
        return msg('R', i32(11), Buffer.from(`r=${nonce}srv,s=${Buffer.from('saltsalt').toString('base64')},i=4096`))
    }
    return msg('R', i32(12), Buffer.from(`v=${Buffer.alloc(32).toString('base64')}`))
}


/**
 * 各語句之預設成功回應: 寫入1列, save之INSERT ... RETURNING為插入、UPDATE ... RETURNING為內容已改變, 查詢為0列
 *
 * @param {String} sql 輸入語句文字
 * @returns {Object} 回傳回應
 */
export let okAct = (sql) => {
    if (/^insert/i.test(sql)) {
        return /RETURNING/.test(sql) ? { rows: [{ inserted: true }], tag: 'INSERT 0 1' } : { tag: 'INSERT 0 1' }
    }
    if (/^update/i.test(sql)) {
        return { rows: [{ modified: true }], tag: 'UPDATE 1' }
    }
    if (/^delete/i.test(sql)) {
        return { tag: 'DELETE 1' }
    }
    if (/^select/i.test(sql)) {
        return { cols: ['id'], rows: [] }
    }
    return { tag: sql.slice(0, 6) }
}


/**
 * 起一個假PostgreSQL協定伺服器
 *
 * @param {Object} [opt={}] 輸入設定
 * @param {String} [opt.start='ok'] 輸入收到啟動封包後之行為: 'ok'為就緒, 'hang'為不回應; 其餘為認證失敗而伺服器不關線: 'error'為回錯誤(28P01), 'scram'為要求SCRAM-SHA-256而末則之簽章不符, 'mechanism'為只提供驅動不支援之機制
 * @param {Function} [opt.act=okAct] 輸入act(sql)回傳該句之行為: 'hang'為不回應, 'drop'為斷線, { err: { code, msg } }為回錯誤, { tag, rows, cols }為成功; 另給delay者延遲該毫秒數才回
 * @param {String} [opt.end='close'] 輸入收到Terminate或對方關閉寫入端後之行為: 'close'為關閉連線, 'hang'為不關閉
 * @returns {Promise<Object>} 回傳{ urlOf, sqls, startups, terminates, open, peak, waitClosed, close }: sqls為依序執行之語句(只解析而未執行者不計), startups為各連線之啟動參數, terminates為收到之Terminate數, open()為目前仍開著之連線數, peak()為曾同時開著之最多連線數
 */
export let startFakePg = async ({ start = 'ok', act = okAct, end = 'close' } = {}) => {
    let sqls = []
    let startups = []
    let socks = new Set()
    let state = { terminates: 0, peak: 0 }

    let server = net.createServer({ allowHalfOpen: true }, (sk) => {
        socks.add(sk)
        state.peak = Math.max(state.peak, socks.size)
        sk.on('close', () => socks.delete(sk))
        sk.on('error', () => {})
        sk.on('end', () => {
            if (end === 'close') {
                sk.end()
            }
        })
        let buf = Buffer.alloc(0)
        let up = false
        let sql = ''
        let exec = false //該句是否有Execute: 驅動於綁定參數時失敗者只送Parse與Sync, 語句未執行
        let busy = false
        let nPassword = 0

        //pump, 依序處理緩衝內之完整訊息(延遲回應期間不處理其後之訊息)
        let pump = async () => {
            if (busy) {
                return
            }
            busy = true
            for (;;) {
                if (!up) {
                    if (buf.length < 4 || buf.length < buf.readInt32BE(0)) {
                        break
                    }
                    let n = buf.readInt32BE(0)
                    if (n === 8 && buf.readInt32BE(4) === SSL_REQUEST) {
                        buf = buf.subarray(n)
                        sk.write('N') //不支援TLS; 本端不主動關線
                        continue
                    }
                    let ps = buf.subarray(8, n).toString().split('\0')
                    buf = buf.subarray(n)
                    up = true
                    let o = {}
                    for (let i = 0; i + 1 < ps.length; i += 2) {
                        if (ps[i] !== '') {
                            o[ps[i]] = ps[i + 1]
                        }
                    }
                    startups.push(o)
                    if (start !== 'hang') {
                        sk.write(START[start])
                    }
                    continue
                }
                if (buf.length < 5 || buf.length < 1 + buf.readInt32BE(1)) {
                    break
                }
                let type = String.fromCharCode(buf[0])
                let n = 1 + buf.readInt32BE(1)
                let body = buf.subarray(5, n)
                buf = buf.subarray(n)
                if (type === 'P') {
                    let p = body.indexOf(0)
                    sql = body.subarray(p + 1, body.indexOf(0, p + 1)).toString()
                }
                else if (type === 'p') {
                    nPassword++
                    sk.write(scramReply(nPassword, body))
                }
                else if (type === 'X') {
                    state.terminates++
                    if (end === 'close') {
                        sk.end()
                    }
                }
                else if (type === 'E') {
                    exec = true
                }
                else if (type === 'S' && !exec) {
                    sk.write(Buffer.concat([msg('1'), READY]))
                }
                else if (type === 'S') {
                    exec = false
                    sqls.push(sql)
                    let r = act(sql)
                    if (r === 'hang') {
                        continue
                    }
                    if (r === 'drop') {
                        sk.destroy()
                        break
                    }
                    if (r.delay) {
                        await new Promise((resolve) => setTimeout(resolve, r.delay))
                    }
                    if (!sk.destroyed) {
                        sk.write(r.err ? Buffer.concat([errBody(r.err), READY]) : okBytes(r))
                    }
                }
            }
            busy = false
        }
        sk.on('data', (d) => {
            buf = Buffer.concat([buf, d])
            pump()
        })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    let port = server.address().port

    return {
        port,
        urlOf: (pw = 'pw12345678') => `postgres://fakeuser:${pw}@127.0.0.1:${port}`,
        sqls,
        startups,
        terminates: () => state.terminates,
        open: () => socks.size,
        peak: () => state.peak,

        //waitClosed, 等到客端之連線全部關閉(至多ms毫秒), 回傳是否已全關
        waitClosed: async (ms = 1000) => {
            let t = Date.now() + ms
            while (socks.size > 0 && Date.now() < t) {
                await new Promise((resolve) => setTimeout(resolve, 5))
            }
            return socks.size === 0
        },

        close: () => {
            socks.forEach((sk) => sk.destroy())
            return new Promise((resolve) => server.close(resolve))
        },
    }
}


/**
 * 以真驅動建構實例, 並收集其建立之各pg.Client(供查本端socket是否已銷毀); 建構期間暫時換入記錄用之子類別, 建構後還原
 *
 * @param {String} url 輸入連線網址
 * @param {Object} [ex={}] 輸入追加之opt
 * @returns {Object} 回傳{ w, clients }
 */
export let buildReal = (url, ex = {}) => {
    let clients = []
    let old = pg.Client
    pg.Client = class extends old {
        constructor(cfg) {
            super(cfg)
            clients.push(this)
        }
    }
    try {
        return { w: WOrm({ url, db: 'app', cl: 't', pk: 'id', ...ex }), clients }
    }
    finally {
        pg.Client = old
    }
}
