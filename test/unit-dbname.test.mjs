import assert from 'assert/strict'
import pg from 'pg'
import WOrm from '../src/WOrmPostgresql.mjs'
import { fakeOf, buildRaw } from './tools/fakePg.mjs'
import { startFakePg } from './tools/fakePgServer.mjs'


//資料庫名稱與資料表名稱(帳本R29):
//  規則8 opt.db一律依字面使用: 連到之資料庫名稱與所給者逐字相同, 使用者、密碼與其餘連線參數不因名稱而異
//  規則9 opt.db, 與opt.cl拆出之每一段名稱(未含雙引號者以.分段; 含雙引號者取去引號後之名稱)逾63位元組(UTF-8)者, 建構時同步拋invalid opt.<鍵>: must not be longer than 63 bytes, 先於任何連線
//  規則10 資料庫一律為opt.db所給者, 與opt.url怎麼寫無關: 參數照樣交給驅動, 主機之後只有一個/者視同沒有, 另有路徑者建構時同步拋invalid opt.url: must not contain a database name, use opt.db, 先於任何連線
//  規則11 createTable之表名任一段逾63位元組者, 不論有無雙引號, 皆以invalid createTable: invalid table name拒絕, 先於任何連線
//  規則12 opt.url為驅動認不出主機之寫法(未以scheme開頭, 或其前有空白)者, 建構時同步拋invalid opt.url: must start with a scheme such as postgresql://, 先於任何連線; 只有參數者與socket資料夾照收
//規則8與規則10以真驅動連到只聽127.0.0.1之假伺服器, 取其所收到之啟動參數(連線之外之設定取自驅動之Client); 其餘之驅動為替身


let names = ['worm', 'a-b_1', 'a%62', 'a%', '%', 'a?b', 'a#b', 'a/b', 'a&b', 'a=b', 'a b', ' a', 'a ', ' ', 'a+b', 'a:b', 'a@b', 'a[b', 'a]b', 'a;b', 'a,b', 'a$b', 'a\\b', 'a\tb', 'a\nb', 'a.b', '.', '..', '...', 'a/../b', '/a', 'a/', '//', 'a\'b', 'a"b', '"a"', '中文', '資料 庫?', '😀', 'e\u0301', 'AB', 'x', 'ax', 'a?b=c&d=e#f', '%E4%B8%AD']


describe('dbname', function() {
    let srv = null

    before(async function() {
        srv = await startFakePg()
    })

    after(async function() {
        await srv.close()
    })

    //startupOf, 執行一次select, 回傳伺服器所收到之啟動參數
    let startupOf = async(opt) => {
        let n = srv.startups.length
        assert.deepEqual(await WOrm({ cl: 'c', pk: 'id', ...opt }).select(), [])
        assert.equal(srv.startups.length, n + 1)
        return srv.startups[n]
    }

    //密碼含空白、未成對之百分比者, 驅動另以一種方式解析整條連線字串
    for (let [nm, pw] of [['a plain password', 'pw12345678'], ['a password with a blank', 'pw 12345678'], ['a password with a bare percent sign', 'pw%zz12345678']]) {
        describe(`opt.url has ${nm}`, function() {
            for (let db of names) {
                it(`opt.db ${JSON.stringify(db)} is used literally, the other parameters are the same`, async function() {
                    let { database, ...rest } = await startupOf({ url: srv.urlOf(pw), db })
                    let { database: d0, ...rest0 } = await startupOf({ url: srv.urlOf(pw), db: 'd0' })
                    assert.equal(database, db)
                    assert.equal(d0, 'd0')
                    assert.deepEqual(rest, rest0)
                })
            }
        })
    }

    //clientOf, 執行一次操作, 回傳所建立之Client(真驅動之建構, 不連線)
    let clientOf = async(opt) => {
        let cs = []
        class Cap extends pg.Client {
            constructor(cfg) {
                super(cfg)
                cs.push(this)
            }

            connect() {
                return Promise.reject(new Error('no connection in this test'))
            }

            end() {
                return Promise.resolve()
            }
        }
        await assert.rejects(buildRaw(Cap, { cl: 'c', pk: 'id', ...opt }).select())
        assert.equal(cs.length, 1)
        return cs[0]
    }
    //partsOf, Client除資料庫名稱外之連線設定
    let partsOf = ({ connectionParameters: p }) => {
        let { database, ...r } = p
        return { ...r, password: p.password }
    }

    for (let url of ['postgresql://u:p%40w@127.0.0.1:1', 'postgres://u@127.0.0.1', 'POSTGRES://u:p@[::1]:7', 'postgresql://u:p@']) {
        for (let db of names) {
            it(`${url}, opt.db ${JSON.stringify(db)}: host, port, user, password and the other settings are the same`, async function() {
                let c = await clientOf({ url, db })
                let c0 = await clientOf({ url, db: 'd0' })
                assert.equal(c.connectionParameters.database, db)
                assert.equal(c.database, db)
                assert.deepEqual(partsOf(c), partsOf(c0))
                assert.deepEqual([c.host, c.port, c.user, c.password], [c0.host, c0.port, c0.user, c0.password])
            })
        }
    }

    //dbs, 規則10所用之名稱: 純英數、連線字串之分隔字元、.與..、中文
    let dbs = ['worm', 'a-b_1', 'a?b', 'a#b/c', 'a&b=9', '.', '..', 'a.b', '資料 庫', 'a%20b']

    //creds, 帳密之寫法: [說明, 寫於網址之文字, 使用者, 密碼]
    let creds = [
        ['a plain password', 'fakeuser:pw12345678', 'fakeuser', 'pw12345678'],
        ['no password', 'fakeuser', 'fakeuser', ''],
        ['an encoded user name and password', 'fake%40user:p%40%2F%3F%23%3A%25w', 'fake@user', 'p@/?#:%w'],
        ['a password with a blank', 'fakeuser:pw 1%23', 'fakeuser', 'pw 1#'],
        ['a password with a bare percent sign', 'fakeuser:pw%zz1', 'fakeuser', 'pw%zz1'],
    ]

    //tails, 主機、埠之後之寫法: [說明, 文字, 伺服器應收到之application_name]
    let tails = [
        ['nothing', '', undefined],
        ['one slash', '/', undefined],
        ['parameters', '?application_name=w1', 'w1'],
        ['one slash and parameters', '/?application_name=w1', 'w1'],
        ['a parameter with encoded and raw special characters', '?application_name=a%20b%26c%23d/e=f?g', 'a b&c#d/e=f?g'],
        ['parameters named database, db and dbname', '?database=q&application_name=w1&db=q&dbname=q', 'w1'],
        ['a fragment', '#f/y?application_name=w1', undefined],
        ['one slash and a fragment', '/#f', undefined],
        ['parameters and a fragment', '?application_name=w1#f/y', 'w1'],
    ]

    for (let [nmCred, cred, user, pw] of creds) {
        for (let [nm, tail, app] of tails) {
            it(`opt.url with ${nmCred}, and ${nm} after the port: the server gets opt.db and the parameters`, async function() {
                let url = `postgres://${cred}@127.0.0.1:${srv.port}${tail}`
                let got = []
                for (let db of dbs) {
                    let { database, application_name: a, user: u } = await startupOf({ url, db })
                    let c = await clientOf({ url, db })
                    got.push([database, a, u, c.database, c.password ?? ''])
                }
                assert.deepEqual(got, dbs.map((db) => [db, app, user, db, pw]))
            })
        }
    }

    it('the parameters of opt.url reach the driver: TLS, options and a limit, together with opt.db', async function() {
        let n = srv.startups.length
        await assert.rejects(WOrm({ url: `${srv.urlOf()}?sslmode=verify-full&application_name=w1`, db: 'worm', cl: 'c', pk: 'id' }).select(), (err) => /does not support SSL/.test(err.message))
        assert.equal(srv.startups.length, n)
        let r = await startupOf({ url: `${srv.urlOf()}?options=-c%20geqo%3Doff&statement_timeout=77&lock_timeout=88`, db: 'a?b' })
        assert.deepEqual([r.database, r.options, r.statement_timeout, r.lock_timeout], ['a?b', '-c geqo=off', '77', '88'])
    })

    let PATH = 'invalid opt.url: must not contain a database name, use opt.db'
    //refused, 建構之結果: [錯誤類別與訊息, 建立驅動之次數]
    let refused = (opt) => {
        let Fake = fakeOf()
        let r = 'constructed'
        try {
            buildRaw(Fake, { cl: 'c', pk: 'id', ...opt })
        }
        catch (err) {
            r = `${err.constructor.name}: ${err.message}`
        }
        return [r, Fake.calls.length]
    }
    let paths = ['/foo', '/foo/', '//', '///', '/worm', '/a?b', '/a/b', '/.', '/..', '/ ', '/%20', '/foo?application_name=w1', '/foo/?application_name=w1', '//?application_name=w1', '/foo#f']
    for (let head of ['postgresql://u:p@127.0.0.1:1', 'postgres://127.0.0.1', 'POSTGRESQL://u:p%2Fw@[::1]:7', 'postgresql://u:p w@h', 'postgresql://u:p%zz@h:1', 'postgresql://u:p@', 'postgresql://', '\npostgresql://h:1', 'http://h:1']) {
        it(`${JSON.stringify(head)} and a path: throws whatever opt.db is, no connection`, function() {
            for (let db of ['worm', 'foo', 'a?b', undefined]) {
                assert.deepEqual(paths.map((v) => [v, ...refused({ url: `${head}${v}`, db })]), paths.map((v) => [v, `Error: ${PATH}`, 0]))
            }
            assert.deepEqual(refused({ url: head, db: 'foo' }), ['constructed', 0])
        })
    }

    it('a path without // before it is refused as well', function() {
        for (let url of ['postgresql:/foo', 'postgresql:/foo/', 'postgresql:/foo?host=127.0.0.1']) {
            assert.deepEqual(refused({ url, db: 'foo' }), [`Error: ${PATH}`, 0])
        }
    })

    it('a raw slash in the password starts a path: throws, the message does not repeat it', function() {
        assert.deepEqual(refused({ url: 'postgresql://u:p/w@127.0.0.1:1', db: 'worm' }), [`Error: ${PATH}`, 0])
    })

    it('opt.url is checked before opt.db, and a NUL or a lone surrogate before the path', function() {
        let url = 'postgresql://127.0.0.1:1/foo'
        assert.deepEqual(refused({ url, db: 5 }), [`Error: ${PATH}`, 0])
        assert.deepEqual(refused({ url: `${url}\u0000`, db: 'd' }), ['Error: invalid opt.url: string contains NUL', 0])
        assert.deepEqual(refused({ url: `${url}\uD800`, db: 'd' }), ['Error: invalid opt.url: string contains lone surrogate', 0])
    })

    //sockets, 驅動認得之socket資料夾之寫法: [opt.url, 使用者(undefined為不檢), application_name]
    let sockets = [
        ['/tmp', undefined, undefined],
        ['/tmp other', undefined, undefined],
        ['/tmp other ', undefined, undefined],
        ['socket:/tmp', undefined, undefined],
        ['socket:/tmp?db=other&encoding=utf8', undefined, undefined],
        ['socket://u:p@/tmp', 'u', undefined],
        ['SOCKET://u:p@/tmp?db=other&application_name=w1', 'u', 'w1'],
        ['postgresql://u:p@%2Ftmp', 'u', undefined],
        ['postgresql://u:p@%2Ftmp?application_name=w1', 'u', 'w1'],
        ['postgresql:///?host=/tmp&user=u', 'u', undefined],
        ['postgresql://?host=/tmp&user=u&application_name=w1', 'u', 'w1'],
        ['?host=/tmp&user=u&application_name=w1', 'u', 'w1'],
        ['\nsocket:/tmp?db=other', undefined, undefined],
    ]
    for (let [url, user, app] of sockets) {
        it(`${JSON.stringify(url)}: a Unix socket in the folder it names, and the database is opt.db`, async function() {
            let got = []
            for (let db of dbs) {
                let { connectionParameters: p, database } = await clientOf({ url, db })
                got.push([p.database, database, p.host, p.isDomainSocket, user === undefined ? undefined : p.user, p.application_name])
            }
            assert.deepEqual(got, dbs.map((db) => [db, db, '/tmp', true, user, app]))
        })
    }

    //noHost, 沒有寫主機者, 與前後另有換行者(取自檔案或環境變數之內容)
    let host0 = process.env.PGHOST || 'localhost'
    for (let [url, host, app] of [
        ['postgresql://u:p@', host0, undefined],
        ['postgresql://u:p@?application_name=w1', host0, 'w1'],
        ['postgresql://', host0, undefined],
        ['postgresql:', host0, undefined],
        ['postgresql:/', host0, undefined],
        ['postgresql:?host=h2&application_name=w1', 'h2', 'w1'],
        ['postgresql://u:p@h1:7\n', 'h1', undefined],
        ['\npostgresql://u:p@h1:7', 'h1', undefined],
        ['\r\npostgresql://u:p@h1:7?application_name=w1\r\n', 'h1', 'w1'],
        ['\tpostgresql://u:p@h1:7', 'h1', undefined],
        ['?host=h2&user=u&application_name=w1', 'h2', 'w1'],
        ['\r\n?host=h2&user=u&application_name=w1', 'h2', 'w1'],
    ]) {
        it(`${JSON.stringify(url)}: the host is ${host}, and the database is opt.db`, async function() {
            let got = []
            for (let db of dbs) {
                let { connectionParameters: p, database } = await clientOf({ url, db })
                got.push([p.database, database, p.host, p.application_name])
            }
            assert.deepEqual(got, dbs.map((db) => [db, db, host, app]))
        })
    }

    //noScheme, 驅動認不出主機之寫法: 照樣交給驅動者會改連預設之主機
    let SCHEME = 'invalid opt.url: must start with a scheme such as postgresql://'
    for (let url of ['h1:5432', 'h1', 'u:p@h1:5432', 'u:p@h1:5432/foo', 'localhost:5432/worm', 'h1/foo', 'h1?host=h2', '#f', 'k.', ' ', 'postgresql', 'postgresql//h1', 'postgresql:h1:5432', '1h://h1', ' postgresql://u:p@h1:7', '\t postgresql://u:p@h1:7', '\u00a0postgresql://h1', ' socket:/tmp', ' /tmp', '\n/tmp', ' ?host=h2']) {
        it(`${JSON.stringify(url)}: the driver finds no host in it, throws whatever opt.db is, no connection`, function() {
            for (let db of ['worm', 'foo', 'a?b', undefined, 5]) {
                assert.deepEqual(refused({ url, db }), [`Error: ${SCHEME}`, 0])
            }
        })
    }

    it('the environment variable PGSSLMODE asks for TLS (README)', async function() {
        let old = process.env.PGSSLMODE
        process.env.PGSSLMODE = 'require'
        let n = srv.startups.length
        try {
            await assert.rejects(WOrm({ url: srv.urlOf(), db: 'worm', cl: 'c', pk: 'id' }).select(), (err) => /does not support SSL/.test(err.message))
        }
        finally {
            if (old === undefined) {
                delete process.env.PGSSLMODE
            }
            else {
                process.env.PGSSLMODE = old
            }
        }
        assert.equal(srv.startups.length, n) //伺服器拒絕TLS後, 驅動沒有改以明文連線
        assert.deepEqual(await WOrm({ url: srv.urlOf(), db: 'worm', cl: 'c', pk: 'id' }).select(), [])
    })

    let s63 = 'a'.repeat(63)
    let c21 = '中'.repeat(21) //63位元組
    let ok = {
        db: [s63, c21, `${'😀'.repeat(15)}abc`, `${'a'.repeat(31)}.${'b'.repeat(31)}`],
        cl: [s63, c21, `${s63}.${s63}`, `${c21}.${s63}.${c21}`, `"${s63}"`, `"${s63}"."${c21}"`, `${s63}."${s63}"`, `"${'""'.repeat(63)}"`, `"${'a'.repeat(31)}.${'b'.repeat(31)}"`,
            `${s63} . "t"`, `"t" . ${s63}`, //雙引號以外之空白不屬於名稱
            `U&"${'\\4E2D'.repeat(21)}"`, `s.u&"${'\\4E2D'.repeat(21)}"`], //以跳脫碼書寫者不計(文字為105位元組, 名稱為63位元組)
    }
    let long = {
        db: [`${s63}a`, `${c21}a`, '中'.repeat(22), '😀'.repeat(16), `${'a'.repeat(32)}.${'b'.repeat(31)}`, 'a'.repeat(1000)],
        cl: [`${s63}a`, `${c21}a`, '中'.repeat(22), `${s63}a.t`, `s.${s63}a`, `a.b.${s63}a`, `"${s63}a"`, `"${s63}a"."t"`, `"s"."${s63}a"`, `s."${s63}a"`, `"s".${s63}a`, `"${'""'.repeat(64)}"`, `"${'a'.repeat(32)}.${'b'.repeat(31)}"`],
    }
    let show = (v) => (v.length > 40 ? `${JSON.stringify(v.slice(0, 40))} (${v.length} characters)` : JSON.stringify(v))
    let base = { url: 'postgresql://u:p@127.0.0.2:1', db: 'd', cl: 'c', pk: 'id' }
    for (let key of ['db', 'cl']) {
        for (let [i, v] of ok[key].entries()) {
            it(`opt.${key} #${i} ${show(v)}: every name has at most 63 bytes, accepted`, function() {
                assert.equal(typeof buildRaw(fakeOf(), { ...base, [key]: v }).select, 'function')
            })
        }
        for (let [i, v] of long[key].entries()) {
            it(`opt.${key} #${i} ${show(v)}: a name has more than 63 bytes, throws and no connection`, function() {
                let Fake = fakeOf()
                assert.throws(() => buildRaw(Fake, { ...base, [key]: v }), (err) => err.constructor === Error && err.message === `invalid opt.${key}: must not be longer than 63 bytes`)
                assert.deepEqual(Fake.calls, [])
            })
        }
    }

    //create, 以公開之createTable建表, 回傳{ 錯誤訊息或結果, error事件, 送出之語句 }
    let create = async(name) => {
        let Fake = fakeOf()
        let w = buildRaw(Fake, base)
        let evs = []
        w.on('error', (...a) => evs.push(a))
        let r = await w.createTable(name, 'id', { id: 'a' }).catch((err) => `${err.constructor.name}: ${err.message}`)
        return { r, evs, calls: Fake.calls }
    }
    let BAD = 'invalid createTable: invalid table name'
    let names2 = {
        ok: [s63, c21, `${s63}.${s63}`, `"${s63}"`, `"${c21}"`, `"${s63}"."${c21}"`, `"${'""'.repeat(63)}"`, `"${'a'.repeat(31)}.${'b'.repeat(31)}"`],
        long: [`${s63}a`, `${c21}a`, `s.${s63}a`, `${s63}a.t`, `"${s63}a"`, `"${c21}a"`, `"${'中'.repeat(22)}"`, `"${s63}a"."t"`, `"s"."${s63}a"`, `"a"."b"."${s63}a"`, `"${'""'.repeat(64)}"`, `"${'a'.repeat(32)}.${'b'.repeat(31)}"`],
    }
    for (let [i, v] of names2.ok.entries()) {
        it(`createTable #${i} ${show(v)}: every name has at most 63 bytes, the statement is sent`, async function() {
            let { r, evs, calls } = await create(v)
            assert.deepEqual([r, evs], [{ ok: 1 }, []])
            let q = v.includes('"') ? v : v.split('.').map((s) => `"${s}"`).join('.')
            assert.equal(calls.filter((s) => s.startsWith(`CREATE TABLE ${q} (`)).length, 1)
        })
    }
    for (let [i, v] of names2.long.entries()) {
        it(`createTable #${i} ${show(v)}: a name has more than 63 bytes, rejects with one error event and no connection`, async function() {
            assert.deepEqual(await create(v), { r: `Error: ${BAD}`, evs: [['createTable', { id: 'a' }, BAD]], calls: [] })
        })
    }

    it('opt.url has no such limit', function() {
        assert.equal(typeof buildRaw(fakeOf(), { ...base, url: `postgresql://u:${'p'.repeat(100)}@127.0.0.2:1` }).select, 'function')
    })

    it('a long name with a NUL or a lone surrogate is reported as before', function() {
        for (let key of ['db', 'cl']) {
            assert.throws(() => buildRaw(fakeOf(), { ...base, [key]: `${s63}ab\u0000` }), (err) => err.message === `invalid opt.${key}: string contains NUL`)
            assert.throws(() => buildRaw(fakeOf(), { ...base, [key]: `${s63}ab\uD800` }), (err) => err.message === `invalid opt.${key}: string contains lone surrogate`)
        }
    })

})
