# w-orm-postgresql
An operator for postgresql in nodejs.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-orm-postgresql.svg?style=flat)](https://npmjs.org/package/w-orm-postgresql) 
[![license](https://img.shields.io/npm/l/w-orm-postgresql.svg?style=flat)](https://npmjs.org/package/w-orm-postgresql) 
[![npm download](https://img.shields.io/npm/dt/w-orm-postgresql.svg)](https://npmjs.org/package/w-orm-postgresql) 
[![npm download](https://img.shields.io/npm/dm/w-orm-postgresql.svg)](https://npmjs.org/package/w-orm-postgresql) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-orm-postgresql.svg)](https://www.jsdelivr.com/package/npm/w-orm-postgresql)

## 定位
以PostgreSQL為後端之w-orm系列資料庫操作套件

## 何時用 / 不適用
- 適用:已有 PostgreSQL 伺服器,要以 w-orm 系列共用之函數存取資料表
- 適用:主鍵欄位可自行指定(`opt.pk`,預設 `time`),例如以時間為主鍵之紀錄表;`select(find, order)` 可指定排序
- 不適用:同時進行大量操作而未自行限流者;每次操作一條連線,同時進行之操作數即連線數(本套件無連線池),須低於伺服器之 `max_connections`
- 不適用:需套件自動產生主鍵(本套件不提供 `autoGenPk`,主鍵須由呼叫端給)
- 不適用:MSSQL、SQLite 請用 w-orm-reladb;免架設伺服器之內嵌情境請用 w-orm-lmdb、w-orm-level 或 w-orm-lowdb;資料表之結構變更(migration)不在本套件範圍(`createTable` 僅供依樣本建新表)

## API 一覽
<!-- wpt:api:start files=WOrmPostgresql.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WOrmPostgresql | [opt], [opt.url], [opt.db], [opt.cl], [opt.pk], [opt.useCache], [opt.connectTimeoutMs], [opt.queryTimeoutMs], [opt.logDetail], [opt.funLog] | 操作資料庫(PostgreSQL) |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-orm-postgresql
```

## 用法

前置條件:PostgreSQL 12 以上且伺服器編碼為 UTF8(下例連 `127.0.0.1:5432`),已建資料庫 `worm` 與可建表之帳號(下例之 `username`／`password` 請換成自己的)。實例之方法為 `select(find, order)`、`selectByPk(pk)`、`insert(data, option)`、`insertBulk(data)`、`save(data, option)`、`del(data)`、`delAll(find)`、`createTable(cl, pk, arr)`,並發出 `change`、`error` 事件。

```js
import WOrm from 'w-orm-postgresql'

let wo = WOrm({ url: 'postgresql://username:password@127.0.0.1:5432', db: 'worm', cl: 'users', pk: 'id' })

//依樣本建表(欄位型別由樣本值推定); 已存在時會reject, 此處僅印出訊息後繼續
await wo.createTable('users', 'id', { id: 'a', name: 'a', value: 0.1 })
    .then((r) => console.log(r))
    .catch((err) => console.log(err.message))
// => { ok: 1 }

console.log(await wo.insert([{ id: 'peter', value: 123 }, { id: 'rosemary', value: 456 }]))
// => { n: 2, nInserted: 2, ok: 1 }
console.log(await wo.selectByPk('peter'))
// => { id: 'peter', name: null, value: 123 }
console.log(await wo.select({ value: { $gt: 200 } }))
// => [ { id: 'rosemary', name: null, value: 456 } ]
console.log(await wo.save({ id: 'peter', value: 321 }))
// => [ { n: 1, nInserted: 0, nModified: 1, ok: 1 } ]
console.log(await wo.del([{ id: 'peter' }, { id: 'rosemary' }]))
// => [ { n: 1, nDeleted: 1, ok: 1 }, { n: 1, nDeleted: 1, ok: 1 } ]
```

`opt.url` 之形式為 `postgresql://帳號:密碼@主機:埠`,開頭之 `postgresql://` 不可省略,省略者(如 `h:5432`)建構時拋錯。連線參數接於其後,以 `?` 開頭,照所給之值交給驅動;資料庫名稱只寫於 `opt.db`,一律依字面使用,`opt.url` 於主機之後另有路徑者建構時拋錯:

```js
//application_name為連線之名稱(見pg_stat_activity), sslmode=verify-full為以TLS連線並驗證伺服器憑證
let wo = WOrm({ url: 'postgresql://username:password@db.example.com:5432?application_name=report&sslmode=verify-full', db: 'worm', cl: 'users', pk: 'id' })
```

#### Example for collection
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-orm-postgresql/blob/master/g-basic.mjs)]
```alias
import WOrm from './src/WOrmPostgresql.mjs'
//import WOrm from './dist/w-orm-postgresql.umd.js'


let opt = {
    url: 'postgresql://username:password@127.0.0.1:5432',
    db: 'worm',
    cl: 'users',
}

let rs = [
    {
        time: '2025-01-01T00:00:00Z',
        name: 'peter',
        value: 123,
    },
    {
        time: '2025-01-01T00:01:00Z',
        name: 'rosemary',
        value: 123.456,
    },
    {
        time: '2025-01-01T00:02:00Z',
        name: 'kettle',
        value: 456,
    },
    {
        time: '2025-01-01T00:03:00Z',
        name: 'peter',
        value: 200,
    },
    {
        time: '2025-01-01T00:04:00Z',
        name: 'rosemary',
        value: 123.1236,
    },
    {
        time: '2025-01-01T00:05:00Z',
        name: 'kettle',
        value: 488,
    },
    {
        time: '2025-01-01T00:06:00Z',
        name: 'peter',
        value: 125,
    },
    {
        time: '2025-01-01T00:07:00Z',
        name: 'rosemary',
        value: 124.76,
    },
    {
        time: '2025-01-01T00:08:00Z',
        name: 'kettle',
        value: 524,
    },
    {
        time: '2025-01-01T00:09:00Z',
        name: 'peter',
        value: 127,
    },
    {
        time: '2025-01-01T00:10:00Z',
        name: 'rosemary',
        value: 113.98,
    },
    {
        time: '2025-01-01T00:11:00Z',
        name: 'kettle',
        value: 447,
    },
    {
        time: '2025-01-01T00:12:00Z',
        name: 'peter',
        value: 131,
    },
]

let rsm = [
    { //相同
        time: '2025-01-01T00:09:00Z',
        name: 'peter',
        value: 127,
    },
    { //name變更
        time: '2025-01-01T00:10:00Z',
        name: 'rosemary(modify)',
        value: 113.98,
    },
    { //name變更
        time: '2025-01-01T00:11:00Z',
        name: 'kettle(modify)',
        value: 447,
    },
    { //無name且value變更
        time: '2025-01-01T00:12:00Z',
        // name: 'peter',
        value: 99,
    },
    { //無time須新增且新增數據無value
        time: '2025-01-01T00:13:00Z',
        name: 'sandler',
    },
]

let rsa = [
    {
        time: '2025-01-01T00:13:00Z',
        name: 'sandler',
    },
]

let rsb = [
    {
        time: '2025-01-01T00:20:00Z',
        name: 'bulk-1',
        value: 201,
    },
    {
        time: '2025-01-01T00:21:00Z',
        name: 'bulk-2',
        value: 202,
    },
]

let rsr = [
    { //已存在, 為前次insertBulk所插入
        time: '2025-01-01T00:20:00Z',
        name: 'bulk-1',
        value: 201,
    },
    { //不存在須新增
        time: '2025-01-01T00:22:00Z',
        name: 'ret-new',
        value: 203,
    },
]

async function test() {

    //wo
    let wo = WOrm(opt)
    // console.log('wo', wo)

    await wo.createTable(opt.cl, 'time', {
        time: '2000-01-01T00:00:00Z', //time
        name: 'abc', //string
        value: 0.1, //float
    })
        .then(function(msg) {
            // console.log('createTable then', msg)
        })
        .catch(function(msg) {
            // console.log('createTable catch', msg)
        })

    //on
    wo.on('change', function(mode, data, res) {
        console.log('change', mode)
    })
    wo.on('error', function(mode, data, err) {
        console.log('error', mode, err)
    })

    //delAll
    await wo.delAll()
        .then(function(msg) {
            console.log('delAll then', msg)
        })
        .catch(function(msg) {
            console.log('delAll catch', msg)
        })

    //insert
    await wo.insert(rs)
        .then(function(msg) {
            console.log('insert then', msg)
        })
        .catch(function(msg) {
            console.log('insert catch', msg)
        })

    //insertBulk, 全批視為一個單位, 全部插入成功或一筆都不寫入
    await wo.insertBulk(rsb)
        .then(function(msg) {
            console.log('insertBulk then', msg)
        })
        .catch(function(msg) {
            console.log('insertBulk catch', msg)
        })

    //insertBulk by pk existed, 任一筆之主鍵已存在即整批reject且不寫入任何一筆
    await wo.insertBulk(rsb)
        .then(function(msg) {
            console.log('insertBulk by pk existed then', msg)
        })
        .catch(function(msg) {
            console.log('insertBulk by pk existed catch', `${msg}`) //reject回傳Error物件, 以樣板字串取其訊息以免印出堆疊
        })

    //insert by returnList, 改回傳與輸入等長且保序之逐筆結果, 令呼叫端得知是哪幾筆為新數據
    await wo.insert(rsr, { returnList: true })
        .then(function(msg) {
            console.log('insert by returnList then', msg)
        })
        .catch(function(msg) {
            console.log('insert by returnList catch', `${msg}`)
        })

    //save
    await wo.save(rsm, { autoInsert: false })
        .then(function(msg) {
            console.log('save then', msg)
        })
        .catch(function(msg) {
            console.log('save catch', msg)
        })

    //select all
    let ss = await wo.select()
    console.log('select all', ss)

    //select
    let so = await wo.select({ name: 'rosemary' })
    console.log('select by name', so)

    //selectByPk
    let sb = await wo.selectByPk('2025-01-01T00:10:00Z')
    console.log('selectByPk', sb)

    //selectByPk by pk not existed
    let sbn = await wo.selectByPk('2024-01-01T00:00:00Z')
    console.log('selectByPk by pk not existed', sbn)

    //select by $and, $gt, $lt
    let spa = await wo.select({ '$and': [{ value: { '$gt': 123 } }, { value: { '$lt': 200 } }] })
    console.log('select by $and, $gt, $lt', spa)

    //select by $or, $gte, $lte
    let spb = await wo.select({ '$or': [{ value: { '$lte': -1 } }, { value: { '$gte': 200 } }] })
    console.log('select by $or, $gte, $lte', spb)

    //select by $or, $and, $ne, $in, $nin
    let spc = await wo.select({ '$or': [{ '$and': [{ value: { '$ne': 123 } }, { value: { '$in': [123, 321, 123.456, 456] } }, { value: { '$nin': [456, 654] } }] }, { '$or': [{ value: { '$lte': -1 } }, { value: { '$gte': 400 } }] }] })
    console.log('select by $or, $and, $ne, $in, $nin', spc)

    //select by $eq, $ne (series whitelist: $eq $ne $gt $gte $lt $lte $in $nin, $and, $or)
    let spd = await wo.select({ name: { '$eq': 'rosemary' }, value: { '$ne': 123 } })
    console.log('select by $eq, $ne', spd)

    // //select by regex is outside the series whitelist and is rejected as invalid find ($regex, $like, $not, JSON path keys, ...): filter the rows in memory after select
    // let sr = await wo.select({ name: { $regex: 'PeT', $options: 'i' } })
    // console.log('selectReg', sr)

    //save
    await wo.save(rsa, { autoInsert: true })
        .then(function(msg) {
            console.log('save then', msg)
        })
        .catch(function(msg) {
            console.log('save catch', msg)
        })

    //del
    let d = {
        time: '2024-01-01T00:00:00Z',
    }
    await wo.del(d)
        .then(function(msg) {
            console.log('del then', msg)
        })
        .catch(function(msg) {
            console.log('del catch', msg)
        })

    //del by data without pk, 該筆無法處理故ok為0並附err, 整批仍resolve且另發出error事件
    await wo.del({ name: 'no-pk' })
        .then(function(msg) {
            console.log('del by data without pk then', msg)
        })
        .catch(function(msg) {
            console.log('del by data without pk catch', msg)
        })

    //del
    let ssDel = await wo.select()
    let ds = ssDel.filter(function(v) {
        return v.name.indexOf('peter') >= 0 || v.name.indexOf('kettle') >= 0 || v.name.indexOf('sandler') >= 0
    })
    await wo.del(ds)
        .then(function(msg) {
            console.log('del then', msg)
        })
        .catch(function(msg) {
            console.log('del catch', msg)
        })

    //select all final
    let ss2 = await wo.select()
    console.log('select all final', ss2)

    //清除數據, 後續cache測試共用users表
    await wo.delAll()

    //woc, 啟用useCache
    let woc = WOrm({
        ...opt,
        useCache: true,
    })

    let rsc = [
        {
            time: '2025-01-01T00:00:00Z',
            name: 'peter',
            value: 123,
        },
        {
            time: '2025-01-01T00:01:00Z',
            name: 'rosemary',
            value: 123.456,
        },
        {
            time: '2025-01-01T00:02:00Z',
            name: 'kettle',
            value: 456,
        },
    ]

    let rscm = [
        {
            time: '2025-01-01T00:01:00Z',
            name: 'rosemary(modify)',
            value: 654.321,
        },
    ]

    //insert
    await woc.insert(rsc)

    //select all (1st time, 從DB讀取並填入快取)
    let sc1 = await woc.select()
    sc1 = sc1.sort((a, b) => a.time - b.time)
    console.log('select all 1st (fill cache)', sc1)

    //select all (2nd time, 命中快取, 內容須與第一次相同)
    let sc2 = await woc.select()
    sc2 = sc2.sort((a, b) => a.time - b.time)
    console.log('select all 2nd (cache hit)', sc2)

    //save (更新rosemary, 觸發快取重設)
    await woc.save(rscm, { autoInsert: false })
        .then(function(msg) {
            console.log('save (invalidate cache) then', msg)
        })
        .catch(function(msg) {
            console.log('save (invalidate cache) catch', msg)
        })

    //select all (3rd time, 快取已重設, 從DB重新讀取, 須反映rosemary更新)
    let sc3 = await woc.select()
    sc3 = sc3.sort((a, b) => a.time - b.time)
    console.log('select all 3rd (reload after save)', sc3)

}
test()
// change delAll
// delAll then { n: 0, nDeleted: 0, ok: 1 }
// change insert
// insert then { n: 13, nInserted: 13, ok: 1 }
// change insertBulk
// insertBulk then { n: 2, nInserted: 2, ok: 1 }
// error insertBulk duplicate key value violates unique constraint "users_pkey"
// insertBulk by pk existed catch error: duplicate key value violates unique constraint "users_pkey"
// change insert
// insert by returnList then [ { n: 1, nInserted: 0, ok: 1 }, { n: 1, nInserted: 1, ok: 1 } ]
// change save
// save then [
//   { n: 1, nInserted: 0, nModified: 0, ok: 1 },
//   { n: 1, nInserted: 0, nModified: 1, ok: 1 },
//   { n: 1, nInserted: 0, nModified: 1, ok: 1 },
//   { n: 1, nInserted: 0, nModified: 1, ok: 1 },
//   { n: 0, nInserted: 0, nModified: 0, ok: 1 }
// ]
// select all [
//   { time: 2025-01-01T00:00:00.000Z, name: 'peter', value: 123 },
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:02:00.000Z, name: 'kettle', value: 456 },
//   { time: 2025-01-01T00:03:00.000Z, name: 'peter', value: 200 },
//   { time: 2025-01-01T00:04:00.000Z, name: 'rosemary', value: 123.1236 },
//   { time: 2025-01-01T00:05:00.000Z, name: 'kettle', value: 488 },
//   { time: 2025-01-01T00:06:00.000Z, name: 'peter', value: 125 },
//   { time: 2025-01-01T00:07:00.000Z, name: 'rosemary', value: 124.76 },
//   { time: 2025-01-01T00:08:00.000Z, name: 'kettle', value: 524 },
//   { time: 2025-01-01T00:09:00.000Z, name: 'peter', value: 127 },
//   { time: 2025-01-01T00:20:00.000Z, name: 'bulk-1', value: 201 },
//   { time: 2025-01-01T00:21:00.000Z, name: 'bulk-2', value: 202 },
//   { time: 2025-01-01T00:22:00.000Z, name: 'ret-new', value: 203 },
//   {
//     time: 2025-01-01T00:10:00.000Z,
//     name: 'rosemary(modify)',
//     value: 113.98
//   },
//   {
//     time: 2025-01-01T00:11:00.000Z,
//     name: 'kettle(modify)',
//     value: 447
//   },
//   { time: 2025-01-01T00:12:00.000Z, name: 'peter', value: 99 }
// ]
// select by name [
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:04:00.000Z, name: 'rosemary', value: 123.1236 },
//   { time: 2025-01-01T00:07:00.000Z, name: 'rosemary', value: 124.76 }
// ]
// selectByPk {
//   time: 2025-01-01T00:10:00.000Z,
//   name: 'rosemary(modify)',
//   value: 113.98
// }
// selectByPk by pk not existed null
// select by $and, $gt, $lt [
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:04:00.000Z, name: 'rosemary', value: 123.1236 },
//   { time: 2025-01-01T00:06:00.000Z, name: 'peter', value: 125 },
//   { time: 2025-01-01T00:07:00.000Z, name: 'rosemary', value: 124.76 },
//   { time: 2025-01-01T00:09:00.000Z, name: 'peter', value: 127 }
// ]
// select by $or, $gte, $lte [
//   { time: 2025-01-01T00:02:00.000Z, name: 'kettle', value: 456 },
//   { time: 2025-01-01T00:03:00.000Z, name: 'peter', value: 200 },
//   { time: 2025-01-01T00:05:00.000Z, name: 'kettle', value: 488 },
//   { time: 2025-01-01T00:08:00.000Z, name: 'kettle', value: 524 },
//   { time: 2025-01-01T00:20:00.000Z, name: 'bulk-1', value: 201 },
//   { time: 2025-01-01T00:21:00.000Z, name: 'bulk-2', value: 202 },
//   { time: 2025-01-01T00:22:00.000Z, name: 'ret-new', value: 203 },
//   {
//     time: 2025-01-01T00:11:00.000Z,
//     name: 'kettle(modify)',
//     value: 447
//   }
// ]
// select by $or, $and, $ne, $in, $nin [
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:02:00.000Z, name: 'kettle', value: 456 },
//   { time: 2025-01-01T00:05:00.000Z, name: 'kettle', value: 488 },
//   { time: 2025-01-01T00:08:00.000Z, name: 'kettle', value: 524 },
//   {
//     time: 2025-01-01T00:11:00.000Z,
//     name: 'kettle(modify)',
//     value: 447
//   }
// ]
// select by $eq, $ne [
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:04:00.000Z, name: 'rosemary', value: 123.1236 },
//   { time: 2025-01-01T00:07:00.000Z, name: 'rosemary', value: 124.76 }
// ]
// change insert
// change save
// save then [ { n: 1, nInserted: 1, nModified: 0, ok: 1 } ]
// change del
// del then [ { n: 0, nDeleted: 0, ok: 1 } ]
// error del invalid time[undefined]
// change del
// del by data without pk then [ { n: 0, nDeleted: 0, ok: 0, err: 'invalid time[undefined]' } ]
// change del
// del then [
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 },
//   { n: 1, nDeleted: 1, ok: 1 }
// ]
// select all final [
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:04:00.000Z, name: 'rosemary', value: 123.1236 },
//   { time: 2025-01-01T00:07:00.000Z, name: 'rosemary', value: 124.76 },
//   { time: 2025-01-01T00:20:00.000Z, name: 'bulk-1', value: 201 },
//   { time: 2025-01-01T00:21:00.000Z, name: 'bulk-2', value: 202 },
//   { time: 2025-01-01T00:22:00.000Z, name: 'ret-new', value: 203 },
//   {
//     time: 2025-01-01T00:10:00.000Z,
//     name: 'rosemary(modify)',
//     value: 113.98
//   }
// ]
// change delAll
// select all 1st (fill cache) [
//   { time: 2025-01-01T00:00:00.000Z, name: 'peter', value: 123 },
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:02:00.000Z, name: 'kettle', value: 456 }
// ]
// select all 2nd (cache hit) [
//   { time: 2025-01-01T00:00:00.000Z, name: 'peter', value: 123 },
//   { time: 2025-01-01T00:01:00.000Z, name: 'rosemary', value: 123.456 },
//   { time: 2025-01-01T00:02:00.000Z, name: 'kettle', value: 456 }
// ]
// save (invalidate cache) then [ { n: 1, nInserted: 0, nModified: 1, ok: 1 } ]
// select all 3rd (reload after save) [
//   { time: 2025-01-01T00:00:00.000Z, name: 'peter', value: 123 },
//   {
//     time: 2025-01-01T00:01:00.000Z,
//     name: 'rosemary(modify)',
//     value: 654.321
//   },
//   { time: 2025-01-01T00:02:00.000Z, name: 'kettle', value: 456 }
// ]
```

## Breaking changes (unpaired surrogates in `order` messages)
This applies to versions later than 1.0.115. There is no option for the old behavior.

1. **An unpaired surrogate in a key of `order` is shown as `?` in the message of the rejection.**
   - Before: the message contained the unpaired surrogate itself, which cannot be written as UTF-8.
   - Now: it reads `?`, the same as in the messages for `find`.
   - Not affected: which keys are accepted, and all other messages.
   - What to do: nothing, unless you compare the text.

## Breaking changes (built-in values that carry fields, bytes that cannot be read, accessors in events)
These apply to versions later than 1.0.114. There is no transition period and no option for the old behavior.

1. **A built-in value is not a row, also when fields were added to it.**
   - Before: the added fields of a `Blob`, `File`, `URL`, `AbortSignal` and so on were stored as one row. So were those of an object whose prototype comes from a built-in class, such as `Object.create(Map.prototype)`.
   - Now: in an array such an element rejects `insert`, `insertBulk` and `save` with `invalid data[<k>]: must be an object`. On its own it counts as no data. `del` gives `ok: 0` for it.
   - Not affected: classes of your own, also those that extend `EventTarget`.
   - What to do: give the fields as a plain object, for example `insert({ ...v })`.
2. **Bytes whose `ArrayBuffer` was resized below them reject the whole call.**
   - Before: they were stored as empty bytes.
   - Now: the call rejects with `invalid data: must be a readable value`.
   - What to do: copy the bytes before you shrink the buffer.
3. **A built-in value is not accepted as `opt`.**
   - Before: the fields of a `Blob`, `File` or `DOMException` were read as options.
   - Now: the constructor throws `invalid opt: must be an object`.
   - What to do: give a plain object.
4. **The rows of all events hide the accessors on the prototype.**
   - Before: a listener could call such an accessor through the rows of the per-record events of `save` and `del`, and through rows with an `ArrayBuffer` or an array for a `JSON` column.
   - Now: it reads as `undefined` there too, like in the other events.
   - What to do: give the row the value as its own field.
5. **`del` does not read the primary key of an element that is not an object.**
   - Before: an accessor on such an element was called, and the whole call was rejected when it threw.
   - Now: that element gives `ok: 0`, and the other rows are deleted. In the `error` event of a refused batch, such an element is the object you gave, not a copy.
   - What to do: nothing, unless a listener changes the elements it receives.

## Breaking changes (elements that are not objects, event listeners, JSON columns, `createTable` key)
These apply to versions later than 1.0.113. There is no transition period and no option for the old behavior.

1. **An element of the data that is not an object rejects the whole call of `insert`, `insertBulk` and `save` with one message.**
   - Before: the call rejected with a message about a missing primary key, such as `invalid id: primary key is missing at [data[1].id]`.
   - Now: it rejects with `invalid data[1]: must be an object`, before any connection is made and before the primary keys are checked. One `error` event is emitted. `[null]` alone still counts as no data, and `del` still gives `ok: 0` for that element only.
   - Affected: code that recognizes this case by the text of the message.
   - What to do: compare with the new text, or remove such elements first, for example `rows.filter((v) => v)`.
2. **An object with a custom `Symbol.toStringTag` is a row.**
   - Before: given on its own, it counted as no data and nothing was written.
   - Now: its own enumerable fields are stored as one row, and `del` deletes the row with its primary key.
   - What to do: do not pass objects that must not be stored.
3. **An accessor on the prototype of a row is not called.**
   - Now: it is neither read nor checked. In the `data` of the events it reads as `undefined`.
   - What to do: nothing, unless a listener reads such a property. Give the row the value as its own field.
4. **Every listener receives the event, also when another one throws, and an `async` listener that rejects is reported.**
   - Now: all of them are called. Each one that throws or rejects gives one diagnostic line, `change handler threw` or `error handler threw`.
   - What to do: decide inside each listener. Do not throw in one listener to keep the next ones from running.
5. **In `save`, an object given to a `JSON` column is compared as text, including the order of its keys.**
   - Before: an object with the same keys and values in another order counted as unchanged and was not written.
   - Now: it is written and `nModified` is `1`, because a `JSON` column keeps the order. `JSONB` does not keep it, so there it is still unchanged.
   - What to do: use `JSONB` when the order does not matter.
6. **In `save`, a value with a `toJSON` method is compared by what that method returns.**
   - Before: its own fields were compared with the stored content, so a change could be missed.
   - Now: `toJSON` is called once, and its result is both compared and stored.
   - What to do: save rows with such values again if their stored content may be out of date.
7. **`createTable` rejects when the primary key is not a key of the sample.**
   - Before: a table without a primary key was created. `insert` and `save` need the unique constraint of the key and fail on such a table.
   - Now: it rejects with `invalid createTable: the primary key must be a key of the sample` before any connection is made.
   - What to do: add the primary key to the sample. For a table that already exists without one, add it with `ALTER TABLE … ADD PRIMARY KEY (…)`.
8. **Values made in another context, such as Node `vm` or Jest, are treated like values made here.**
   - Before: an `ArrayBuffer` or a `SharedArrayBuffer` from another context was stored as `{}`, and a `Date` from another context was not accepted as a primary key.
   - Now: the bytes are stored, and the `Date` is a valid key.
   - What to do: save rows again that were stored with such bytes.
9. **A `Buffer` whose memory has been transferred away rejects the whole call.**
   - Before: it was stored as empty bytes.
   - Now: the call rejects with `invalid data: must be a readable value`, as it already did for typed arrays.
   - What to do: write the row before you transfer the memory (`structuredClone` or `postMessage` with a transfer list).

## Breaking changes (invalid `opt`, `url`, `db` and `cl`, database and table names)
These apply to versions later than 1.0.111. There is no transition period and no option for the old behavior.

1. **An invalid `opt.url`, `opt.db` or `opt.cl` makes the constructor throw.**
   - Before: a value that is not a string, or an empty string, was ignored and the default (`postgresql://user:password@127.0.0.1:5432`, `worm`, `test`) was used. The rows went to a table nobody had asked for, without any message.
   - Now: the constructor throws `invalid opt.<name>: must be a non-empty string` before any connection is made. `undefined` and `null` still mean "not given" and use the default.
   - Affected: code that passes a number, a `URL` object, a `String` wrapper or an array, or an empty string, for example from an environment variable that is set but empty.
   - What to do: pass a string (`url.href` for a `URL` object), or leave the option out to use the default. Rows written before with an invalid value are in the default database or table.
2. **An `opt` that is not an object makes the constructor throw.**
   - Before: it was ignored and every default was used.
   - Now: the constructor throws `invalid opt: must be an object`. `undefined` and `null` still use every default.
   - Affected: calls such as `WOrmPostgresql('postgresql://…')`, and an array, a function, a `Map` or a `Date`. Class instances and objects without a prototype are accepted as before.
   - What to do: pass `{ url, db, cl }`.
3. **`opt.db` is always used literally as the name of the database, whatever `opt.url` says.**
   - Now: the package connects to the database whose name is exactly `opt.db`, whatever characters the name has. Connection parameters go after the port in `opt.url` (`postgresql://username:password@127.0.0.1:5432?application_name=report`) and reach the driver as they are written. A parameter such as `database` does not change the database.
   - What to do: give the name that the database has (`SELECT current_database()` shows it), and write connection parameters in `opt.url`. To use TLS, add `sslmode=verify-full` there, or set the environment variable `PGSSLMODE`, which the driver reads. To limit a statement, use `opt.queryTimeoutMs`.
4. **An `opt.url` with a path after the host makes the constructor throw.**
   - Before: the path was accepted, but the database was not the one in `opt.db`. The same happened with parameters after the port.
   - Now: the constructor throws `invalid opt.url: must not contain a database name, use opt.db` before any connection is made, also when the path is the same as `opt.db`. A single `/` after the host counts as no path. Parameters are accepted, see 3.
   - Affected: a connection string that holds the name of the database, such as `postgresql://username:password@127.0.0.1:5432/worm`, and a password with a `/` that is not written as `%2F`.
   - What to do: take the path out of `opt.url` and give the name in `opt.db`.
5. **An `opt.url` that does not start with a scheme makes the constructor throw.**
   - Before: it was accepted, but the driver did not find the host in it and connected to a default host such as `localhost`.
   - Now: the constructor throws `invalid opt.url: must start with a scheme such as postgresql://` before any connection is made.
   - Affected: `127.0.0.1:5432`, `username:password@127.0.0.1:5432`, a host name alone, and a URL with a blank before it. A line break around the URL, parameters alone (`?host=127.0.0.1&user=username`) and the folder of a Unix socket (`/var/run/postgresql`, `socket:/var/run/postgresql`) are accepted.
   - What to do: write `postgresql://` in front of it, and take out the blank before it.
6. **A database, schema or table name longer than 63 bytes (UTF-8) makes the constructor throw.**
   - Before: PostgreSQL cut the name to 63 bytes, so two names with the same first 63 bytes were the same database or table, without any message.
   - Now: the constructor throws `invalid opt.db: must not be longer than 63 bytes` or `invalid opt.cl: must not be longer than 63 bytes` before any connection is made. In `opt.cl` the schema and the table are counted separately, without their double quotes. `createTable` counts the name it is given in the same way and rejects with `invalid createTable: invalid table name`; it did so before only for a name without double quotes.
   - What to do: use the name that the database or table has, which is the first 63 bytes of the longer one.

## Breaking changes (bytes in number, date and boolean columns, arrays in `BYTEA` columns, long field names)
These apply to versions later than 1.0.110. The names of the functions, their arguments and the shape of what they resolve with are unchanged.

1. **A `Buffer`, a typed array, a `DataView`, an `ArrayBuffer` or a `SharedArrayBuffer` in a number, date, time or boolean column is an error.**
   - Before: PostgreSQL read the bytes as its internal format. Most were refused, but bytes of a fitting length were stored as another value without an error: `Buffer.from('1234')` in an `INTEGER` column became 825373492, and any eight bytes in a `TIMESTAMPTZ` column became a date.
   - Now: `insert` and `insertBulk` reject with `invalid data: bytes can not be stored at [data[<k>].<column>]` and write nothing; `save` gives `ok: 0` with that text in `err` for that row and saves the others. This holds for `SMALLINT`, `INTEGER`, `BIGINT`, `REAL`, `DOUBLE PRECISION`, `NUMERIC`, `MONEY`, `OID`, `DATE`, `TIME`, `TIMETZ`, `TIMESTAMP`, `TIMESTAMPTZ`, `INTERVAL`, `BOOLEAN` and domains over them. When a field of a row holds bytes, `insert` and `insertBulk` send one more statement before the transaction to read the column types; this needs the `SELECT` privilege on the table.
   - What to do: give the number, the `Date` or the boolean itself, or its text; `buf.toString('utf8')` when the bytes hold that text.
2. **An array in a `BYTEA` column is an error.**
   - Before: the text of a PostgreSQL array was stored as bytes without an error: `[1, 2, 255]` as the bytes of `{"1","2","255"}`.
   - Now: `insert` and `insertBulk` reject with `invalid data: an array can not be stored at [data[<k>].<column>]` and write nothing; `save` gives `ok: 0` for that row and saves the others.
   - What to do: give `Buffer.from([1, 2, 255])`. Rows written before hold the text; write them again from the source.
3. **A field name longer than 63 bytes (UTF-8) is an error.**
   - Before: PostgreSQL cut the name to 63 bytes. When a column had that shorter name, the value was written to it without an error.
   - Now: `insert` and `insertBulk` reject with `invalid data key: column name is too long (> 63 bytes) at [data[<k>].<invalid key>]` before connecting; `save` gives `ok: 0` with that text in `err` for that row and saves the others. `save` with `{ autoInsert: false }` rejects the whole call, as before.
   - What to do: use the name that the column has. PostgreSQL also cut the name when the table was created with a longer one.
4. **The message for a `Blob` names the column.**
   - Before: `invalid data: a Blob can not be stored at [data[<k>]]`.
   - Now: `invalid data: a Blob can not be stored at [data[<k>].<column>]`.
   - What to do: correct code that compares the whole text.

## Breaking changes (rows, `undefined` fields, unchanged content, bytes, arrays in JSON columns)
These apply to versions later than 1.0.109. The names of the functions, their arguments and the shape of what they resolve with are unchanged.

1. **`[{}]` is one row without a primary key, not empty data.**
   - Before: `insert([{}])` and `insertBulk([{}])` resolved `{ n: 0, nInserted: 0, ok: 1 }`; `save([{}])` and `del([{}])` resolved `[]`.
   - Now: it is handled like the same element of a longer array. `insert`, `insertBulk` and `save` reject with `invalid id: primary key is missing at [data[0].<pk>]` and one `error` event; `del` resolves one result with `ok: 0` and that text in `err`. A lone `{}` that is not in an array is still no data.
   - What to do: pass `[]` when there is nothing to write.
2. **`save` checks its option also when there is no data.**
   - Before: `save([], option)` resolved `[]` even when `option` or `option.autoInsert` could not be read.
   - Now: it rejects with `invalid option: must be a readable value` or `invalid option.autoInsert: must be a readable value`, as it does with data (`insert` already did).
   - What to do: correct the option.
3. **In `save`, a field whose value is `undefined` is not a change.**
   - Before: such a field made `nModified` `1` although nothing changed; with `{ autoInsert: false }`, a record whose only fields were `undefined` ended with `ok: 0`, `no column to update` and an `error` event.
   - Now: the field is ignored. When nothing else changes the result is `ok: 1`, `nModified: 0`, and no write is sent.
   - What to do: remove any handling of `no column to update`; use `null` to clear a column.
4. **`nModified` of `save` is decided by the content that is stored.**
   - Before: the given value was compared with the value the driver reads back, so a value that PostgreSQL stores in another form (a date string, a number in a `BIGINT` or `NUMERIC` column, a number that `NUMERIC(10,2)` rounds, a JSON object with an `undefined` key) gave `nModified: 1` every time it was saved again.
   - Now: `nModified` is `0` when the given columns would be stored exactly as they already are. This also holds for a later row of the same call whose content an earlier row already wrote. The row is then not updated, so `UPDATE` triggers do not fire. The exception is `{ autoInsert: false }` with a value that only PostgreSQL can tell to be the same: the update still runs and triggers fire, and only the count is `0`.
   - What to do: do not save the same content again in order to fire a trigger or to refresh a time column that a trigger sets; write a column that changes.
5. **An `ArrayBuffer` or a `SharedArrayBuffer` in a field is stored as its bytes.**
   - Before: it was stored as the text `{}`, also in a `BYTEA` column, without an error.
   - Now: it is sent as the bytes it holds, like a `Buffer`, a typed array or a `DataView`.
   - What to do: rows written before hold `{}`; write them again from the source.
6. **A `Blob` (also a `File`) in a field is an error.**
   - Before: it was stored as the text `{}` without an error.
   - Now: `insert` and `insertBulk` reject with `invalid data: a Blob can not be stored at [data[<k>]]` (versions later than 1.0.110 also name the column) and write nothing; `save` gives `ok: 0` with that text in `err` for that row and saves the others.
   - What to do: store its bytes, `Buffer.from(await blob.arrayBuffer())`.
7. **An array in a `JSON` or `JSONB` column is stored as JSON.**
   - Before: `[]` was stored as `{}` without an error, and any other array was refused by PostgreSQL.
   - Now: the array is stored as given. When a field of a row holds an array, `insert` and `insertBulk` send one more statement before the transaction to read the column types; this needs the `SELECT` privilege on the table. Columns of other types, such as `INTEGER[]` or `TEXT[]`, are written as before.
   - What to do: rows written before with `[]` hold `{}`; correct them. Text made with `JSON.stringify` is still accepted.
8. **In `save`, a string given to a `JSON` or `JSONB` column is always JSON text.**
   - Before: when the stored JSON string equalled the given text, the row was reported as unchanged. For example `'5'` given where the string `"5"` is stored was not written.
   - Now: the text is sent. `'5'` is stored as the number 5, and text that is not valid JSON gives `ok: 0`.
   - What to do: give a JSON string with its quotes, `JSON.stringify('5')`.

## Breaking changes (timeouts, one failure channel, cache)
These apply to versions later than 1.0.108. The names of the functions, their arguments, what they resolve with and the SQL they send are unchanged.

1. **A connection that takes longer than 30 seconds, or a statement that takes longer than 5 minutes, now fails.**
   - Before: there was no limit. When the server or the network stopped answering, the call never settled.
   - Now: `opt.connectTimeoutMs` (default `30000`) and `opt.queryTimeoutMs` (default `300000`, per statement) limit the wait, and closing a connection waits at most 5 seconds.
   - What to do: set the two options when you need longer. When a call fails with `code` `57014` the statement did not take effect and can be sent again. When a write fails with `code` `TIMEOUT` its outcome is unknown: follow the table in [Timeouts, retries and concurrent calls](#timeouts-retries-and-concurrent-calls) before you send it again.
2. **The connection now sends `statement_timeout`, which replaces a limit set on the role or the database.**
   - Before: the limit of the role or the database applied.
   - Now: `opt.queryTimeoutMs` applies. A `statement_timeout` written in the connection string still wins over the option, but it changes only the limit of the server: this package stops waiting 5 seconds after `opt.queryTimeoutMs` whatever the connection string says. When the two differ, a write can end with a `TIMEOUT` whose outcome is unknown.
   - What to do: move every limit you set, on the role, on the database or in the connection string, to `opt.queryTimeoutMs`, and remove `statement_timeout` from the connection string.
   - Behind PgBouncer: add `statement_timeout` to its `ignore_startup_parameters`, otherwise it refuses the connection. PgBouncer then ignores the parameter, so the server has no limit from this package: set the same limit with `ALTER ROLE` or `ALTER DATABASE`, otherwise every write that takes too long ends with a `TIMEOUT` whose outcome is unknown. This is taken from the documentation of PgBouncer and not tested with a real one.
3. **`delAll`, `createTable` and `select` reject an error object instead of a string.**
   - Before: `delAll` and `createTable` rejected the message of a database error as a string, and `select` rejected the string `can not select by find`.
   - Now: `delAll` and `createTable` reject the `DatabaseError` of `pg`, like the other functions, and `select` rejects an `Error` with the message `can not select by find`. The message argument of the `error` event is still a string.
   - What to do: read `err.message` and `err.code` (for example `42P07`, the table already exists) instead of comparing the rejected value with a string.
4. **When an operation fails and closing its connection fails too, you get the error of the operation.**
   - Before: the error of the close replaced it, and no `error` event was emitted.
   - Now: the call rejects with its own error and emits one `error` event. The failure of the close goes to the diagnostic output (`client end failed`).
   - What to do: remove any special handling of errors of the close.
5. **`select` and `selectByPk` no longer reject when only closing the connection failed.**
   - Before: the rows that had already been received were thrown away and the call rejected.
   - Now: the call resolves the rows, and the failure goes to the diagnostic output.
   - What to do: use `opt.funLog` if you want to watch for failures of the close.
6. **A driver that cannot be constructed (for example a URL that cannot be parsed) also emits an `error` event.**
   - Before: the call rejected without an event.
   - Now: it rejects with the same error and emits one `error` event, like a failed connection.
   - What to do: adjust code that counts `error` events.
7. **An error without a message is reported as `unknown error`, and the `err` of a row is always a non-empty string.**
   - Before: the text was `Error`, `AggregateError`, an empty string, a number or missing, depending on what was thrown.
   - Now: the `error` event and the `err` of a row carry `unknown error`. The rejected value is still the original error with its `code`. An `AggregateError` without a message of its own carries the messages of its `errors`, for example `connect ECONNREFUSED ::1:5432; connect ECONNREFUSED 127.0.0.1:5432` when `localhost` refuses the connection (`code` `ECONNREFUSED`).
   - What to do: adjust code that compares those texts; prefer `err.code`.
8. **Only `false` turns off `option.autoInsert` of `save`.**
   - Before: `null`, `0`, `''` and `NaN` turned it off as well, so a missing row was not inserted while the result said `ok: 1`.
   - Now: every value other than `false` means the default, `true`.
   - What to do: pass `false` explicitly when missing rows must not be inserted.
9. **The result given to `change` listeners is a copy.**
   - Before: it was the object that the call resolves with, so a listener could change the return value.
   - Now: changing it has no effect outside the listener.
   - What to do: change the result where you call the function, not in the listener.
10. **A value whose `toPostgres` throws `undefined`, `null` or `''` is a failure.**
    - Before: the driver took it for success, so `save` reported `ok: 1` for a row that was never sent.
    - Now: `save` reports `ok: 0` with `query returned no result`; `insert` and `insertBulk` reject with that message and write nothing.
    - What to do: correct the `toPostgres` of that value.
11. **More control characters are replaced in the message of an invalid `order`.**
    - Before: C1 controls, direction marks, line separators and zero-width characters were printed as they are.
    - Now: they are shown as `?`, as in the message of an invalid `find`.
    - What to do: nothing.

When the server refuses the connection (a refused login, an unsupported login method or TLS), the connection is now cut before the call rejects; the error is the same as before. (A server that does not answer is covered by item 1.) Until now the connection stayed open for as long as the server left it open, and it kept the process from ending.

With `opt.useCache`, a `select` that was in progress while another call of the same instance completed a write no longer leaves the old rows in the cache, and a read inside the event of a row of `save` or `del` sees the rows processed so far.

## Timeouts, retries and concurrent calls
Every operation opens one connection of its own and closes it before it settles, so the number of operations in progress is the number of connections. There is no pool: limit the number of simultaneous operations yourself and keep it below `max_connections` of the server.

| Limit | Option | When it is reached |
|---|---|---|
| connecting, login included | `opt.connectTimeoutMs`, default `30000` | rejects `connection timeout`, `code` `TIMEOUT` |
| one statement, enforced by PostgreSQL (`statement_timeout`) | `opt.queryTimeoutMs`, default `300000` | the server cancels the statement: `DatabaseError`, `code` `57014` |
| one statement, when the cancellation does not arrive either | 5 seconds more than `opt.queryTimeoutMs` | the connection is cut: `query timeout`, or `commit timeout` for `COMMIT`, `code` `TIMEOUT` |
| closing the connection | 5 seconds, fixed | the result does not change; one `client end failed` diagnostic |

- An option takes a whole number of milliseconds from `1` to `2147483647` (a numeric string is accepted). Any other value, `0`, `null` and `Infinity` included, means the default; it does not mean "no limit".
- Set the limit of a statement only with `opt.queryTimeoutMs`. A `statement_timeout` in the connection string replaces the limit of the server but not the one of this package, which still stops waiting 5 seconds after `opt.queryTimeoutMs`. When the two differ, a write can end with `TIMEOUT` instead of `57014`, and its outcome is unknown.
- The limit is per statement, not per call: `save` and `del` of many rows can take the sum of their statements.
- `57014` is the usual one: the server works, and the statement was slow or waited for a lock. That statement did not take effect. An administrator who cancels a statement (`pg_cancel_backend`) causes the same code. Code that checks only `TIMEOUT` misses it.
- `TIMEOUT` means that this package stopped waiting. For a write, the server may or may not have done the work.
- After a timeout nothing more is sent on that connection, and the rest of the call does not wait again.
- When connecting fails, for whatever reason, this package cuts the connection before the call rejects, so no open connection is left behind.
- `save` and `del` report the failure of one row in `err` as text only, without the `code`: `canceling statement due to statement timeout` for `57014` (in the language of the server), `query timeout` for `TIMEOUT`.

What a failed call leaves behind, and whether it can be sent again ("interrupted" means that the connection broke):

| Function | What failed | The data | What you get | Send it again? |
|---|---|---|---|---|
| all | constructing the driver, connecting (refused or no answer) | unchanged | rejects | yes |
| `insert`, `insertBulk` | `BEGIN` or an `INSERT`: refused, interrupted, `57014` or no answer | unchanged, the transaction is rolled back | rejects with that error, or `query timeout` | yes; for a constraint error correct the data first |
| `insert` | `COMMIT`: interrupted or no answer | **unknown**: all rows or none | rejects with the error of the connection, or `commit timeout` | yes, nothing is written twice; but `nInserted` can then be `0`, so do not use it to tell which rows are new |
| `insertBulk` | `COMMIT`: interrupted or no answer | **unknown**: all rows or none | as above | read the table first; if the rows are there, sending them again rejects with a key conflict |
| `save` | the read before the write of row k: refused, interrupted or no answer | the rows before k are written, row k and the later ones are not | the whole call rejects | yes; the rows already written are the same and are not written again |
| `save` | the write of row k: refused or `57014` | row k is not written, the other rows are processed | row k is `ok: 0` with `err` | yes, only that row |
| `save` | the write of row k: interrupted or no answer | row k is **unknown**, the rows before it are written, the later ones are not | last row: `ok: 0` with `err`; otherwise the whole call rejects | yes; it overwrites what others wrote to the same columns in the meantime |
| `del` | row k: refused or `57014` | row k is not deleted, the other rows are processed | row k is `ok: 0` with `err` | yes |
| `del` | row k: interrupted or no answer | row k is **unknown**, the later rows are not deleted | row k and every later row are `ok: 0` with `err` | yes, deleting twice does no harm |
| `delAll` | refused or `57014` | nothing deleted | rejects | yes |
| `delAll` | interrupted or no answer | **unknown**: every matching row or none | rejects | check first: rows added since then that match are deleted too |
| `createTable` | refused | not created | rejects | depends on the reason; `42P07` means that the table exists |
| `createTable` | interrupted or no answer | **unknown** | rejects | yes; if it was created you get `42P07` |
| all writes | closing the connection, after the work was done | written | resolves as usual | not needed |

What happens when several callers work on the same rows:

| Calls | Result |
|---|---|
| two `insert` with the same primary key | exactly one of them reports `nInserted: 1`, also across processes |
| `insert` and `insertBulk` with the same primary key | `insertBulk` rejects as a whole, or `insert` skips the row |
| `insert` with a new primary key and a value that another unique column already has | rejects `23505`, nothing is written; only an existing **primary key** is skipped |
| two batches that insert overlapping keys in opposite orders | one of them can reject with `40P01` (deadlock) and is rolled back; send it again |
| two `save` of the same row, different columns | both changes are kept, because only the given columns are written |
| two `save` of the same row, the same column | the later one wins. The package does not detect that a row changed since you read it; compare a version column yourself if you need that |
| `save` while another caller deletes the row | the row is inserted again with the given columns only; with `{ autoInsert: false }` nothing is written and the result is `n: 0` |
| `delAll` while another caller inserts a matching row | the new row can remain: the statement sees the table as it was when it started |
| `select` with `useCache` while the same instance completes a write | later reads return the new rows. Writes of other instances, other processes or other programs are not noticed |
| a write that ended with `TIMEOUT` and that the server completes later, with `useCache` | the old rows can stay in the cache until the next write of that instance |

## The cache of `select` (`useCache`)
With `useCache: true` an instance keeps the result of `select` for each different pair of `find` and `order` and returns a copy of it when the same pair is asked again. Every write through the same instance clears the cache. Writes of other instances, other processes and other programs are not noticed, so use it only when a single instance writes. An instance keeps at most 100 results; when there are more, the one that was stored first is dropped and is read from the database the next time.

## Condition (`find`) whitelist and `order`
`select(find, order)` and `delAll(find)` take a MongoDB-style condition object and translate it to SQL: the checked copy is lowered to a dialect-neutral intermediate representation (`lowerFind` of wsemi, a shared layer with no imports) and the statement is built by [knex](https://knexjs.org), which is used **only to build SQL text** (no connection pool; connections, transactions, error objects and the extended query protocol stay with `pg`). The built statement is then verified token by token against the condition before it is sent, which ties the package to the text format knex produces: **`knex` is pinned to an exact version (`3.3.0`, no `^`)** so that an install never picks up a newer minor whose output format differs (every `select`/`delAll` would be rejected by the statement check). Before raising the pinned version run `unit-sqlbuild` and `node test/tools/pollutionSweep.mjs --all --protos --symbols`, and regenerate the contract assets (`test/tools/ir-snapshots.json`) if they change. Requires PostgreSQL 12 or later (tested on 17) and a UTF8 server encoding. `find` follows the **w-orm series condition whitelist**: its shape is checked by `cvOrmFind` of [wsemi](https://github.com/yuda-lyu/wsemi) (one shared implementation for the whole series) and only the checked fresh copy is used afterwards, then the PostgreSQL-specific limits and translations are applied. The check is the same for both functions, so a `find` that selects rows is the `find` that deletes them. **Anything outside the whitelist is rejected** with an `Error` (`invalid find: <reason> at [<path>]`) before a connection is made or any statement is sent, one `error` event is emitted, and no row is touched. Nothing is silently ignored.

| Level | Supported |
|---|---|
| top level | omitted, `undefined` or `{}` = all rows; anything else must be a condition object |
| equality | `{ col: value }` (several columns are ANDed); `null` is `is null` |
| column operators | `$eq` `$ne` `$gt` `$gte` `$lt` `$lte` (scalar value; `$eq`/`$ne` also accept `null`), `$in` `$nin` (array of scalars; `$in: []` matches nothing, `$nin: []` is rejected) |
| document | `$and`, `$or` (non-empty arrays of non-empty conditions, at most 1000 items) |
| scalar | string (no NUL, no lone surrogate), finite number, boolean, valid `Date` |
| column name | identifier (`[letters_][letters digits _]*`, Unicode letters allowed), at most 63 bytes counted as UTF-8 (PostgreSQL limit), not `__proto__`, not a system column name (`ctid`, `tableoid`, `xmin`, `xmax`, `cmin`, `cmax`); `Infinity` and `oid` are ordinary names |
| limits | nesting depth 32, `$in`/`$nin` 10000 items, 100000 nodes, 65535 bound parameters |

```alias
await wo.select({ $and: [{ value: { $gt: 123 } }, { name: { $in: ['peter', 'kettle'] } }] })
await wo.select({ name: { $eq: 'peter' }, ok: { $ne: true } }, { time: 'desc' })
await wo.delAll({ name: 'peter' }) //delAll() or delAll({}) deletes all rows, use delAll with care
```

Rejected, among others: `$not`, `$nor`, `$regex`, `$options`, `$exists`, `$like`, `$ilike`, `$null`, `$notNull`, `$equals`, `$custom`, `$where`, `$expr`, sub-queries, column-level `$and`/`$or`, JSON path keys (`js->>k`) and cast keys (`v::text`), `undefined` anywhere (drop the key instead), `null` inside `$in`/`$nin` or as the value of `$gt` `$gte` `$lt` `$lte`, `bigint`, `Buffer`, `NaN`, `Infinity`, an invalid `Date`, `RegExp`, `Map`, class instances, functions, symbol keys, getters, empty `$and`/`$or`/`$nin`/operator objects, `{}` inside `$and`/`$or`, nested non-operator keys, and column names with quotes, dots, spaces or hyphens.

- Comparison follows SQL three-valued logic: `$ne` and `$nin` (boolean `$ne` included) do not match rows whose column is `NULL`; the MongoDB-style backends of the series do. Spellings that give the same rows on every backend: exclude NULL `{ $and: [{ f: { $ne: null } }, { f: { $ne: x } }] }`, include NULL `{ $or: [{ f: null }, { f: { $ne: x } }] }`. `{ $in: [] }` matches nothing. There is no `$regex` and no `LIKE`: filter the rows in memory after `select` when needed.
- Every string value is a bound-parameter literal. A string that starts and ends with `$` (for example `'$name$'`) has **no special meaning** any more: it is an ordinary literal for equality, `$eq`, `$ne`, `$gt` `$gte` `$lt` `$lte`, `$in` and `$nin`, and as a primary-key value (the column-reference meaning belonged to the former SQL builder). The table name has no influence on `$nin`.
- The existence of a column is checked by PostgreSQL, not by the validator. Column names are written unqualified and the table gets a fixed alias (`"$t"`; `$` cannot be part of a valid column name), so a misspelled column is reported by PostgreSQL as a missing column (`42703`, nothing is deleted by `delAll`) in every condition that references the column (the one exception is `{ column: { $in: [] } }`, an always-false condition written as `false` that does not reference the column at all, so it matches nothing without an error) even when it happens to be a function name (`concat`, `to_json`, ...) or equals the table name. (The previous version wrote `"table"."column"`, which PostgreSQL resolves as the function call `name("table")` when the column is missing, so `{ concat: { $ne: 'x' } }` matched every row.) The six system column names (`ctid`, `tableoid`, `xmin`, `xmax`, `cmin`, `cmax`) exist on every table (partitioned and inherited ones included; views have none) and PostgreSQL never allows a user column with such a name when creating a table, so they are rejected with `invalid find` / `invalid order` / `invalid data`. Known limits: a view output column named like a system column is rejected too (the check is on the name used in the condition, not on the relation kind); the 63-byte limit is counted as UTF-8, so the server encoding must be UTF8 (with another encoding a long multi-byte name can be cut by the server to the name of another column); PostgreSQL 12 or later (`oid` is a system column before 12).
- `order` is an object of `column: 'asc' | 'desc'` (optionally followed by `nulls first|last`); strings, arrays, `1`/`-1` and anything else are rejected. The keys follow the same grammar as `find` columns (identifiers only); the JSON path keys (`js->>k`, `js->k`, `js#>k`) and cast keys (`v::text`) that earlier versions accepted in `order` are rejected (`invalid order`).
- `order` must be a plain object: its prototype is `Object.prototype` or `null`, including the `Object.prototype` of another realm (a `vm` context, an iframe). The judgment is wsemi `isPlainObj`, which looks at the prototype only and never reads `Symbol.toStringTag`; the keys and directions are then read from the own property descriptors, so no getter and no `get` trap of `order` is called. See [Breaking changes (`order` judged by its prototype)](#breaking-changes-order-judged-by-its-prototype).
- The top-level `find` must be omitted (`undefined`) or a plain object; both `undefined` and `{}` mean all rows. Any other top-level value (`null`, an array including `[]` and `[{...}]`, a string, a number, a boolean, a function, `Date`, `RegExp`, `Map`, `Set`, a class instance, `new Proxy({}, {})`, ...) is rejected as a whole and is never treated as `{}`, so `delAll(null)` and `delAll([])` delete nothing. (Breaking change: they used to delete all rows.)
- `delAll(find)` deletes every row when `find` is omitted, `undefined` or `{}`; give a condition to delete part of the table, and prefer `select(find)` first to check what a condition matches. A value that is not a condition object, or anything outside the whitelist, is rejected and nothing is deleted.
- A primary-key value is valid only if it is a non-empty string, a number (any number but `NaN`; `±Infinity` is accepted because a FLOAT8 key can hold it, unlike a value inside `find`, where only finite numbers are accepted), a boolean or a plain valid `Date` (also one made in another context, such as a Node `vm`). A string that contains NUL or a lone surrogate (UTF-8 would turn it into U+FFFD and match another row), a wrapper object (`Object(5)`), an invalid `Date` and a `Date` that carries own properties or a subclass are invalid: `selectByPk` returns `null`, `del` reports `ok: 0` for that record, and `insert`/`insertBulk`/`save` reject the whole batch before writing (a string that contains a lone surrogate or NUL is the exception for `save`: only that record fails, see *Well-formed strings* below).
- The primary key of a record is read only from its own enumerable properties. A key that exists only on the prototype (a class getter, `Object.create({ time: 1 })`, a polluted `Object.prototype.time`) counts as a missing key: `del` reports `ok: 0` for that record, and `insert`/`insertBulk`/`save` reject the whole batch before writing. (Breaking change: they used to read the inherited value and act on the row it points to.)
- `opt.pk` must be a plain identifier (letters including non-ASCII ones, digits, underscore, not starting with a digit, at most 63 bytes); `WOrmPostgresql(opt)` throws `invalid opt.pk` otherwise (this includes names with `$`, which used to work, and the system column names `ctid`, `tableoid`, `xmin`, `xmax`, `cmin`, `cmax`).
- Every statement (select, delete, insert, update and `createTable`) is sent with the extended query protocol and a null-prototype query config, so a statement can never be stacked behind another one and a polluted `Object.prototype` cannot change how `pg` runs a query (the query config). The *connection* parameters are read by `pg` itself from a plain object (`options`, `host`, `ssl`, ... may be inherited from a polluted `Object.prototype`, for example `options: '-c search_path=other'`); that is outside what this package can guard, as before. Column, primary-key and table names that are put into SQL text are always double-quoted, so they are case-sensitive and must match the column exactly.
- `createTable(cl, pk, sample)` checks the table name, `pk` and every key of the sample object before sending anything: keys and `pk` must be plain identifiers (as for `find`; `$`, spaces, quotes, dots, over 63 bytes and the system column names are rejected), the sample must have at least one own key and must contain `pk` (otherwise `invalid createTable: the primary key must be a key of the sample`), and a table name must be a plain name (letters, digits, `_`, `$`, up to 63 bytes), a schema-qualified name (`schema.table`) or a fully double-quoted name, each part at most 63 bytes without its quotes; anything else (including DDL fragments such as `IF NOT EXISTS t`) is rejected with `invalid createTable: ...`. Column names are created case-sensitively (`{ userName: 'x' }` creates `"userName"`, which is what `insert`/`save`/`select` use; it used to be folded to `username`, so give the sample lowercase keys if your data uses lowercase keys, and write `{ userName: 'x' }` instead of `{ '"userName"': 'x' }`). A fully double-quoted table name (for example `'"Po_Q"'`) works as `opt.cl` for every function; the table name is a trusted setting (it is not validated except by `createTable`, and by the well-formed check of `opt.cl` at construction) and a name that contains a double quote is put into the SQL text as is.
- A data key that contains a lone surrogate (whatever its value, `undefined` included) is refused by the shared well-formed check (`invalid data: string contains lone surrogate at [data[k].<invalid key>]`, see below); `insert`/`insertBulk` reject a data key (with a value other than `undefined`) that contains NUL with `invalid data key: contains NUL at [data[k].<invalid key>]`, and one longer than 63 bytes, which PostgreSQL would cut and could write to another column, with `invalid data key: column name is too long (> 63 bytes) at [data[k].<invalid key>]`, before the connection is made; for `save` that record fails with `ok: 0` and the same message. In `save` (with `autoInsert: true`) a key whose value is `undefined` is ignored and the stored column is kept, the same as with `autoInsert: false`.
- A field whose value is `undefined` is not given: a new row gets the default of the column or `NULL`, and `save` keeps the stored value. Inside a JSON column an `undefined` key is left out and an `undefined` array element is stored as `null`.
- `save` replaces a given column as a whole; it does not merge into the content of a JSON or array column. `nModified` is `0` when the given columns would be stored exactly as they already are.
- In `save`, an object or an array given to a `JSON` or `JSONB` column is turned into text once with `JSON.stringify` (a `toJSON` method is called once), and that text is both compared with the stored content and sent. For `JSONB` the order of the keys does not matter. A `JSON` column keeps the order, so the same content in another order is a change and is written. White space, and the way a number is written (`1.0` or `1`), are not a change in either.
- Rows of one `save` with the same primary key are applied in the order given and the last one wins; a column that a later row does not give keeps what an earlier row wrote.
- The rows of a batch are the elements of the array: `[{}]` is one row without a primary key and is refused, while `[]` and a lone `{}` are no data. When an element is not an object (`null`, a number, a string, an array, a function, or a built-in value such as a `Date`, a `Map`, a `URL` or a `Blob`, also with fields added to it), `insert`, `insertBulk` and `save` reject the whole call with `invalid data[<k>]: must be an object` before any connection is made; `del` gives `ok: 0` for that element. An array whose only element is `null`, `undefined`, `''`, `NaN` or `[]` is no data.
- Whether `data` is an array depends only on `Array.isArray`. A class instance, and an object with a custom `Symbol.toStringTag`, is one row when it has own enumerable fields. Only these fields are stored: an accessor on the prototype is not called, and the value that was checked is the value that is stored.
- A `Buffer`, a typed array, a `DataView`, an `ArrayBuffer` or a `SharedArrayBuffer` in a field is sent as exactly the bytes it shows, for a `BYTEA` column, and is read back as a `Buffer`. In a `TEXT`, `VARCHAR` or `CHAR` column the bytes are stored as the UTF-8 text they hold, and PostgreSQL refuses bytes that are not such text or contain a zero byte; a `UUID` column takes the 16 bytes of the id. In a number, date, time or boolean column they are an error. A `Blob` (also a `File`) of the running environment is an error, because its content can only be read asynchronously; a `Blob` of another implementation, such as jsdom, is treated as a plain object. The message names the row and the column: `invalid data: bytes can not be stored at [data[1].price]`. Bytes inside an object or an array are not converted: they are stored as what `JSON.stringify` gives (`{"type":"Buffer","data":[...]}` for a `Buffer`, index keys for a typed array, `{}` for an `ArrayBuffer` or a `Blob`), so encode them yourself, for example as base64.
- An array is stored as JSON in a `JSON` or `JSONB` column, is an error in a `BYTEA` column, and is sent as a PostgreSQL array to a column of any other type. To tell the columns apart, `insert` and `insertBulk` read the column types with one more statement, only when a field of a row holds an array or bytes; `save` reads them together with the stored row. That statement needs the `SELECT` privilege on the table. Do not change the type of a column while rows are written: the values are judged by the type that was read.
- An object with its own `toPostgres` method is the way of `pg` to send a value of your own: what the method returns is sent as is, and none of the checks above looks at it.
- Every function uses what was given at the moment of the call: data, conditions, `order`, primary keys and options. You may change or reuse the objects right after the call, also a `Buffer` or a typed array, without waiting for it to finish. (Up to version 1.0.110 the bundled file could store the changed bytes.)
- The rows that `save` and `del` hand to the `error` and `change` events while they work are copies. A listener may change them, also the content of a `Buffer`, without changing what is stored.
- Object values written by `insert`, `insertBulk` and `save` are stored as JSON (a value such as `{ type: 'Point', coordinates: [1, 2] }` is stored as is). `save(data, { autoInsert: false })` updates with bound parameters, and its data keys must be plain column names.

## `createTable` column types (inferred from the sample value)
The type of each column comes from the JavaScript value of the sample (the first element when the sample is an array). The type is always one of a fixed set (the sample never reaches the SQL text):

| Sample value | Column type |
|---|---|
| number, an integer in the int32 range (`-2147483648` ... `2147483647`) | `INTEGER` |
| number, an integer outside int32 and inside the int64 range (`-2^63` < value < `2^63`) | `BIGINT` |
| number, an integer at or beyond `2^63` (or at or below `-2^63`: the decimal text of the number `-2^63` is `-9223372036854776000`, which PostgreSQL rejects for a `BIGINT`), `Infinity`, `-Infinity`, `NaN`, any non-integer | `DOUBLE PRECISION` |
| boolean | `BOOLEAN` |
| a real `Date` (judged by its internal slot: a subclass, a `Date` with own properties, a `null`-prototype `Date` and a `Date` of another realm are real dates; a `Proxy` around a `Date` is not; none of its methods is called) | `TIMESTAMPTZ` |
| an invalid `Date` (`new Date(NaN)`) | `createTable` rejects with `invalid createTable: invalid date value at [<column index>]` before any statement is sent |
| string `YYYY-MM-DDTHH:mm:ss`, with optional fraction and optional trailing `Z`, that is a moment which exists (`2026-02-30T10:00:00Z` and a year `0000` do not) | `TIMESTAMPTZ` |
| any other string (an offset such as `+08:00`, a date only, a numeric string such as `'12'`, a moment that does not exist) | `TEXT` |
| `null` | `TEXT` |
| an object, an array, `undefined`, any other value | `JSONB` |

- A column of type `BIGINT` is read back as a **string** (`'9007199254740993'`): the driver (`pg`) returns `int8` as a string because a JavaScript number cannot hold every 64-bit integer. Convert it yourself (`BigInt(value)`, or `Number(value)` when it is known to be inside the safe integer range). `INTEGER` and `DOUBLE PRECISION` are read back as numbers, `TIMESTAMPTZ` as a `Date`.
- `createTable` only builds a new table from a sample: when the table already exists it rejects and the structure of the existing table is not changed (a change of structure is out of scope, see above).

## `insert` with `returnList: true`: the per-input result is decided by the database
`insert(data, { returnList: true })` resolves with one `{ n: 1, nInserted: 0 | 1, ok: 1 }` per input, in input order. `nInserted: 1` means that **this call inserted a row for that input**; `0` means that the input did not insert a row (the key already existed, or an earlier input of the same call with the same key, written the same way or in another way, inserted it first). Which inputs point to the same row is decided by PostgreSQL according to the type of the key column (a `TIMESTAMPTZ` key given as `2025-01-01T09:00:00+09:00` and as `2025-01-01T00:00:00Z`, a `UUID` in upper case and in lower case, a `BIGINT` key `'01'` and `1`, a `NUMERIC` key `'1.50'` and `1.5`, ...), never by a conversion done in JavaScript:

1. Each batch of inputs (a batch holds at most 65535 bound parameters) is sent as the same `INSERT ... ON CONFLICT (pk) DO NOTHING` as with `returnList: false`, with no `RETURNING`. When the number of rows it inserted equals the number of inputs of the batch, every input inserted a row; when it is `0`, none did. These cases send **no further statement**: the statements are byte for byte those of `returnList: false`.
2. If a batch inserted some but not all of its inputs, the count cannot say which ones. The call then sends `ROLLBACK` (the batches after the mixed one are not sent), opens a new transaction and sends **one single-row `INSERT ... ON CONFLICT (pk) DO NOTHING` per input, in input order**. The row count of each statement (`1` inserted, `0` skipped) is the result of that input and `COMMIT` is sent only when every statement succeeded. The result and `nInserted` therefore come from the transaction that was committed, and they equal what PostgreSQL decides when the inputs are inserted one by one, for any key type and any table (type modifiers such as `NUMERIC(4,1)` or `TIMESTAMPTZ(0)` that change the stored value, a `DOUBLE PRECISION` key with `extra_float_digits = 0`, a `BEFORE INSERT` trigger that rewrites the key, ...).
3. Every failing step (a statement that PostgreSQL rejects, a row count that is not a whole number between `0` and the number of inputs of the statement) happens before `COMMIT`: the call sends `ROLLBACK` and rejects (the driver error as it is, or `invalid insert: can not match the inserted rows to the input`, a fixed message that does not repeat any input) and **nothing is written**, with one `error` event as for any other failure. After a successful `COMMIT` nothing else can throw (only the connection is closed, see below).

What a mixed call costs (a call that is not mixed costs nothing more than `returnList: false`):

- The number of statements is the number of inputs plus the transaction control statements plus the batches of the first transaction (up to and including the mixed one), instead of one statement per batch. A large input that is usually mixed is slower with `returnList: true` than with `returnList: false`.
- Row level triggers (`BEFORE`/`AFTER ... FOR EACH ROW`) of the first transaction already ran before the `ROLLBACK` and run again in the second one; their side effects outside the transaction (a notification sent by a function, a call to another system) happen twice, and a sequence consumed by `nextval` is not given back. Make such side effects idempotent, or use `returnList: false`.
- Statement level triggers fire once per statement, so a mixed call fires them once per input (plus once per first-transaction batch) instead of once per batch.
- The second transaction starts after the first one was rolled back; another connection can change the table in between, and the result is that of the second transaction (the one that was committed), not of the first count.

`returnList: false` (the default) sends the same statements as before and returns `{ n, nInserted, ok }` for the whole call. With `returnList: true`, one row that has more than 65535 valued keys (more than the protocol allows as bound parameters of one statement; a table has at most 1600 columns anyway) is rejected before the batch that contains it is sent (the batches sent before it are rolled back with the transaction, nothing is written), with `invalid insert: too many columns`. Two transactions that insert overlapping keys in opposite orders can deadlock, as with any multi-row insert in PostgreSQL; the whole call then rejects and nothing is written.

Closing the connection after the database has committed (or after a single statement that is not part of a transaction has succeeded) does not reject; see [Breaking changes (no reject after the database has committed)](#breaking-changes-no-reject-after-the-database-has-committed).

## Well-formed strings (w-orm series rule)
PostgreSQL stores text as UTF-8, and a lone surrogate (half of a UTF-16 surrogate pair, `s.isWellFormed() === false`) cannot be encoded: `pg` sends it as `U+FFFD`. Before this rule two different primary keys (`'a\ud800'` and `'a�'`) were the same key (`del` removed the other row, `save` overwrote it), a value was read back different from the written one, two data keys of one record could become one column, and a table name with a lone surrogate silently addressed another table (`cl: 't\ud800'` selected, and `delAll()` emptied, the table named `'t�'`). Now the check is made on a copy of the argument, before any connection is made or any statement is sent (`createTable` validates its table name, `pk` and sample keys the same way, before it connects), by the shared functions `chkOrmStr` and `chkOrmData` of [wsemi](https://github.com/yuda-lyu/wsemi) (the same rule in every `w-orm-*` package; `U+FFFD` itself and well-formed pairs such as emoji are accepted as before):

| Where | Rule | Result |
|---|---|---|
| primary key value (`id` argument and the pk column of the data) | a string must not contain a lone surrogate or NUL (empty strings and the other invalid kinds are unchanged) | `insert`/`insertBulk`: the whole batch is rejected, nothing is written, one `error` event; `save`/`del`: that record is `{ ok: 0, err }`, the other records are processed as usual (`save` used to reject the whole batch); `selectByPk`: `null` |
| strings and keys in the written data, including nested objects and array elements (also `Map`/`Set`, `Error` and `RegExp` text, function source, `Symbol` description and inherited enumerable properties, as walked by `chkOrmData`) | no lone surrogate (a NUL inside a value is not part of this check; PostgreSQL itself refuses it) | `insert`/`insertBulk`: whole batch rejected; `save`: that record `{ ok: 0, err }` |
| `opt.url`, `opt.db`, `opt.cl` | a non-empty string without a lone surrogate and without a NUL (`undefined` and `null` mean "not given"); `opt.url` with a scheme such as `postgresql://` and without a path after the host; `opt.db`, and the schema and the table in `opt.cl`, at most 63 bytes each | `WOrmPostgresql(opt)` throws `Error('invalid opt.<name>: <reason>')` |

- The messages use fixed words and never repeat the value: `invalid id: string contains lone surrogate at [data[<k>].<pk>]` (`string contains NUL` for NUL), `invalid data: string contains lone surrogate at [data[<k>].<path>]` (a key that is not well-formed is shown as `<invalid key>`), `invalid opt.cl: string contains lone surrogate`; `<k>` is the index of the record in the call (`0` for a single object). The other invalid primary keys use the same shape with the reasons `primary key is missing`, `string is empty` and `unsupported primary key value` (the old messages `invalid data[k].time[<value>]` and `invalid time[<value>]` repeated the value).
- For a batch, the smallest index among the problems that reject the whole batch decides its message (a missing primary key, a data key that is not a plain column name with `autoInsert: false`, and for `insert`/`insertBulk` every problem); the per-record failures of `save`/`del` do not take part in that decision. Within one record the primary key is checked before the data, and key names before values.
- The package has no `autoGenPk` option (a primary key is never generated), so the check does not depend on any setting. Every call first takes a deep copy of its argument (own getters are read once there, and later changes to the caller's objects do not matter). The copy does not call the accessors of its prototype, so the walk of `chkOrmData` runs no code of yours, and the copy that was checked is the one that is written; `error`/`change` listeners of `save` receive an independent snapshot of the record as written, never the record that is still waiting to be written, and the primary-key values of `save`/`del` are snapshotted when they are checked (a `Date` is rebuilt), so a listener cannot change what a later record writes or deletes.
- `save` and `del` need no connection when every record of the call has already failed the check: the per-record results and the `error` events are returned even if the database is unreachable. A batch with at least one record to process still rejects as a whole when the connection fails.
- Over-strict by design: the walk of `chkOrmData` (one rule for the whole series) also visits the enumerable data properties that a record inherits, which this package never writes (it writes only own enumerable keys), so such a property that holds a lone surrogate rejects the record although nothing of it would be stored.
- The column-name grammar error of `find`, `order` and `save(…, { autoInsert: false })` (`unsupported column name [<name>]`) still shows the offending name, cleaned and shortened as before; a name that contains a lone surrogate is not shown at all for `save` (it is reported as `<invalid key>` above). A failed record of `save` has `n: 1` (the shape of every failed record of `save`), a failed record of `del` has `n: 0`.
- Not covered: the text produced by `toJSON` or a custom serializer is not checked; a `String` wrapper object is not unwrapped (the judging functions of `wsemi` accept primitive values only, so as `opt.url`, `opt.db` or `opt.cl` a wrapper is an error, like `5`, `{}` or `''`: the constructor throws `invalid opt.<name>: must be a non-empty string`).
- **Existing data is not migrated.** Rows written before this rule with a lone surrogate were already stored with `U+FFFD` instead (the original text cannot be recovered), so there is nothing ill-formed in the table; the rows to look at are those that now contain `U+FFFD`; for top-level text columns: `(await wo.select()).filter(r => Object.values(r).some(v => typeof v === 'string' && v.includes('\ufffd')))` (text inside a JSONB column needs a recursive walk of the parsed value). A row whose primary key contains `U+FFFD` can be addressed with that (well-formed) key: `await wo.del({ id: '\ufffd' })`; when you cannot tell which row it was, clear it by another column (`delAll({ name: 'x' })`) or the whole table (`delAll()`). To find tables that earlier versions addressed by mistake, look for table names containing `U+FFFD` (`select relname from pg_class where relname like '%' || chr(65533) || '%'`).

**Breaking changes of the well-formed strings rule** (each item also says what the previous version did):
1. A lone surrogate in a written string value or key (also nested, also in array elements): the whole `insert`/`insertBulk` is rejected, `save` fails that record. Before: stored as `U+FFFD` (TEXT) or a database error (JSONB).
2. `opt.url`, `opt.db`, `opt.cl` with a lone surrogate or NUL: the constructor throws. Before: constructed, and `cl` could address another table.
3. `save` with a primary key string that contains a lone surrogate (or NUL): that record is `{ ok: 0, err }`, the rest are saved. Before: the whole batch was rejected.
4. The messages of invalid primary keys are fixed words and do not repeat the value: `invalid id: <reason> at [data[k].<pk>]`. Before: `invalid data[k].<pk>[<value>]` (insert, insertBulk, save) and `invalid <pk>[<value>]` (del).
5. A data key that contains NUL, a failing `createTable` argument and a batch of `save`/`del` in which every record already failed are now decided before any connection is made (`save`/`del` return their per-record results even when the database cannot be reached).
6. `save` listeners (`error`, `change` with mode `insert`) receive an independent snapshot of the record. Requires wsemi 1.9.24 or later (`chkOrmStr`, `chkOrmData`).

## Breaking changes (series condition whitelist)
This version applies the w-orm series condition whitelist to `select(find)` and `delAll(find)`. The "Before" column is what the previous version (1.0.31) really did, checked by running it against PostgreSQL 17 (not taken from its documentation); "Now" is this version. Except for boolean `$ne` (still accepted, but its result set changed, see the row), every input in the table is rejected by the check described above, with `invalid find: <reason> at [<path>]`, before a connection is made or anything is sent to PostgreSQL.

| `find` | Before | Now | Instead |
|---|---|---|---|
| `{ name: { $like: 'a%' } }`, `$ilike` | matched with `LIKE`/`ILIKE` | rejected (`unsupported operator`) | `select()` then filter in memory |
| `{ tag: { $null: true } }`, `$null: false`, `$notNull: true`, `$notNull: false` | `is null` / `is not null` | rejected | `{ tag: null }`, `{ tag: { $ne: null } }` |
| `{ name: { $equals: 'aa' } }` | `=` | rejected | `{ name: { $eq: 'aa' } }` or `{ name: 'aa' }` |
| `{ name: { $not: 'aa' } }`, `{ value: { $not: { $gt: 5 } } }` | negation (rows with `NULL` not matched) | rejected | `$ne`, `$nin` or the opposite comparison (`$lte`) |
| `null` elements in `$in`/`$nin`: `{ tag: { $in: ['x', null] } }`, `$in: [null]`, `$nin: [null]` | `in (...) or is null`, `is null`, `is not null` | rejected (`null is not allowed here`) | `{ $or: [{ tag: 'x' }, { tag: null }] }`, `{ tag: null }`, `{ tag: { $ne: null } }` |
| `{ time: 3n }`, `{ time: { $in: [3n] } }` (bigint) | matched | rejected (`unsupported value type`) | `{ time: 3 }`, or a numeric string such as `{ time: '9007199254740993' }` (PostgreSQL converts it by the column type) |
| `{ bin: Buffer.from('ab') }` (bytea column) | matched | rejected | filter on another column, or in memory |
| JSON path keys `{ 'js->>k': '1' }`, `js->k`, `js->a->>b`, `js->>0` | matched jsonb content (`js->>0` indexed a jsonb array, and matched nothing for a jsonb object; `js#>>k` and `js#>k` always failed in PostgreSQL with `malformed array literal`) | rejected (`unsupported column name`) | `select()` then filter in memory, or a view / generated column |
| cast keys `{ 'value::text': '5' }`, `{ 'ts::date': { $gte: '2020-02-01' } }` | matched | rejected | compare with a value of the column type (PostgreSQL converts bound strings), or filter in memory |
| `{ $and: [{ name: 'aa' }, {}] }` | the `{}` element was ignored | rejected (`empty condition`) | remove the `{}` |
| `{ ok: { $ne: true } }`, `{ ok: { $ne: false } }` (boolean `$ne`) | `IS NOT TRUE` / `IS NOT FALSE`: **also matched rows with `NULL`** | SQL three-valued like every other type: rows with `NULL` are **not** matched | to keep the `NULL` rows: `{ $or: [{ ok: null }, { ok: false }] }` |
| `$and`/`$or` with more than 1000 items, `$in`/`$nin` with more than 10000 items (up to 65535 were accepted) | accepted | rejected (`array is too large`) | split the query |
| a `Map`/`Set` whose prototype was set to `null`/`Object.prototype`: at the top level, or as an `$or`/`$and` element or operator object when it carries own condition keys (e.g. `Object.assign(Object.setPrototypeOf(new Map(), null), { name: 'aa' })`); a top-level `new Proxy({}, {})` | treated as a condition, or (at the top level without own keys, and the empty Proxy) as "all rows": `delAll` deleted every row. An empty such object inside `$or`/`$and` was already rejected | rejected | pass `{}` or a plain object |

Added: `$eq`, and strings that start and end with `$` are now accepted as literals for equality, `$eq` and `$ne` (as elements of `$in`/`$nin` they already were). The text of the reasons in the error messages now comes from `cvOrmFind`; the prefix `invalid find: ` and the suffix ` at [<path>]` are unchanged, and database errors reach the caller as before (`delAll` rejected them as a string up to 1.0.108; later versions reject the error object).

## Breaking changes (knex SQL builder, column-name resolution)
[mongo-sql](https://github.com/goodybag/mongo-sql) (last release 2023) is replaced by [knex](https://knexjs.org) as the SQL builder (knex is a dependency; mongo-sql is not). Connections, transactions, `queryMode: 'extended'` and the error objects/messages of PostgreSQL are unchanged. The table lists every behaviour change found by running the same input table (13491 cells: column types x operators x values, function names, system columns, primary keys, table names, order keys, write paths, time zones) against the previous version (1.0.33) and this one on PostgreSQL 17; there was no other difference in the result sets (`select` hits and `delAll` deletions) of inputs accepted by both versions.

| Input | Before (1.0.33) | Now |
|---|---|---|
| a misspelled column that is a function name: `{ concat: { $ne: 'x' } }`, `to_json`, `to_jsonb`, `row_to_json`, `pg_typeof`, `quote_literal`, `num_nulls` ... | the function was applied to the whole row and the condition could match **every row** (`delAll` deleted all rows) | PostgreSQL reports the missing column (`42703`; `select` and `delAll` reject with the `pg` error; `delAll` rejected its message string up to 1.0.108), nothing is deleted |
| the system column names `ctid`, `tableoid`, `xmin`, `xmax`, `cmin`, `cmax` in `find`, `order`, `opt.pk`, `save(data, { autoInsert: false })` keys and `createTable` | resolved by PostgreSQL (the condition could match every row, or a type error) | rejected: `invalid find` / `invalid order` / `invalid data[k]` / `invalid createTable` / `invalid opt.pk`; a view output column with such a name is rejected too |
| `$..$` strings (start and end with `$`) with `$gt` `$gte` `$lt` `$lte` | rejected | an ordinary literal |
| `$..$` strings as **primary-key values** (`selectByPk`, `del`, `save`, `insert`, `insertBulk`) | invalid primary key (`null` / `ok: 0` / the batch was rejected) | an ordinary literal: it acts on the row whose key is that text. On a non-text key column it is a type error like any other mismatched string (`selectByPk` returns `null`, `del` reports `ok: 0`, `insert`/`insertBulk`/`save` reject with the PostgreSQL error; note that `save` writes record by record, so records before the failing one are already stored, as with any other mismatched key) |
| `$nin` / `$ne '$x$'` when the table name contains `$`, `+`, `(` ... | rejected | works |
| column name `Infinity` (in `find`, `order`, `opt.pk`, `createTable`; the data keys of `insert`/`save` were never rejected) | rejected | a valid name (PostgreSQL decides whether the column exists) |
| `order` keys with JSON paths (`js->k`, `js->>k`, `js#>k`, `js#>>k`) or casts (`v::text`) | `->`, `->>` and `::` worked, `#>` and `#>>` failed in PostgreSQL | rejected (`invalid order`): `order` keys are identifiers, the same as `find` columns |
| `opt.cl` fully double-quoted (`'"Po_Q"'`) | `select`, `selectByPk`, `save`, `del`, `delAll` failed with a syntax error | works |
| text of the PostgreSQL error for an unknown column | `column t.c does not exist` | `column "c" does not exist` (same `42703`) |

Other changes:
- **Fail-closed statement check.** Before a statement is sent, its token sequence and bound values are compared with the ones derived from the condition. If the built text is not exactly what the condition describes, `select`/`delAll` reject with `invalid find: internal statement check failed (statement check): ... at [find]` (`invalid order` when the difference is in the order clause) before a connection is made. This also covers knex reading inherited properties: when `Object.prototype` has been polluted with a name that knex reads (for example `limit`, `offset`, `join`, `having`, `order`, `where`, `distinct`, `union`, `returning`), the call is rejected instead of running a changed statement; the package never modifies global prototypes. The guarantee covers data-type pollution (properties that JSON can create, such as `{"__proto__": {"limit": 5}}` merged unsafely). Accessors, functions or `Symbol` keys installed by running code need code execution and are outside it, although the table name and the bound values are additionally kept independent of them (the table name is split without `String.prototype.split`; a `Date` value is handed to knex as a private copy, so a rewrite of that copy while knex reads it is detected as a value mismatch and rejected, and the verified values are copied again before they are sent). The check compares the statement with the condition as lowered; it is not a proof of the lowering itself, which is covered by the test suite.
- The primary-key functions (`selectByPk`, `del`) build their `where` the same way (unqualified column, fixed table alias); the hand-written `UPDATE` of `save(..., { autoInsert: false })` uses the same alias, with the quoted primary-key column in its `where`.
- Known limits: PostgreSQL 12 or later, UTF8 server encoding, views whose output columns are named like system columns are rejected; booleans are written as literals (`"b" IS TRUE`) for equality, `$ne` and the comparison operators but bound as parameters inside `$in`/`$nin` (so `{ s: { $in: [true] } }` on a text column can match `'true'` while `{ s: true }` is a type error), as before.

## Events (`change`, `error`)
| Event | Arguments | When |
|---|---|---|
| `change` | `mode`, `data`, `res` | the whole call of `insert`, `insertBulk`, `save`, `del` or `delAll` has succeeded, also when it changed no row: read the counts in `res`. `save` also emits it with the mode `insert` for every row it adds |
| `error` | `mode`, `data`, `err` | a call has failed, or one row of `save` or `del` has. `err` is a text |

- `data` is a copy of the rows you gave. It is `null` for `select`, `selectByPk` and `delAll` and for input that cannot be read, and the sample you gave for `createTable`. `res` is a copy of the result. A listener may change the copies without changing what is stored or what the call resolves with.
- Every listener receives the event. A listener that throws, or an `async` one whose promise rejects, affects neither the result of the call nor the other listeners, and never becomes an unhandled rejection; it gives one diagnostic line (see below). The call does not wait for `async` listeners.

## Diagnostic output (`logDetail`, `funLog`) and error values
The diagnostic output and the masking of credentials are implemented once, in `wsemi` (`getDiag`, `getDiagSecrets`, `maskDiagText`, `maskDiagCopy`, `maskDiagErr`, `getDiagBriefErr`; see their JSDoc for the exact rules). This package only declares what is secret (the connection string, the user name and the password), which error codes and class names are allowed in the summary, and where it calls them. The package writes to the console in three situations only: a listener of the `change` or `error` event threw, or the promise it returned was rejected (it never changes the result of the operation), the connection of an operation was interrupted after it had been established (`client error`, see below), and closing the connection failed or got no answer (`client end failed`, see [Breaking changes (no reject after the database has committed)](#breaking-changes-no-reject-after-the-database-has-committed)). All of its output goes through `getDiag` (nothing else in `src` writes to the console, `process.stdout`/`process.stderr` or `process.emitWarning`). **By default only a fixed label and a summary without personal data are printed** (no data values, ids, user identities, text of the exception, backend error text or connection credentials). The options have the same names and meaning as in `w-serv-orm`, `w-orm-reladb` and `w-serv-webdata`:

| Option | Type | Effect |
|---|---|---|
| `opt.logDetail` | Boolean, default `false` | `true` prints `console.log(label, detail)` (standard output): `detail` is the value thrown by the listener as a **masked copy**. Connection credentials are masked. |
| `opt.funLog` | Function, default none | `funLog(label, safe, detail)` receives the output **instead of** the console (`logDetail` has no effect then). `label`: fixed label; `safe`: the summary printed by default; `detail`: the full detail (the value thrown by the listener, as the same masked copy). Connection credentials are masked. Exceptions thrown by `funLog`, and a rejected native promise returned by it, are swallowed (a thenable that is not a native promise is not called). |

A value of another type is ignored and the default is used (no exception), like `useCache` and the other options that do not decide where the data is stored. The options are read once, when `WOrmPostgresql(opt)` is called.

What is printed by default:

| When | Printed | `safe` |
|---|---|---|
| a `change` listener threw, or its promise rejected | `change handler threw { mode: 'insert', errType: 'Error' }` | `mode`: the operation (`insert`, `insertBulk`, `save`, `del`, `delAll`). `errType`: `string`, `number`, `null`, `object`, ... for values that are not an `Error`; for an `Error` the name of its class only if it is a built-in error class (`Error`, `TypeError`, `RangeError`, `SyntaxError`, `ReferenceError`, `EvalError`, `URIError`, `AggregateError`) or `DatabaseError`, otherwise `Error` (class names of your own may carry identifiers; an error that sets its own `name` is not listed under that name: the name of its constructor is compared with the declared `DatabaseError` instead, so the `DatabaseError` of `pg`, whose `name` is `'error'`, is listed as `DatabaseError`, and any other error that sets its own `name` is listed as `Error`). `errCode`: present only when the own property `code` is on a fixed list (Node system error names such as `ECONNREFUSED`, a few Node/TLS codes such as `ERR_INVALID_URL`, and PostgreSQL SQLSTATE codes such as `23505`); numbers and any other text are left out. |
| an `error` listener threw, or its promise rejected | `error handler threw { mode: 'select', errType: 'Error' }` | the same, `mode` is any operation that can fail (`createTable`, `select`, `selectByPk`, `insert`, `insertBulk`, `save`, `del`, `delAll`) |
| the connection of an operation was interrupted after it had been established (the backend terminated the session, for example `pg_terminate_backend`, a server restart or `idle_session_timeout`; or the network closed the connection) | `client error { mode: 'select', errType: 'DatabaseError', errCode: '57P01' }` (printed once per `error` event of the driver; the backend's message is followed by the driver's own `Connection terminated unexpectedly`, so a second line with `errType: 'Error'` may follow) | the same, `mode` is the operation that owns the connection. The text of the exception is not printed (`logDetail`: masked copy; `funLog`: `detail`). |
| closing the connection failed, or got no answer for 5 seconds (all eight functions; the call keeps its own result, or its own error when it failed) | `client end failed { mode: 'insert', errType: 'Error', errCode: 'ECONNRESET' }` | the same fields as `client error` (`errCode` is `TIMEOUT` when there was no answer); no `error` event is emitted for the close. |

The summary is built only from these fixed words, so it is printed as is (it is not searched for credentials: blanking a fixed word would let the gap reveal a short password).

Credentials: the connection string (`opt.url`, and the one the package builds from it for the driver), the user name and the password are declared to `getDiagSecrets` and replaced by `***` in `logDetail` and in the `detail` given to `funLog`. They are taken from the URL as written, as parsed by the same rules `pg` uses, and from the `user` and `password` query parameters (`?user=…&password=…`), each in its written, percent-decoded, percent-encoded, quote-doubled (SQL literal), JSON-escaped and other forms that `getDiagSecrets` lists. The masking of the copy (property values and keys, `Symbol` values, wrapper objects such as `new String(...)`, `Map`/`Set`, `message`, `stack`, `cause`, values under key names such as `password`, `token`, `authorization`, numbers equal to a numeric password) follows `wsemi` `maskDiagCopy`. Limits: a user name shorter than 3 characters is not masked on its own in the detail (it would blank unrelated text; `user:password` and the URL are still masked); with the default `opt.url` (`postgresql://user:password@127.0.0.1:5432`) the words `user` and `password` are masked in the detail. If the password contains `@`, `/`, `?` or `#`, percent-encode it (`%40`, `%2F`, `%3F`, `%23`). With a raw `/` the constructor throws `invalid opt.url: must not contain a database name, use opt.db`, which repeats no part of the URL. With a raw `?` or `#`, `pg` rejects the URL or takes a part of it for the host name, and its message echoes that part; it is masked as well (see the next section), but no connection to your server is possible.

The detail is a copy: the objects of the caller are never changed, getters and methods of the caller's objects are not called, and the copy does not keep the prototype of the caller's classes. How each kind of value is shown (errors, `Map`/`Set`, binary data, functions, getters, circular references, depth and size limits) is defined by `wsemi` `maskDiagCopy`. The `stack` of an error is read only when that cannot run code of yours.

### Error values that leave the package
A reject value, the message argument of the `error` event and the `err` of a failed row of `save` and `del` come from the backend or the driver (or, for the arguments of `insert` and the like, from getters of your own objects). Such a value that contains a connection credential (the whole URL, the password, `user:password`, the part of a malformed URL that the driver echoes, and so on) is replaced by a masked copy: an object of the same class, with `code`, `severity` and the other non-secret fields kept and the credential in `message` (and in other string fields) replaced by `***`. A value without a credential is the original object (identity unchanged). The user name alone and your data values are not masked there (only credentials are). A password of fewer than 4 characters is not masked in these values.

Messages that this package composes itself from fixed words (`invalid find: ...`, `invalid id: ...`, `invalid createTable: ...`, `can not select by ...`, `query timeout`, `query returned no result`, `unknown error`, ...) are never masked: blanking a fixed word would let the gap reveal a short password.

**Breaking changes (diagnostic output and error values)**:
1. When a `change` or `error` listener throws, the console used to get `console.log(error)`: the whole exception with its message and stack, which may contain data values, ids and credentials. **Now** the console gets the label and summary above. To get the details add `logDetail: true`, or take the full detail from `funLog`:
```javascript
// before: WOrmPostgresql({ url, db, cl })      -> the thrown error is printed
// now (masked copy, with the label):
let wo = WOrmPostgresql({ url, db, cl, logDetail: true })
// or route it yourself:
let wo2 = WOrmPostgresql({ url, db, cl, funLog: (label, safe, detail) => myLogger.warn(label, safe) })
```
2. **Reject values, the `error` event and the per-row `err` no longer contain credentials.** For example a malformed URL such as `postgresql://alice_u:p@w0rdfrag?tail@127.0.0.1:1` used to reject with `getaddrinfo ENOTFOUND w0rdfrag` (the password fragment `w0rdfrag` was echoed by the driver) and now rejects with `getaddrinfo ENOTFOUND ***`; a backend message that echoes a value equal to the password (`invalid input syntax for type integer: "<the password>"`) now shows `***`. The class, `code` and the other fields are kept; a message without a credential is unchanged.
3. `logDetail: true` prints `console.log(label, detail)`; it used to print the detail alone (without the label).
4. The masked copy follows `wsemi` `maskDiagCopy`: `Map` and `Set` are copied (with masked content) instead of `'[Object]'`, `RegExp` and `Promise` are shown as `'[RegExp]'` and `'[Promise]'`; values under key names such as `password`, `token`, `authorization` are `***` as a whole; circular references are `'[Circular]'`; the limits are depth 8 and 5000 nodes (were 6 and 2000); a copy no longer throws an internal exception per node (which made the old copy of a large object much slower). A `funLog` that returns a thenable that is not a native promise is no longer called through `then`.
5. Requires `wsemi` 1.9.33 or later (from this version `getDiagBriefErr` also compares the constructor name with the declared class names, which is what lists the `DatabaseError` of `pg` as `DatabaseError`).
6. **The return contract is otherwise unchanged**: what every operation resolves or rejects with, the payload of the `change` and `error` events and their timing are the same as before (checked against values recorded from the previous version, with and without the options and with throwing listeners), except for the credentials in the values of item 2.
7. Not covered (the caller decides): echoes of the caller's own input inside this package's messages (a column name that is not allowed is quoted in `invalid find`/`invalid order`, to point at the position; the former `obj[<the value>] is not an effective object` and `can not select by find[...]|pk[...]` are now fixed words, see *Breaking changes (per-input result of `insert`, `createTable` types, fixed wording)*; the message of an exception thrown by a getter or `Proxy` trap of your own `find`), the `data` argument of the `error` event (your input), a user name that is on its own in a message, and a password of fewer than 4 characters. `pg` already replaces the input of its own `Invalid URL` error by `*****REDACTED*****`; that error rejects with one `error` event, like any other failure to connect (up to 1.0.108 there was no event). Output of the libraries themselves is not routed through the package: `pg-connection-string` raises one `process.emitWarning` (fixed text) when the URL asks for `sslmode=prefer|require|verify-ca`, knex has fixed-text warnings that the whitelisted inputs cannot reach, and the `DEBUG` environment variable (`DEBUG=knex:*`) makes knex print SQL with its bound values to stderr; do not set it in production.

## Breaking changes (connection interruption, transaction statements)
1. **A connection that the backend or the network interrupts after it was established no longer terminates the process.** The driver (`pg`) reports such an interruption as an `error` event of the client when no statement is running on it (between the connection and the first statement, between the statements of `insert`/`insertBulk`, while the connection is being closed, for example because the event loop was busy when the server sent its `terminating connection due to administrator command`). The package did not listen to that event, so it was an uncaught exception: the process ended and the backend's error text went to `stderr`. Every connection now has an `error` listener from the moment it is created: the event is absorbed and printed as the safe summary described above (`client error { mode, errType, errCode }`, to the standard output like the other diagnostics; no text of the exception, so no backend text and no credentials; `logDetail` and `funLog` behave as for the other labels). **Nothing is printed to `stderr` by the package any more, and your process keeps running.** Check for a program that relied on the crash (a supervisor that restarts the process after it) or on the text on `stderr`.
2. **The operation that owned the connection reports the failure through the channel it already had**; no event, option or return shape was added. The driver rejects the statement that is running and every later statement of that connection (`Client has encountered a connection error and is not queryable`), so `createTable`, `select`, `selectByPk`, `insert`, `insertBulk` and `delAll` reject, `save` rejects (its pre-read fails), and `del` resolves with `ok: 0` and `err` for the record, each with one `error` event, as for any other database error. An interruption in the middle of `insert`/`insertBulk` leaves nothing written (the backend rolls the transaction back). An interruption that happens after the last statement of an operation has completed does not change its result.
3. **`BEGIN`, `COMMIT` and `ROLLBACK` of `insert` and `insertBulk` are now sent through the same null-prototype, extended-protocol query configuration as every other statement** (they were strings). When `Object.prototype.name` had been polluted, `pg` took them for named prepared statements: `COMMIT` was refused by the driver (`Prepared statements must be unique - '<name>' was used for a different statement`), so `insert` and `insertBulk` rejected and wrote nothing, and for a name longer than 63 characters `pg` also printed a three-line warning that contains the name to `stderr`. They now run unchanged whatever `Object.prototype` holds. The statements and the number of round trips are the same as before.

## Breaking changes (no reject after the database has committed)
Every function opens its own connection and closes it at the end. Before, a failure of that close (`client.end()`) rejected the call **even when the database had already committed**: `insert`, `insertBulk`, `save`, `del`, `delAll` and `createTable` rejected although the rows were written (or the table was created or emptied), no `change` event was emitted, and a caller that retried on a reject wrote twice or saw an error for work that was done. Now, for the write functions, the failure of the close **after the database has committed, or after a single statement outside a transaction has succeeded**, does not reject:

| Function | Point after which a failing close no longer rejects | Now |
|---|---|---|
| `createTable` | the `CREATE TABLE` statement succeeded | resolves `{ ok: 1 }` |
| `insert`, `insertBulk` | `COMMIT` succeeded | resolves the result (both return forms), emits `change` once |
| `save` | every record's statements are settled and the batch did not fail as a whole (a record's own failure stays `ok: 0` with `err`) | resolves the per-record results, emits `change` |
| `del` | same as `save` | resolves the per-record results, emits `change` |
| `delAll` | the `DELETE` statement succeeded | resolves `{ n, nDeleted, ok }`, emits `change` |
| `select`, `selectByPk` | the rows were received | resolves the rows (since the version after 1.0.108; before, a failing close rejected) |

- The failure goes to the diagnostic output described above, with the label `client end failed` and the safe summary `{ mode, errType, errCode }` (no text of the exception; `logDetail` and `funLog` behave as for the other labels, and a credential in the details is masked). **No `error` event** is emitted for it (the operation did not fail).
- A failure **before** the commit rejects with its own error and one `error` event. If closing the connection fails too, the call still rejects with its own error, and the failure of the close is only diagnosed (up to 1.0.108 the error of the close replaced the original one, without an `error` event).
- Known limit that cannot be removed: when the acknowledgement of `COMMIT` itself is lost on the way (the server committed, the client never received the answer), the `COMMIT` statement rejects and the caller cannot tell whether the rows are there; see [Timeouts, retries and concurrent calls](#timeouts-retries-and-concurrent-calls) for what to do.

## Inputs that cannot be read, and the primary key that is given (w-orm series rule)
An input is *unreadable* when merely looking at it throws: a revoked `Proxy`, an object whose `Symbol.toStringTag` getter throws, a `Proxy` whose `ownKeys` (or `get`) trap throws, an array whose `length` or `[0]` throws. The judging functions of [wsemi](https://github.com/yuda-lyu/wsemi) answer `false` for such a value without throwing, so the package used to take it for "not data" or "not given", which hid the caller's mistake. Now, after a judging function has answered `false`, wsemi `chkReadable` tells an unreadable input from a readable one of the wrong type, and an unreadable input is rejected through the failure channel the entry already had, with a fixed message that never repeats the value or the text of the original exception:

| Input | Before | Now |
|---|---|---|
| `data` of `insert`, `insertBulk`, `save`, `del` | resolved as if empty: `{ n: 0, nInserted: 0, ok: 1 }` (`insert`, `insertBulk`) or `[]` (`save`, `del`); nothing written, no `error` event | rejects `invalid data: must be a readable value`, one `error` event whose `data` is `null`, no connection, nothing written |
| a value nested inside the `data` of `insert`, `insertBulk`, `save`, `del` that cannot be read while the data is copied (an `id`, a field, a row member or a later array element that is a revoked `Proxy` or a throwing getter; also a `Date` whose prototype is `null`, bytes whose memory has been transferred away, and a nesting too deep to copy) | rejected with the text of the exception thrown by the copy (`Cannot perform 'IsArray' on a proxy that has been revoked`, the text of the getter, `Maximum call stack size exceeded`, ...) | rejects `invalid data: must be a readable value` (same channel as an unreadable `data`: one `error` event whose `data` is `null`, no connection, nothing written); the text of the exception is not repeated |
| the sample of `createTable(cl, pk, sample)` | rejected with the engine's text (or `obj[...] is not an effective object`), the `error` event carried the unreadable value | rejects `invalid sample: must be a readable value`, `error` event `data` is `null` |
| a member of the sample of `createTable` that is a throwing getter, or the `[0]` of a longer sample array that throws | rejected with the thrown text, the `error` event carried the sample | rejects `invalid sample: must be a readable value`, `error` event `data` is `null` |
| the `cl` and `pk` arguments of `createTable` | `cl`: `invalid createTable: invalid table name`; `pk`: silently replaced by `opt.pk` | `invalid cl: must be a readable value`, `invalid pk: must be a readable value` (same channel) |
| `option` of `insert`, `save` | rejected with the engine's text and **no** `error` event | rejects `invalid option: must be a readable value` with one `error` event |
| `option.returnList` of `insert` (a revoked `Proxy`, a throwing `Symbol.toStringTag`) | taken for "not given" (`false`) | rejects `invalid option.returnList: must be a readable value` |
| `option.returnList` of `insert` or `option.autoInsert` of `save` that is a throwing getter (or an `option` whose `get` trap throws for that key only) | rejected with the thrown text and **no** `error` event | rejects `invalid option.returnList: must be a readable value` / `invalid option.autoInsert: must be a readable value` with one `error` event whose `data` is `null` |
| the primary key given to `selectByPk` | `null` | rejects `invalid pk: must be a readable value`, one `error` event (an invalid but readable key still returns `null`) |
| `order` of `select` | `invalid order: <text of the exception> at [order]` | `invalid order: must be a readable value` |
| `opt` and `opt.url`, `opt.db`, `opt.cl`, `opt.pk`, `opt.useCache` | the engine's text (`opt`), or taken for "not given" and the default used (members) | the constructor throws `invalid opt: must be a readable value` / `invalid opt.<name>: must be a readable value` |
| `opt.url`, `opt.db`, `opt.cl`, `opt.pk`, `opt.useCache` that is a throwing getter (or an `opt` whose `get` trap throws for that key only) | the constructor threw the text that the getter had thrown | the constructor throws `invalid opt.<name>: must be a readable value`; the text of the exception is not repeated |

- Unchanged: a readable value of the wrong type is handled as before (`insert(5)` still resolves `{ n: 0, nInserted: 0, ok: 1 }`, `option.returnList: 5` still means `false`, `selectByPk` of an invalid key still returns `null`, an `opt` or `option` that is merely a `Proxy` whose `ownKeys` trap throws is readable because the package never enumerates it), except `opt` and `opt.url`, `opt.db`, `opt.cl`: see [Breaking changes (invalid `opt`, `url`, `db` and `cl`)](#breaking-changes-invalid-opt-url-db-and-cl). Whatever the reason, the package rejects an input of the caller with its own fixed words and never repeats the text that the caller's getter or `Proxy` trap threw. The `data` of the `error` event is `null` for every rejection met while reading, judging or copying the options and the data (the entry stage); a rejection after that stage (an invalid `id` of the whole batch, a per-record failure) carries the data as before. A getter on the prototype of a row is not called: the package reads own enumerable properties only, so an `id` that exists only on the prototype is a missing key. `opt.logDetail` and `opt.funLog` are read by wsemi `getDiag` and never make the constructor throw. `find` is checked by `cvOrmFind` of wsemi and was already rejected as `invalid find: an exception was thrown while reading the condition at [find]` (one `error` event, nothing sent); this is not changed.
- **Primary keys.** A primary key is never generated by this package (there is no `autoGenPk`), so a key that was given is never replaced by another value; a key that is not given (key absent, `undefined`, `null`, `''`) or given but invalid (a wrapper object, an object, an array, a `Symbol`, a `BigInt`, `NaN`, an invalid `Date`, a function, ...) is rejected (`insert`, `insertBulk`, `save`: whole batch; `del`: that record `ok: 0`; `selectByPk`: `null`) before anything is sent. Unlike the string-`id` packages of the series, the key column of a PostgreSQL table is typed, so a `number`, a `boolean` and a real `Date` are valid keys and reach PostgreSQL exactly as given (numbers and dates as bound parameters; a boolean key in a `WHERE` is the literal `IS TRUE`/`IS FALSE`, as before; see above); this is the one place where the series rule "a key that is given but not a string is rejected" does not apply.
- Breaking changes: 1. unreadable `data` of `insert`/`insertBulk`/`save`/`del` now rejects (it used to resolve as empty); 2. an unreadable `option` rejects with one `error` event (there was none), an unreadable `option.returnList`, `selectByPk` key, `createTable` argument or `opt` member is no longer treated as "not given"; 3. the unreadable-input messages are the fixed words above (an unreadable `order` or `opt` used to carry the engine's text); 4. the `error` event of an unreadable input carries `data` `null`; 5. a member that is a throwing getter (`opt.<name>`, `option.returnList`, `option.autoInsert`, a member or the `[0]` of a `createTable` sample) and a value nested inside the data that cannot be read while the data is copied are rejected with the fixed words (`invalid opt.<name>`, `invalid option.<name>`, `invalid sample`, `invalid data: must be a readable value`) instead of the text that the getter or the engine threw, through the same channel (one `error` event whose `data` is `null`; the constructor throws); an `option` getter used to be rejected without any `error` event.

## Breaking changes (`order` judged by its prototype)
The plain-object check of `order` (`select`) is now wsemi `isPlainObj` (the series rule for "a plain object"): the prototype decides, `Symbol.toStringTag` is not read, and an exception thrown while the prototype is read makes it answer "not a plain object" instead of propagating. Only these inputs behave differently; every rejection still goes through the same channel (one `error` event whose `data` is `null`, the promise rejects, nothing is sent):

| `order` | Before | Now |
|---|---|---|
| a plain object from another realm (`vm.runInNewContext('({ a: "asc" })')`) | `invalid order: order must be a plain object at [order]` | accepted like a plain object of this realm |
| a `Proxy` of a plain object whose `get` trap returns another tag (`'Array'`) for `Symbol.toStringTag` | `invalid order: order must be a plain object at [order]` | accepted (the tag is not read) |
| a `Proxy` whose `get` trap throws, while its prototype, keys and own descriptors can be read | `invalid order: must be a readable value` | accepted: the `get` trap is never called (a `Proxy` of `{}` is no order) |
| an object with an own `Symbol.toStringTag` data property | `invalid order: order must be a plain object at [order]` | `invalid order: symbol key is not allowed at [order]` |
| an `arguments` object | `invalid order: order must be a plain object at [order]` | `invalid order: non-enumerable property [length] is not allowed at [order]` |
| a `Proxy` whose `getPrototypeOf` trap throws on the first read only | `invalid order: must be a readable value` | `invalid order: order must be a plain object at [order]` (the judging function swallows that one exception and the later reads no longer throw, the same limit as for `data`); the thrown text is never repeated |

Unchanged: an array, a class instance, `Object.create(<class instance>)`, `Date`, `Map`, `Error`, a typed array, a `String` wrapper, a function, a number and a string are rejected as `invalid order: order must be a plain object at [order]` (an array, a class instance, a `Date`, a `Map` and a function of another realm too); a revoked `Proxy`, an own `Symbol.toStringTag` getter that throws, a `getPrototypeOf` trap that always throws and an `ownKeys` trap that throws are rejected as `invalid order: must be a readable value`. `find` is judged by wsemi `cvOrmFind` and is not changed.

## Breaking changes (per-input result of `insert`, `createTable` types, fixed wording)
1. **`insert(data, { returnList: true })`: `nInserted` of each input is decided by PostgreSQL** (see the section above), no longer by a copy of the key conversion made in JavaScript. A key column typed `TIMESTAMPTZ` (spellings with an offset, microseconds), `DATE`, `BIGINT` (`'01'`, beyond `2^53`), `NUMERIC` (`'1.50'`), `DOUBLE PRECISION` (`NaN`, `-0`), `UUID` (upper case, without hyphens, in braces) or `CHAR(n)` used to give a per-input result that differed from what the database did (a matrix of key column types x spellings, run against a real server: 121 of 598 cells differed), and a failure while the result was computed could come **after** `COMMIT`, so the rows were written but the call rejected. Now every step that can fail is inside the transaction before `COMMIT`, and the result is the one that PostgreSQL gives when the inputs are inserted one by one. What you may notice, only when a batch inserts some of its inputs and skips others (a call in which every input is inserted, or none is, sends exactly the statements of `returnList: false`): (a) the call sends `ROLLBACK`, opens a new transaction and sends **one single-row `INSERT ... ON CONFLICT DO NOTHING` per input**, so the number of statements equals the number of inputs (plus the first transaction and the transaction control statements) instead of one per batch; (b) **statement level triggers** fire once per statement, so once per input in the mixed case; (c) **row level triggers** and sequences (`nextval`) of the first transaction have already run before the `ROLLBACK` (a side effect of a trigger outside the transaction happens twice, a consumed sequence value is not given back); (d) the result is that of the second transaction, the one that was committed; (e) a row count that is not a whole number between `0` and the number of inputs of a statement (it does not happen with PostgreSQL itself) rejects with the fixed message `invalid insert: can not match the inserted rows to the input`, nothing written (it is no longer used for a trigger that rewrites the key or for a key type modifier: those are now ordinary cases). `returnList: false`, the two return shapes, the `error` and `change` events, `ON CONFLICT` and the statements of every other function are unchanged.
2. **`createTable` column types** (applies only to tables created after the upgrade; an existing table is never changed). See the type table above:

| Sample value | Before | Now |
|---|---|---|
| integer outside int32 (for example `3000000000`, `2**53`) | `INTEGER` (the later `insert` failed with an out of range error) | `BIGINT` (inside int64), `DOUBLE PRECISION` (at or beyond `2^63`, or at or below `-2^63`) |
| `Infinity`, `-Infinity` | `INTEGER` | `DOUBLE PRECISION` |
| `NaN` | `JSONB` | `DOUBLE PRECISION` |
| a real `Date` | `JSONB` | `TIMESTAMPTZ` |
| an invalid `Date` | `JSONB` | `createTable` rejects: `invalid createTable: invalid date value at [<column index>]` |
| `'2026-02-30T10:00:00Z'` (a moment that does not exist), a year `0000` | `TIMESTAMPTZ` (the later `insert` failed) | `TEXT` |

   A `BIGINT` column is read back as a string (`'9007199254740993'`), see above.
3. **Messages no longer repeat the caller's input**: `createTable` with a sample that is not an effective object rejects `invalid createTable: sample is not an effective object` (it used to be `obj[<the value as text>] is not an effective object`, which could carry a long or secret string and called `toString` of the caller's object); `select` and `selectByPk` with a result of an unexpected shape reject `can not select by find` and `can not select by pk` (they used to append `[<condition>]` and `[<key>]`). The `data` argument of the `error` event still carries the given input, as before. Column names and operator names that are quoted in `invalid find` / `invalid order` / `invalid data` messages (to point at the position) are unchanged.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-orm-postgresql/WOrm.html).
