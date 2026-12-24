//逾時後行程可自行結束之情境(供unit-timeout以子行程執行): 對四個假伺服器(引數為其埠)各執行一次操作, 印出結果後不呼叫process.exit
//  1. 正常回應; 2. 連線無回應; 3. 語句無回應; 4. 關閉無回應. 殘留之計時器或連線會使本行程遲遲不結束
import WOrm from '../../src/WOrmPostgresql.mjs'


let [portOk, portConn, portQuery, portClose] = process.argv.slice(2)
let mk = (port, ex) => WOrm({ url: `postgres://fakeuser:pw12345678@127.0.0.1:${port}`, db: 'app', cl: 't', pk: 'id', funLog: (label) => labels.push(label), ...ex })
let labels = []
let bads = []
process.on('unhandledRejection', (err) => bads.push(String(err && err.message)))

let settle = (pm) => pm.then(() => 'resolved', (err) => `${err.message}/${err.code}`)

let rs = await Promise.all([
    settle(mk(portOk, {}).select()), //逾時選項用預設(30秒、5分鐘): 正常落定後計時器須已清除
    settle(mk(portConn, { connectTimeoutMs: 200 }).select()),
    settle(mk(portQuery, { queryTimeoutMs: 200 }).insert({ id: 'a' })),
    settle(mk(portClose, {}).select()),
])

//其後之事件(連線中斷所致之'error'與語句之reject)於此等候期間發生
await new Promise((resolve) => setTimeout(resolve, 100))
console.log(JSON.stringify({ rs, labels, bads }))
