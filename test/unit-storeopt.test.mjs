import assert from 'assert/strict'
import fs from 'fs'
import { fakeOf, buildRaw } from './tools/fakePg.mjs'
import { badVals, badOpts, runCode, rootOf } from './tools/storeOptCases.mjs'


//連線目標之設定(統一規格T14, 帳本R29):
//  規則1 opt.url、opt.db、opt.cl: undefined、null為未給而取預設; 給了而不是有內容之字串者, 建構時同步拋invalid opt.<鍵>: must be a non-empty string
//  規則2 opt本身: undefined、null取全部預設; 給了而不是物件者拋invalid opt: must be an object; 類別實例、無原型物件等照收, 繼承之鍵照讀
//  規則3 先於建立驅動之Client與任何連線; 訊息為固定詞彙(逐案比對全文, 故不含輸入值)
//  規則4 不可讀者、含NUL或孤立代理字元者之訊息不變; 每鍵只讀一次
//  規則5 其餘鍵給了而型別不符者仍忽略並用預設
//  規則6 三鍵不組成路徑, 以點結尾者照收(名稱之其餘字元與長度, 及opt.url之形式另見unit-dbname)
//驅動一律為替身, 不連線; 無效值之案於子行程內執行(建構成功者另執行一次select, 令其連到所採用之目標而留下紀錄)
describe('storeopt', function() {
    let root = rootOf('storeopt')
    let src = new URL('../src/WOrmPostgresql.mjs', import.meta.url).href
    let loc = { url: 'postgresql://u:p@127.0.0.2:1', db: 'd', cl: 'c' }
    let conn = 'postgresql://u:p@127.0.0.2:1/d'
    let DEF = ['postgresql://user:password@127.0.0.1:5432/worm', 'test']
    let bad = null

    before(function() {
        fs.rmSync(root, { recursive: true, force: true })
        fs.mkdirSync(root, { recursive: true })
        bad = runCode(src, root, `
            let { watch } = await import(${JSON.stringify(new URL('./tools/storeOptWatch.mjs', import.meta.url).href)})
            let { W, conns } = watch(WOrm)
            let rs = await tryCases(W, ${JSON.stringify(root)}, ${JSON.stringify(loc)}, [])
            r = Object.fromEntries(Object.entries(rs).map(([k, v], i) => [k, [...v, conns[i]]]))
            await W(${JSON.stringify(loc)}).close()
            r.valid = conns.at(-1)`)
    })

    after(function() {
        fs.rmSync(root, { recursive: true, force: true })
    })

    //used, 建構後執行一次select, 回傳所採用之[連線字串, 資料表]
    let used = async(opt) => {
        let cfgs = []
        let Fake = fakeOf()
        let Cap = class extends Fake {
            constructor(cfg) {
                super(cfg)
                cfgs.push(cfg.connectionString)
            }
        }
        await buildRaw(Cap, opt).select()
        assert.equal(cfgs.length, 1)
        return [cfgs[0], /from "([^"]*)"/.exec(Fake.raw[0].text)[1]]
    }

    it('a valid opt connects to the target it names (the stand-in sees connections)', function() {
        assert.deepEqual(bad.valid, [conn])
    })

    for (let key of ['url', 'db', 'cl']) {
        for (let [nm] of badVals) {
            it(`opt.${key} is ${nm}: throws, no connection and nothing created`, function() {
                assert.deepEqual(bad[`opt.${key} is ${nm}`], [`invalid opt.${key}: must be a non-empty string`, [], []])
            })
        }

        it(`opt.${key} has a lone surrogate: throws, no connection and nothing created`, function() {
            assert.deepEqual(bad[`opt.${key} has a lone surrogate`], [`invalid opt.${key}: string contains lone surrogate`, [], []])
        })

        for (let [nm, v] of [['a NUL', 'a\u0000b'], ['a NUL and a lone surrogate', 'a\uD800\u0000b']]) {
            it(`opt.${key} has ${nm}: reported as NUL, no connection`, function() {
                let Fake = fakeOf()
                assert.throws(() => buildRaw(Fake, { ...loc, [key]: v }), (err) => err.message === `invalid opt.${key}: string contains NUL`)
                assert.deepEqual(Fake.calls, [])
            })
        }

        it(`opt.${key} is read once`, async function() {
            let n = 0
            let o = Object.defineProperty({ ...loc }, key, {
                get: () => {
                    n++
                    return loc[key]
                }
            })
            assert.deepEqual(await used(o), [conn, 'c'])
            assert.equal(n, 1)
        })

        for (let v of [undefined, null]) {
            it(`opt.${key} is ${v}: not given, the default is used`, async function() {
                let want = { url: [DEF[0].replace('worm', 'd'), 'c'], db: [conn.replace(/d$/, 'worm'), 'c'], cl: [conn, 'test'] }
                assert.deepEqual(await used({ ...loc, [key]: v }), want[key])
            })
        }
    }

    for (let [v, url, want] of [
        ['k.', 'postgresql://u:p@k.', 'postgresql://u:p@k./d'],
        ['...', 'postgresql://u:p@k?application_name=...', 'postgresql://u:p@k/d?application_name=...'],
        [' ', 'postgresql://u:p@k?application_name= ', 'postgresql://u:p@k/d?application_name= '],
    ]) {
        it(`names are not paths: opt.url ending with ${JSON.stringify(v)}, and opt.db ${JSON.stringify(v)}, are used as given`, async function() {
            assert.deepEqual(await used({ ...loc, url }), [want, 'c'])
            let Fake = fakeOf()
            await buildRaw(Fake, { ...loc, db: v }).select()
            assert.equal(Fake.instances[0].connectionParameters.database, v)
        })
    }

    it('opt.cl ends with a dot or is blank: not refused at construction', function() {
        for (let v of ['k.', '...', ' ']) {
            assert.equal(typeof buildRaw(fakeOf(), { ...loc, cl: v }).select, 'function')
        }
    })

    for (let [nm] of badOpts) {
        it(`opt is ${nm}: throws, no connection and nothing created`, function() {
            assert.deepEqual(bad[`opt is ${nm}`], ['invalid opt: must be an object', [], []])
        })
    }

    for (let [nm, t] of [['object', {}], ['function', () => {}]]) {
        it(`opt is a revoked Proxy of a ${nm}: still reported as unreadable`, function() {
            let { proxy, revoke } = Proxy.revocable(t, {})
            revoke()
            assert.throws(() => buildRaw(fakeOf(), proxy), (err) => err.message === 'invalid opt: must be a readable value')
        })
    }

    for (let [nm, args] of [['not given', []], ['undefined', [undefined]], ['null', [null]], ['an empty object', [{}]]]) {
        it(`opt is ${nm}: the defaults are used`, async function() {
            assert.deepEqual(await used(...args), DEF)
        })
    }

    //照收之物件, 其url、db、cl皆須採用
    class Cfg {
        get url() {
            return loc.url
        }

        get db() {
            return loc.db
        }

        get cl() {
            return loc.cl
        }
    }
    class Tagged extends Cfg {
        get [Symbol.toStringTag]() {
            return 'Tagged'
        }
    }
    for (let [nm, mk] of [
        ['plain object', () => loc],
        ['object without prototype', () => Object.assign(Object.create(null), loc)],
        ['object inheriting the keys', () => Object.create(loc)],
        ['class instance with getters', () => new Cfg()],
        ['class instance with its own tag', () => new Tagged()],
        ['Proxy of a plain object', () => new Proxy({ ...loc }, {})],
        ['module namespace', () => import(`data:text/javascript,${encodeURIComponent(`export let url = ${JSON.stringify(loc.url)}, db = 'd', cl = 'c'`)}`)],
        ['object whose tag cannot be read', () => Object.defineProperty({ ...loc }, Symbol.toStringTag, {
            get() {
                throw new Error('a')
            }
        })],
    ]) {
        it(`opt is a ${nm}: its url, db and cl are used`, async function() {
            assert.deepEqual(await used(await mk()), [conn, 'c'])
        })
    }

    it('other options of a wrong type are still ignored', async function() {
        assert.deepEqual(await used({ ...loc, pk: 0, useCache: 'yes', connectTimeoutMs: 'x', queryTimeoutMs: {}, logDetail: 1, funLog: 'f' }), [conn, 'c'])
    })

})
