//主鍵欄型別 × 輸入寫法 × 情境之矩陣(供api-returnlist-pk與一次性實測腳本共用, 同一矩陣只定義一次):
//以真PostgreSQL之判定為準: oracle對每格先以[逐筆單列INSERT ... ON CONFLICT DO NOTHING]取得資料庫對各輸入之實際判定(rowCount 1為該輸入真的插入,
//0為已存在或同批先前已插入), 於交易內執行後ROLLBACK(只取判定, 不留下資料); 與被測WOrmPostgresql.insert(returnList:true)之逐筆結果比對.
//oracle不經被測碼之任何主鍵正規化, 亦不以JS模擬PG之型別轉換, 故修前與修後之被測碼可用同一份oracle量測
import pg from 'pg'


//D, 真Date(輸入寫法之一種)
let D = (s) => new Date(s)

//TYPES, 型別定義: ddl為欄位型別; fams為[寫法家族]清單(同一家族之各寫法預期指到同一值, 但只作產生格子之依據, 實際判定一律以oracle為準);
//extras為額外之格子(name、seed、inputs)
export let TYPES = [
    {
        id: 'timestamptz',
        ddl: 'TIMESTAMPTZ',
        fams: [
            ['2025-01-01T10:00:00Z', '2025-01-01 10:00:00+00', '2025-01-01 10:00:00', '2025-01-01T18:00:00+08:00', '2025-01-01 19:00:00 JST', D('2025-01-01T10:00:00Z')],
            ['2025-06-01 10:00:00 JST', '2025-06-01T01:00:00Z', D('2025-06-01T01:00:00Z')],
            ['infinity', 'Infinity', '+infinity'],
            ['-infinity', '-Infinity'],
        ],
        extras: [
            { name: 'micro-two-new', seed: [], inputs: ['2025-01-01T10:00:00.123456Z', '2025-01-01T10:00:00.123457Z'] },
            { name: 'micro-new-vs-seed', seed: ['2025-01-01T10:00:00.123456Z'], inputs: ['2025-01-01T10:00:00.123999Z'] },
            { name: 'micro-exist-alias', seed: ['2025-01-01T10:00:00.123456Z'], inputs: ['2025-01-01 10:00:00.123456+00'] },
            { name: 'micro-vs-ms', seed: ['2025-01-01T10:00:00.123Z'], inputs: ['2025-01-01T10:00:00.123456Z', '2025-01-01T10:00:00.123000Z'] },
            { name: 'invalid-day', seed: [], inputs: ['2025-02-30T10:00:00Z'] },
            { name: 'garbage', seed: [], inputs: ['abc'] },
            { name: 'jst-new-and-existing', seed: ['2025-01-01T10:00:00Z'], inputs: ['2025-01-01 19:00:00 JST', '2025-03-03 03:03:03 JST'] },
        ],
    },
    {
        id: 'timestamp',
        ddl: 'TIMESTAMP',
        fams: [
            ['2025-01-01 10:00:00', '2025-01-01T10:00:00', '2025-01-01 10:00:00.000000', '2025-01-01T10:00:00Z', '2025-01-01 10:00:00+08'],
            ['2025-06-01 10:00:00', D('2025-06-01T01:00:00Z')],
        ],
        extras: [
            { name: 'micro-two-new', seed: [], inputs: ['2025-01-01 10:00:00.123456', '2025-01-01 10:00:00.123457'] },
            { name: 'invalid-day', seed: [], inputs: ['2025-02-30 10:00:00'] },
        ],
    },
    {
        id: 'date',
        ddl: 'DATE',
        fams: [
            ['2025-01-01', '20250101', '2025-1-1', 'January 1, 2025', '2025-01-01 10:00:00', '2025-01-01T10:00:00Z'],
            ['2025-12-31', '12/31/2025'],
            ['infinity'],
        ],
        extras: [
            { name: 'invalid-day', seed: [], inputs: ['2025-02-30'] },
        ],
    },
    {
        id: 'integer',
        ddl: 'INTEGER',
        fams: [
            [1, '1', '01', ' 1 ', '+1', '0001'],
            [2, '2', '+002'],
        ],
        extras: [
            { name: 'max', seed: [], inputs: ['2147483647'] },
            { name: 'overflow', seed: [], inputs: ['2147483648'] },
            { name: 'garbage', seed: [], inputs: ['abc'] },
            { name: 'decimal-string', seed: [], inputs: ['1.0'] },
            { name: 'decimal-number', seed: [], inputs: [1.5] },
            { name: 'mixed-spellings', seed: [2], inputs: ['01', '+2', ' 3 ', 3, 4] },
        ],
    },
    {
        id: 'bigint',
        ddl: 'BIGINT',
        fams: [
            [1, '1', '01', '+1', ' 1 '],
            ['9007199254740993', '09007199254740993', '+9007199254740993'],
        ],
        extras: [
            { name: 'above-2^53-pair', seed: [], inputs: ['9007199254740993', '9007199254740992'] },
            { name: 'above-2^53-number-vs-seed', seed: ['9007199254740992'], inputs: [9007199254740992] },
            { name: 'above-2^53-number-then-string', seed: [], inputs: [9007199254740992, '9007199254740993'] },
            { name: 'int64-max', seed: [], inputs: ['9223372036854775807'] },
            { name: 'int64-max-exist', seed: ['9223372036854775807'], inputs: ['9223372036854775807', '09223372036854775807'] },
            { name: 'int64-overflow', seed: [], inputs: ['9223372036854775808'] },
            { name: 'int64-max-as-number', seed: [], inputs: [2 ** 63] }, //JS數值9223372036854775807即2^63(以double表示時進位)
        ],
    },
    {
        id: 'numeric',
        ddl: 'NUMERIC',
        fams: [
            ['1.5', '1.50', 1.5, '+1.5', '1.5e0', '01.500'],
            ['2', 2, '2.0', '2.00'],
        ],
        extras: [
            { name: 'nan', seed: [], inputs: ['NaN'] },
            { name: 'nan-dup', seed: [], inputs: ['NaN', 'nan'] },
            { name: 'huge', seed: ['123456789012345678901234567890.123456789'], inputs: ['123456789012345678901234567890.1234567890', '123456789012345678901234567890.123456780'] },
            { name: 'trailing-zero-two-new', seed: [], inputs: ['1.50', '1.5'] },
        ],
    },
    {
        id: 'double',
        ddl: 'DOUBLE PRECISION',
        fams: [
            [1.5, '1.5', '1.50', '1.5e0', ' 1.5 '],
            [Infinity, 'Infinity', 'infinity', '+Infinity', 'inf'],
            [-Infinity, '-Infinity', '-infinity'],
            ['NaN', 'nan', ' NaN '],
            [0, -0, '0', '-0', '0.0'],
        ],
        extras: [
            { name: 'nan-number', seed: [], inputs: [NaN], pkgRejects: true },
            { name: 'exp-0.1+0.2', seed: [], inputs: [0.1 + 0.2, '0.30000000000000004', '0.3'] },
        ],
    },
    {
        id: 'boolean',
        ddl: 'BOOLEAN',
        fams: [
            [true, 't', 'true', 'TRUE', 'yes', 'on', '1', 'y', ' t '],
            [false, 'f', 'no', '0', 'off', 'FALSE', 'n'],
        ],
        extras: [
            { name: 'garbage', seed: [], inputs: ['maybe'] },
        ],
    },
    {
        id: 'uuid',
        ddl: 'UUID',
        fams: [
            ['123e4567-e89b-12d3-a456-426614174000', '123E4567-E89B-12D3-A456-426614174000', '123e4567e89b12d3a456426614174000', '{123e4567-e89b-12d3-a456-426614174000}', '123e-4567e89b-12d3a456-426614174000'],
            ['00000000-0000-0000-0000-000000000001', '{00000000-0000-0000-0000-000000000001}'],
        ],
        extras: [
            { name: 'garbage', seed: [], inputs: ['xyz'] },
        ],
    },
    {
        id: 'text',
        ddl: 'TEXT',
        fams: [['2025'], ['01'], ['1'], ['a'], ['a '], ['A'], ['2025-01-01'], [' lead'], ['2025-01-01T10:00:00Z']],
        extras: [
            { name: 'zero-vs-one', seed: [], inputs: ['01', '1'] },
            { name: 'trailing-space-pair', seed: [], inputs: ['a', 'a '] },
            { name: 'case-pair', seed: [], inputs: ['A', 'a'] },
            { name: 'year-vs-date', seed: ['2025'], inputs: ['2025', '2025-01-01'] },
            { name: 'iso-vs-text-seed', seed: ['2025-01-01T10:00:00Z'], inputs: ['2025-01-01T10:00:00.000Z', '2025-01-01T10:00:00Z'] },
            { name: 'trailing-space-vs-seed', seed: ['a'], inputs: ['a '] },
        ],
    },
    {
        id: 'varchar',
        ddl: 'VARCHAR(10)',
        fams: [['2025'], ['01'], ['a '], ['abcdefghij']],
        extras: [
            { name: 'too-long', seed: [], inputs: ['abcdefghijk'] },
            { name: 'zero-vs-one', seed: [], inputs: ['01', '1'] },
            { name: 'trailing-space-pair', seed: [], inputs: ['a', 'a '] },
        ],
    },
    {
        id: 'char',
        ddl: 'CHAR(5)',
        fams: [['ab', 'ab ', 'ab   '], ['abc']],
        extras: [
            { name: 'too-long', seed: [], inputs: ['abcdef'] },
            { name: 'pad-vs-seed', seed: ['ab'], inputs: ['ab   ', 'ab'] },
            { name: 'distinct-prefix', seed: [], inputs: ['ab', 'abc'] },
        ],
    },
    {
        id: 'citext',
        ddl: 'CITEXT',
        fams: [['Abc', 'abc', 'ABC'], ['xyz']],
        extras: [
            { name: 'case-vs-seed', seed: ['Abc'], inputs: ['abc', 'ABC', 'abd'] },
        ],
        needs: 'citext',
    },
]


//show, 輸入寫法之可讀字串(區分-0、NaN、Infinity、Date、數值與字串)
export let show = (v) => {
    if (typeof v === 'string') {
        return JSON.stringify(v)
    }
    if (typeof v === 'number') {
        return Object.is(v, -0) ? 'number(-0)' : `number(${String(v)})`
    }
    if (v instanceof Date) {
        return `Date(${Number.isNaN(v.getTime()) ? 'Invalid' : v.toISOString()})`
    }
    return String(v)
}


//buildCells, 由TYPES產生全部格子: 每個家族之[新插入、已存在(同寫法與別名寫法)、同批重複(同寫法)、同批重複(不同寫法, 兩種次序)]、
//家族對之[新與舊交錯], 加各型別之extras
export let buildCells = () => {
    let cells = []
    TYPES.forEach((t) => {
        let add = (name, seed, inputs, ex = {}) => {
            cells.push({ id: `${t.id}/${name}`, type: t.id, ddl: t.ddl, needs: t.needs, name, seed, inputs, ...ex })
        }
        t.fams.forEach((fam, fi) => {
            fam.forEach((s, i) => {
                add(`f${fi}/new:${show(s)}`, [], [s])
                add(`f${fi}/exist:${show(s)}`, [fam[0]], [s])
                add(`f${fi}/dup-same:${show(s)}`, [], [s, s])
            })
            fam.forEach((s, i) => {
                if (i > 0) {
                    add(`f${fi}/dup-diff:${show(fam[0])}+${show(s)}`, [], [fam[0], s])
                    add(`f${fi}/dup-diff-rev:${show(s)}+${show(fam[0])}`, [], [s, fam[0]])
                }
            })
        })
        if (t.fams.length >= 2) {
            let a = t.fams[0]
            let b = t.fams[1]
            add('mixed-a', [a[0]], [b[0], a[a.length - 1], b[b.length - 1], a[0], b[0]])
            add('mixed-b', [b[0]], [a[a.length - 1], b[b.length - 1], a[0], b[b.length > 1 ? 1 : 0], a[1 % a.length]])
        }
        ;(t.extras || []).forEach((e) => {
            add(`x/${e.name}`, e.seed, e.inputs, { pkgRejects: e.pkgRejects === true })
        })
    })
    return cells
}


//oracle, 資料庫對各輸入之實際判定: 表已建並已寫入seed, 於交易內逐筆以單列INSERT ... ON CONFLICT DO NOTHING取rowCount, 回溯前讀出表內全部主鍵之文字(依文字排序)後ROLLBACK;
//任一輸入為資料庫拒收(語法錯、超出範圍等)者, 整批INSERT亦會失敗, 回傳{ error: SQLSTATE }
//回傳{ list, state }: state為應有之表內狀態(含seed), 供比對被測碼提交後之實際表內容(不只比列數)
export let oracle = async (client, tbl, inputs) => {
    let list = []
    await client.query('BEGIN')
    try {
        for (let v of inputs) {
            let r = await client.query({ text: `INSERT INTO "${tbl}" ("id") VALUES ($1) ON CONFLICT DO NOTHING`, values: [v] })
            list.push(r.rowCount)
        }
        let state = await rowsOf(client, tbl)
        await client.query('ROLLBACK')
        return { list, state }
    }
    catch (err) {
        await client.query('ROLLBACK').catch(() => {})
        return { error: err.code || String(err.message) }
    }
}


//rowsOf, 表內全部主鍵之正規文字(依文字排序), 供比對寫入後之實際狀態
let rowsOf = async (client, tbl) => {
    let r = await client.query(`SELECT "id"::text AS t FROM "${tbl}" ORDER BY 1`)
    return r.rows.map((x) => x.t)
}


/**
 * 執行一格: 建表、寫入seed、取oracle、以被測套件insert(returnList:true)後讀回表之實際狀態
 *
 * @param {Function} WOrm 輸入被測之WOrmPostgresql建構函數(修前與修後版皆可)
 * @param {Object} info 輸入{ url, db }
 * @param {Object} client 輸入已連線之pg.Client(直連, 供建表、seed、oracle與讀回)
 * @param {Object} cell 輸入buildCells之一格
 * @param {String} tbl 輸入表名
 * @returns {Promise<Object>} 回傳{ cell, oracle, actual, committed, ok }: actual為{ list }或{ rej }, committed為被測insert後表內主鍵之文字(含seed),
 *   expected為oracle與seed推得之應有狀態筆數, ok為逐筆結果等於oracle且狀態一致(含失敗時表未被改動)
 */
export let runCell = async (WOrm, info, client, cell, tbl) => {
    await client.query(`DROP TABLE IF EXISTS "${tbl}"`)
    await client.query(`CREATE TABLE "${tbl}" ("id" ${cell.ddl} PRIMARY KEY)`)
    for (let v of cell.seed) {
        await client.query({ text: `INSERT INTO "${tbl}" ("id") VALUES ($1)`, values: [v] })
    }
    let before = await rowsOf(client, tbl)
    let o = cell.pkgRejects ? { error: 'pkg' } : await oracle(client, tbl, cell.inputs)
    let w = WOrm({ url: info.url, db: info.db, cl: tbl, pk: 'id' })
    w.on('error', () => {})
    let actual = null
    try {
        let list = await w.insert(cell.inputs.map((v) => ({ id: v })), { returnList: true })
        actual = { list: list.map((x) => x.nInserted) }
    }
    catch (err) {
        actual = { rej: String(err && err.message), code: err && err.code }
    }
    let committed = await rowsOf(client, tbl)
    await client.query(`DROP TABLE IF EXISTS "${tbl}"`)

    //ok: 逐筆結果等於oracle; oracle為失敗者須為reject(資料庫拒收者之SQLSTATE亦須相同, 套件自身拒收者pkgRejects除外)且表內容與寫入前完全相同;
    //成功者表內容(主鍵之文字全集)須等於oracle於同序輸入下得到之表內容(不只比列數: 列數相同而內容不同者亦不通過)
    let ok = false
    if (o.error !== undefined) {
        let codeOk = cell.pkgRejects === true || actual.code === o.error
        ok = actual.rej !== undefined && codeOk && JSON.stringify(committed) === JSON.stringify(before)
    }
    else {
        ok = actual.list !== undefined && JSON.stringify(actual.list) === JSON.stringify(o.list) && JSON.stringify(committed) === JSON.stringify(o.state)
    }
    return { cell, oracle: o, actual, before, committed, ok }
}


//ensureExt, 建立測試所需之擴充(citext); 映像無該擴充時回傳false
export let ensureExt = async (client, name) => {
    try {
        await client.query(`CREATE EXTENSION IF NOT EXISTS ${name}`)
        return true
    }
    catch (err) {
        return false
    }
}


//newClient, 直連容器之pg.Client
export let newClient = async (info) => {
    let c = new pg.Client({ connectionString: `${info.url}/${info.db}` })
    await c.connect()
    return c
}
