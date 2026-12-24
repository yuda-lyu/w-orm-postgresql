//連線階段失敗後行程可自行結束之情境(供unit-timeout以子行程執行): 引數為JSON陣列, 各項為{ url, db }, 其伺服器皆不關線; 各執行一次select, 印出結果後不呼叫process.exit
//殘留之socket會使本行程不結束
import WOrm from '../../src/WOrmPostgresql.mjs'


let targets = JSON.parse(process.argv[2])
let labels = []
let bads = []
process.on('unhandledRejection', (err) => bads.push(String(err && err.message)))

let rs = await Promise.all(targets.map(({ url, db }) => WOrm({ url, db, cl: 't', pk: 'id', funLog: (label) => labels.push(label) }).select()
    .then(() => 'resolved', (err) => err.message)))

//其後之事件(連線中斷所致者)於此等候期間發生
await new Promise((resolve) => setTimeout(resolve, 100))
console.log(JSON.stringify({ rs, labels, bads }))
